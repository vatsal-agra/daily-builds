# Agora — adversarial review (Phase 3)

I attacked my own Phase 2 build from four directions. **Every finding below has been fixed**,
and the regression runs at the bottom were re-done after the fixes.

1. **Oracle fuzzing.** Random profiles of three kinds: strict complete rankings; "messy"
   ballots, which are truncated and have ties; and score ballots. Every one of the 19
   methods is audited against all 12 criteria. A tie-free counterexample to a criterion
   that social-choice theory says the method *satisfies* is either a bug in the method or
   a bug in the auditor.
2. **Brute-force cross-checks.** These cover Kemeny, the Smith and Schwartz sets, the text
   round-trip, STV against IRV, and invariants of the apportionment methods.
3. **Mutation testing of the fuzzer.** I planted bugs in the methods and checked whether the
   oracle notices them.
4. **Manual hostile reading** of the code and the CLI output, plus degenerate inputs and
   inputs at scale.

## Findings

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| 1 | **Correctness (theory)** | The fuzzer found a tie-free ISDA violation by **Nanson**. I recomputed it by hand: B's Borda score sits *exactly* at the average (86 vs 76.5 in round 1, then 51 = 51 after deleting A). So Nanson and Baldwin really do fail ISDA, and my theory table was wrong to list them. Borda-elimination methods are Smith-efficient but depend on every candidate's Borda points. Kemeny was missing from the table, even though it satisfies ISDA through local IIA. | Theory table corrected. The counterexample profile is now a regression test. |
| 2 | **Correctness (auditor)** | The audit budget was **shared across criteria**. Monotonicity and participation could use up all 6,000 re-counts, so clones and manipulation then reported "no counterexample" without having searched at all. | Each criterion now has its own budget. When a search runs out of budget, the result says so explicitly. This also applies to the IIA loop, which used to break off silently. |
| 3 | Misleading output | Ranked pairs logged "tie-break" whenever two majorities had equal strength, even when the order made no difference. In the Tennessee example, three 58:42 majorities all point at Memphis, so a clean result was flagged as tie-decided. Downstream, the auditor then marked every counterexample as tie-reliant. | The locking is now run under two opposite tie orders. The tie-break is logged only if the locked graphs differ. |
| 4 | Crash | Majority judgment crashed. `TieBreaker.sort` negated the key, and the MJ gauge key is a tuple, which can't be negated. | Stable two-pass sort (tiebreak order first, then the key) that works for any orderable key. |
| 5 | UX | The audit printed a tie-dependent counterexample as a plain `FAIL` right next to `[theory: satisfies]`, which looks like a bug in the method. | Shown as `FAIL*`, with a legend explaining `ok` / `ok?` / `FAIL*`. The JSON output carries `relies_on_tiebreak`. |
| 6 | UX | Elections with no usable ballots (empty, or all blank) printed 19 confident "winners". | A warning on stderr that every result is a pure tie-break. IRV now reports the full tie as a tie in its ranking instead of an arbitrary strict order. |
| 7 | UX | Manipulation counterexamples showed needlessly elaborate strategic ballots, such as `C > A > B` when a bullet vote `C` works. | Strategies are tried simplest first: bullet vote, then favourite-first with the winner buried last, then everything else. |
| 8 | UX | Monotonicity sentences were garbled ("who cast X move to the top the winner A"). | Rewritten, e.g. "if 10 voter(s) who cast 'B > C > A' moved the winner A to the top (casting 'A > B > C'), A would lose to C". |
| 9 | UX | The pairwise table cut names to 8 characters ("Nashvill", "Chattano"), which is ambiguous when names share a prefix. | Each column is as wide as its name. The header explains the `+` and `=` marks. |
| 10 | UX | The apportionment table was misaligned when party names were shorter than the word "party". | Minimum column width. |
| 11 | Error message | `1e5: A > B` gave "invalid candidate name '1e5: A'". | Names can't contain `:`, so anything before a colon is now parsed as a weight, giving "line 2: invalid weight '1e5'". |
| 12 | Input | Vote files with thousands separators (`Red: 1,204,500`) were rejected. | Accepted when the separator is `:`. |
| 13 | Missing feature | The new-states paradox was implemented but not reachable from the CLI. | `agora apportion --new-party NAME:VOTES`. |
| 14 | **Test gap (from mutation testing)** | 5 of 7 planted bugs were caught by the criteria oracle: Schulze max-for-min, Copeland partial, IRV eliminating the second-lowest, ranked pairs weakest-first, minimax min-for-max. Two survived: Borda ignoring one column, and plurality giving one candidate a +1 bonus. Both mutants still *satisfy every criterion in the theory table*, so no criteria-based oracle can see them. Two other mutants I tried were genuinely equivalent; for example, Borda without the `-d[y][x]` term is an affine transform of Borda on complete ballots. | Added `tests/test_known.py`: exact tallies from published worked examples. These are Tennessee plurality/Borda/Copeland/Kemeny score 393/Bucklin round 2, the strongest-path matrix from Schulze's article, the Wikipedia STV dessert election, D'Hondt/Sainte-Laguë 8-seat examples, and hand-worked score/STAR/approval/MJ tallies. Both surviving mutants fail these tests. |

