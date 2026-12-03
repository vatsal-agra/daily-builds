# Adversarial review (Phase 3)

Method: attack the Phase-2 build as a hostile reviewer — scale probes (blocks 30/60/100, logistics 20/30, hanoi 12/20),
optimality cross-checks (BFS vs A*+hmax vs A*+blind on 25 random blocks and 6 random logistics instances), malformed
inputs, mutated plans fed to the validator, CRLF/uppercase input, empty goals, and reading the code for lazy shortcuts.

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| 1 | high | **Greedy search was unusable at scale.** Eager GBFS evaluated every successor: blocks-30 timed out at 112k evaluations, blocks-60 managed 1,000 expansions in 20 s. | Rewrote GBFS as *lazy* greedy search (children queued with parent's h, evaluated on pop) with per-heuristic preferred-operator queues and 1000-turn boosting on progress. blocks-30: timeout → 0.05 s; blocks-60: timeout → 3 s. |
| 2 | high | **A\* re-queued dead-end nodes.** A node with relaxed h=∞ that was re-reached with lower g was pushed to the open list with f≈2^30 and later *expanded*. | Reopen only when `H < Inf`. |
| 3 | medium | **Timeout never fired in some loops**: the clock was only checked when `Expanded%256==0`; GBFS popping thousands of duplicates without expanding never advanced it. | Separate tick counter. |
| 4 | medium | **`astar` silently ran with weight 3** (the `-w` default leaked in), so it could not claim optimality; `-opt` never printed "proven optimal". | A* forces w=1. |
| 5 | medium | **No memory guard**: BFS/A* on a big instance grows until the OOM killer ends the process with no message. | `-maxnodes` (default 3M stored states) → status `limit` with an explanatory note. |
| 6 | low | Validator messages doubled the parentheses: `step 4 ((pick …))`. | Fixed. |
| 7 | low | Plan files with temporal-style `[duration]` suffixes were rejected as garbage. | Suffix stripped. |
| 8 | low | Unsolvable note for GBFS claimed "not a proof" although only sound dead-end pruning is used. | Wording now states the real guarantee. |
| 9 | low | `STOPPED (limit)` hid the note that explains *why*. | Note printed. |
| 10 | low | `gen gripper` had a leftover buggy `Fprintf` (compile error caught while reviewing). | Removed. |

Checked and found correct (not bugs): optimal costs agree across bfs / astar+blind / astar+hmax (31 instances);
delete-then-add semantics; negative preconditions and goals via complement facts; contradictory goal `(alarm)∧¬(alarm)`
is *not* caught by the relaxation and is proven unsolvable by exhausting the state space; isolated goal is caught during
grounding; mutated plans (dropped step, truncated plan, wrong type, wrong arity, unknown object, garbage) are all rejected
with a specific message; parse errors carry line numbers; domain/problem name mismatch is reported.

Known limitations (documented, not hidden): no `or`/`forall`/`when`/durative actions/numeric fluents beyond
`(increase (total-cost) N)`; hFF/hadd use true op costs (zero-cost ops can create plateaus); lmcount is path-dependent so
A* with it is not optimal (flagged in output).

Fresh run-through after the fixes: scale probes, cross-checks, malformed-input and mutated-plan probes re-run — none of
the issues above reproduce (see Phase 5 test suite which pins each one).
