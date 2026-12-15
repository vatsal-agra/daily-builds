# Podium

**A skill-rating and tournament lab written from scratch in pure Python (stdlib only).**

Give it match results: head-to-head games, free-for-all races, or team games.
It rates every player with four different rating systems: **Elo**, **Glicko-2**,
**TrueSkill** and **Bradley–Terry**. It predicts future matches and runs Swiss,
round-robin and knockout tournaments. Swiss rounds are paired with a
from-scratch Edmonds blossom matcher. It can also measure which rating system
actually predicts best on your data.

**Status: shipped.** All six phases are complete: 4/4 required and 4/4 stretch
features, an adversarial review that found 20 issues (all fixed), 69 unit tests
passing, `demo.sh` passing 9/9, and 7/7 hand-made mutants caught by the tests.
See [PLAN.md](PLAN.md) and [REVIEW.md](REVIEW.md).

## Run it

You need only Python 3.10 or later; there is nothing to install.

```sh
cd 2026-12-15-podium
./podium.sh --help                                     # or: python3 -m podium --help
./podium.sh rate examples/club.matches                 # all four systems side by side
./podium.sh rate examples/kart.matches -s trueskill    # 6-way races with a photo-finish tie
./podium.sh predict examples/club.matches ada gia --home-side a --home 30
./podium.sh predict examples/doubles.matches ana+bo cy+dee
./podium.sh quality examples/kart.matches mo lu kai

# a Swiss tournament, start to finish
./podium.sh tourney new examples/players.txt -r 4 --name "Winter Open" -o t.json
./podium.sh tourney pair t.json
./podium.sh tourney result t.json ada 1-0 finn         # 1-0, 0-1, 1/2 (draw); either order
./podium.sh tourney standings t.json
./podium.sh tourney play t.json --seed 7               # simulate the rest from seed ratings
./podium.sh tourney export t.json -o t.matches         # then rate the event with any system

# measure, tune, report, study
./podium.sh simulate -o sim.matches --truth truth.json --seed 3
./podium.sh evaluate sim.matches --truth truth.json
./podium.sh tune sim.matches -s glicko2
./podium.sh report sim.matches --truth truth.json -o report.html
./podium.sh formats --players 16 --trials 300

# verification
python3 -m unittest discover -s tests                  # 69 tests, ~1.5 s
./demo.sh                                              # 9 end-to-end steps, each checked
```

### Match-file format

```
# comments
@ week 1              <- a new rating period (used by Glicko-2, histories, evaluation)
alice > bob           <- alice beat bob
carol = dave          <- draw
*erin > frank         <- erin at home (or holding White)
ann > bea = cid > dan <- 4-way race; bea and cid tied for 2nd
ann+bea > cid+dan     <- team game
alice 2-3 bob         <- score notation
```

Names may use any script (`josé`, `李`). Errors point to the offending line.

## Features

### Required (all shipped)
1. **Elo and Glicko-2.**
   - Elo supports a K-factor, draws, home advantage, teams (mean rating), and free-for-all games split into pairwise games.
   - Glicko-2 follows Glickman's 2012 paper exactly, including the Illinois volatility solve. It reproduces the paper's worked example: 1464.05 / 151.52 / 0.05999.
   - Rating deviation grows for players who sit out a rating period.
2. **TrueSkill.**
   - Expectation propagation on a factor graph, in natural parameters, for any teams and N-way finishing orders with ties.
   - The draw margin is derived from the draw probability. Match quality uses the matrix formula.
   - It matches the published values: 1v1 win 29.396 / 7.171, draw 25.000 / 6.458, 4-player free-for-all 33.207 / 6.348 …, quality 0.447.