## Found later, during Phase 5 verification (also fixed)

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| 15 | **Correctness** | **Schulze's reported ranking could disagree with its winner.** I ranked candidates by how many rivals each beats through strongest paths, but that count is not a valid layering of the Schulze relation. When two candidates were both unbeaten, the tie-break could choose one while the ranking put the other first. Found by the new "winner is in the top ranking group" invariant over 60 random profiles. | The ranking now peels off topological layers of the strongest-path relation, and the winner is drawn from the first layer. |
| 16 | **Correctness** | **The new-states-paradox detector reported false positives.** When the newcomer's rounded quota was 0, the house didn't grow at all and the newcomer simply took an incumbent's seat, which is not the paradox. | The detector now requires at least one added seat and that the newcomer wins exactly the seats added. The true paradox fixture (A 988, B 447, C 421 + D 468 → B loses a seat to A, checked by hand) is in the tests. |

## Things I checked that held up
- Kemeny's subset DP agrees with brute force over all n! rankings on 400 random profiles (n ≤ 6, with ties and truncation).
- The Smith and Schwartz sets agree with brute-force set definitions on the same 400 profiles.
- `to_text` → `parse_text` round-trips the pairwise matrix exactly, for ranked, messy and score profiles.
- One-seat STV elects the IRV winner whenever neither needed a tie-break. Both STV rules always fill exactly the requested number of distinct seats.
- Divisor methods: the witness divisor interval is non-empty, no Alabama paradox ever appears (theory says divisor methods are house-monotone), and Hamilton never violates quota. Checked over 300 random apportionments × 8 methods.
- Every reported counterexample is re-parsed from its own text and re-counted before it is shown, so a report can't contain a counterexample that doesn't reproduce.
- Degenerate inputs work: no ballots, all-blank ballots, a single candidate, a perfect 2-way tie, unknown candidate names, malformed weights, mixing ranked and score ballots (rejected with a line number), and too many seats for STV (clean error).
- Scale: 3,000 truncated ballots × 12 candidates through all 19 methods (including exact Kemeny over 4,096 subsets) takes 1.4 s. STV takes 0.1 s with WIGM and 0.4 s with Meek. A full audit with about 10k re-counts takes 2–5 s.

## Regression runs after the fixes
- Oracle fuzz: 120 strict + 120 messy + 120 score profiles. Zero tie-free violations of theory-satisfied criteria, and zero exceptions.
- Brute-force cross-checks: 0 failures.
- Known-answer tests: 16/16.

## Known limitations (not bugs, documented)
- The auditor's searches are exhaustive only over *simple* moves: one ballot type changed by k voters, one candidate cloned, or a coalition casting one common ballot. "ok?" means no counterexample *of those shapes* exists.
- Score methods run on ranked ballots use rank-derived scores. Each result carries a note saying so.
- Meek STV is iterative and uses 40-digit decimals; every other count is exact rational arithmetic.
