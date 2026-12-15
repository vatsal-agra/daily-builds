# Podium — adversarial review

Two passes. First I attacked my own code with probe scripts. Then a separate
reviewer agent, which never saw my reasoning, got the source and was told to
break it. It confirmed findings 11–20 with reproducible commands. **Every issue
below is fixed** and has a regression test in `tests/test_podium.py`. No
required feature was dropped or swapped out.

## Pass 1: self-review

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| 1 | high | **TrueSkill with `--draw 0` silently corrupted ratings on a tie.** The draw margin was 0, so the truncation window had zero width, `w` came out as 1, and the precision blew up. | A tie under draw probability 0 is now a clear `RatingError` that says to use `--draw > 0`. |
| 2 | high | **Calibration was badly biased.** Match files list the winner first, so "side i" nearly always won, and every calibration bin showed about 100% observed. I spotted it in the rendered report. | Predictions are folded onto the favourite, giving 0.05-wide bins from 0.5 to 1. Log loss and Brier were unaffected because they are symmetric. |
| 3 | medium | Non-ASCII names (`josé`, `李`) were rejected, and so was any file saved with a UTF-8 BOM. | `NAME_RE` now uses Unicode `\w`, and files are read as `utf-8-sig`. |
| 4 | medium | A huge `--home` (e.g. `--home=-1e6`) crashed Elo/Glicko-2 with an `OverflowError` traceback. | `\|home\| ≤ 1000` is validated, and the logistic exponents are clamped. |
| 5 | medium | A corrupt or hand-edited tournament JSON gave a `KeyError` traceback. | `Tournament.load` validates the whole structure (players, rounds, games, results, byes, schedule, slots) and names the problem. |
| 6 | medium | Round robin with an odd player count had colour imbalance (3 W / 5 B). | The bye takes the circle method's fixed slot, so colours alternate perfectly: every player gets equal whites and blacks, which is now tested for n = 3..14. |
| 7 | low | `predict` put P(win) for TrueSkill and expected score for the others in the same "P(A)" column, which is misleading. | There is now an explicit `E[A score]` column for every system, plus P(win)/P(draw)/P(loss) columns for TrueSkill only. It also notes that TrueSkill has no home model. |
| 8 | low | Recording a past-round result said only "not paired in round N". | It now says which round they met in and suggests `--round K`. Unknown names are reported as such. |
| 9 | low | Knockout standings stored "round reached" in the `buchholz` field. | Added a dedicated `Standing.reached`. |
| 10 | low | `a+ > b` gave "invalid player name ''". | It now gives "empty team member in 'a+'". |
| — | low | A stub `log_likelihood()` returned 0. I caught it before commit. | It is implemented properly (per-ordered-pair scores) and paired with an analytic `gradient()`. Both are tested. |
| — | low | A 7-player, 6-round Swiss could hand out a second bye silently, in a state where no legal alternative existed. | Rounds now record `repeat_byes`, and the CLI warns about it the same way as forced rematches. |

## Pass 2: independent hostile review

| # | Severity | Finding (reviewer's repro) | Fix |
|---|----------|----------------------------|-----|
| 11 | **high** | **Glicko-2 ignored home advantage in the home player's own update.** With `*a > b --home 200`, a's rating was identical to `--home 0` and only b's changed, so home players were systematically inflated. | Each player now sees the opponent's rating shifted by the venue (`rb − h` when a is home). Gains and losses are symmetric again (a +107.2, b −107.2). Tested. |
| 12 | **high** | **The Swiss bye went to a winner while 0-point players existed.** A bye cost as much as pairing a 0-pointer upward, so lower tiers decided the tie. This hit 17% of odd rounds. | The pairing weights are now an explicit 6-tier lexicographic stack with computed multipliers: legality > bye-to-lowest-score > absolute colour > score difference > mild colour > Dutch shape. In a 2,400-bye sweep the bye was given wrongly **0** times. |
| 13 | medium | A repeated bye was never reported. | `repeat_byes` flag plus CLI warning (see above). |
| 14 | medium | **Greedy round-by-round pairing painted itself into corners.** 6 players over 4 rounds forced a rematch in 9 of 30 seeds, and the error message promised "without forced rematches". | Added a **one-round lookahead**: if this round's pairing leaves the next round unpairable, each pair is demoted in turn and the matching re-solved. Result: 0 of 30 for 6 players / 4 rounds. Across n = 5..14 at default length and at n/2+1 rounds there are no violations. They now appear only in maximum-length (round-robin-length) Swiss events: 5 rounds across 300 such events. The message is now honest, and `tourney new` warns when an event is long. |
| 15 | medium | **The absolute colour rule was soft**: WWW / BBB and imbalances of 3 happened even when a legal alternative existed. | "Both players have the same *absolute* preference" is now its own tier above score difference, as in FIDE. In 2,850 player-events each at default and at n/2+1 rounds: **0** WWW/BBB and **0** imbalances above 2 (before: 248 and 52 across all lengths). Some remain in maximum-length events, where alternatives run out. |
| 16 | medium | Glicko-2 **hung forever** with `--tau 1e-30` (the bracket step fell below float precision). Separately, `1e-200` raised `ZeroDivisionError` and `1e300` gave a cryptic domain error. | τ is validated to [0.001, 10], RD to (0, 1000] and σ to (0, 1]. |
| 17 | medium | TrueSkill `--beta 1e200` and `--dynamics 1e200` raised `OverflowError` tracebacks. | Parameters are validated: β in (0, 1e6], dynamics in [0, 1e6]. |
| 18 | low | `predict ana+ana cy` was accepted and gave 98.7%. | It is rejected with "player appears twice". |
| 19 | low | `--bye-points` was silently ignored for round robin, and Swiss stored 0.3 while pairing rounded it. | The default depends on the format. A non-zero value for round robin or knockout is an error, and only 0 / 0.5 / 1 are allowed. |
| 20 | low | Buchholz and Sonneborn–Berger penalised players who had a bye. | Added the FIDE virtual opponent: S_v = score before R + (1 − bye points) + 0.5·(rounds − R). Tested against the hand formula. |

## What the reviewer checked and found correct

The Glicko-2 worked example and Illinois step. TrueSkill against the published
1v1, draw, 4-player free-for-all and quality numbers; its v/w functions also
match numerical integration to about 1e-11. The Bradley–Terry MM fixed point
and standard errors. Berger completeness. Knockout seeding and advancement for
2, 3, 5 and 6 players. Round-1 Dutch shape. 10,000 fuzzed match files and
1,500 random tourney command sequences produced no tracebacks.

## Known limits, stated rather than hidden

* Swiss pairing optimises one round at a time with a one-round lookahead. It is
  not FIDE-endorsed Dutch software, and maximum-length Swiss events can still
  need a flagged rematch or colour compromise.
* The Glicko-2 rating period is whatever the file marks with `@`. Without
  markers every match is its own period and idle players are not decayed. That
  is a deliberate choice, and it is documented in the module.

## Gate: fresh run-through

`python3 -m unittest discover -s tests` passes with 69 tests, including a
regression test per finding. `./demo.sh` passes 9/9. Re-running the reviewer's
repro commands no longer reproduces any of the listed issues.