3. **Bradley–Terry maximum likelihood.**
   - Fitted with Hunter's MM algorithm, with ties counted as half-wins.
   - A weak prior of virtual games against a 1500 anchor keeps undefeated players finite.
   - Standard errors come from the Fisher information, using the pseudo-inverse when there is no prior.
   - When `--prior 0` asks for an MLE that does not exist, it detects this (Ford's strong-connectivity condition) and explains why.
4. **Tournament engine.**
   - **Swiss pairing as maximum-weight perfect matching.** The Edmonds blossom matcher is checked against brute force on thousands of random graphs.
   - Pairing priorities form a strict 6-tier order: no rematches or repeat byes; bye to the lowest score group; FIDE absolute colour rule; smallest score gaps; colour preferences; Dutch top-half-vs-bottom-half shape.
   - A one-round lookahead stops the pairing from painting itself into a corner.
   - Round robin uses Berger tables with perfect colour balance. Knockout uses standard 1-v-16 seeding with byes.
   - Tiebreaks are Buchholz and Sonneborn–Berger, with the FIDE virtual opponent for byes.
   - State is kept in a crash-safe JSON file and can be exported to a match file.

### Stretch (all four shipped)
5. **Simulator and evaluation harness.**
   - Seeded leagues where each player's true skill drifts over time (head-to-head or free-for-all, with matchmaking and newcomers).
   - Every system is scored one step ahead (out of sample) on log loss, Brier score, accuracy and calibration (folded onto the favourite).
   - Rank correlation (Kendall τ) against the true skills.
6. **Hyper-parameter tuner.** Coordinate search with a **chronological holdout**. It reports honestly when the tuned settings are worse on held-out games, and warns when the holdout is too small or a parameter hits the edge of the grid.
7. **HTML report.**
   - A single file with a consensus leaderboard, rating histories, calibration plot, system comparison and head-to-head forecast heatmap.
   - Inline SVG, light and dark themes, mobile-safe, with hover tooltips.
   - See [`examples/report.html`](examples/report.html).
8. **Tournament-format study.** A Monte Carlo study run on the real tournament engine: how often does each format crown the truly best player?

### What the lab finds (real runs, reproducible with the seeds shown)

`podium evaluate examples/league.matches --truth examples/league.truth.json`
(24 players, 16 periods, 540 out-of-sample predictions):

| system | log loss | Brier | accuracy | τ vs truth |
|---|---|---|---|---|
| Elo (K=24) | 0.6402 | 0.2018 | 63.7% | 0.645 |
| Glicko-2 | 0.6198 | 0.1938 | 66.5% | 0.725 |
| TrueSkill | 0.6237 | 0.1949 | 67.8% | 0.725 |
| Bradley–Terry | **0.6112** | **0.1904** | 67.1% | **0.732** |
| coin flip | 0.6931 | 0.2269 | 50% | — |

Models that track uncertainty (Glicko-2, TrueSkill) clearly beat plain Elo.
Refitting Bradley–Terry on the full history wins on a slowly drifting league.

`podium formats --players 16 --trials 300 --seed 1`: a round robin crowns the
true best player 53% of the time with 120 games. A 15-game knockout does it 42%
of the time, about as often as a 32-game, 4-round Swiss (41%). In this model,
knockouts are surprisingly efficient per game.

## Why I chose this today

The repo already holds ~180 builds: compilers, solvers, codecs, physics,
consensus, and so on. It had nothing on **rating systems or tournament
design**, even though every competitive game, chess federation and matchmaking
server runs on them. They are also treated as black boxes far more often than
they deserve. The four systems are four different kinds of mathematics:

- Elo is stochastic gradient descent.
- Glicko-2 is an approximate Bayesian filter.
- TrueSkill is message passing on a factor graph.
- Bradley–Terry is a convex maximum-likelihood problem.

Swiss pairing done properly is a general-graph matching problem that most hobby
pairing programs dodge. Putting all of that under one roof, plus a harness that
says which system is actually *right* on given data, felt like a complete,
useful product rather than a demo.

## Architecture

```
podium/
  matches.py     match-file parser/writer          base.py        shared rating-system interface
  elo.py         Elo                               glicko2.py     Glicko-2
  trueskill.py   Gaussian EP factor graph          bt.py          Bradley–Terry MM + Fisher SEs
  blossom.py     Edmonds max-weight matching       tournament.py  Swiss / round robin / knockout
  simulate.py    seeded leagues + Kendall tau      evaluate.py    one-step-ahead scoring
  tune.py        holdout coordinate search         formats.py     format Monte Carlo
  report.py      HTML report                       cli.py         `podium` command
tests/test_podium.py   69 tests (published reference values, brute-force oracles, regressions)
demo.sh                end-to-end tour, every step checked
```

## Where a human could take this next

- **Real data.** Import FIDE or Lichess PGN, football results, or esports match
  histories, and publish an honest "which system predicts this sport best" study.
- **TrueSkill 2 and partial play.** Per-player weights for time played, quit
  penalties, and experience effects.
- **Full FIDE Dutch compliance.** Implement the complete C.04.3 rule set
  (floaters, topscorer exceptions) and validate against an official pairing
  checker. The blossom core already makes this a weighting problem, not a
  search problem.
- **Retrospective smoothing.** TrueSkill Through Time, or a Kalman smoother over
  Glicko-2, would rate players with hindsight and fix early-history noise.
- **A live web front end** for club directors: pairing cards, result entry from
  phones, and the report regenerated after each round.
- **Matchmaking simulation.** Queue players by TrueSkill match quality and
  measure wait time against fairness.
