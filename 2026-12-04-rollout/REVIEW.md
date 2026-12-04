# REVIEW — adversarial pass on Phases 1-2

Method: re-read every file as a hostile reviewer, then probe with real runs (`-race`, bad CLI
input, absurd budgets, exhaustive cross-checks). Each finding lists its status after the fix pass.

| # | Severity | Finding | Evidence | Fix |
|---|----------|---------|----------|-----|
| 1 | high | `ab:12` on a game with no heuristic (Hex 9x9) never returns: exponential search, no budget. Through the web API this is an unauthenticated CPU DoS | `rollout analyze -game hex9 -agent ab:12` still running after 10 s (timeout) | Alpha-beta now does iterative deepening under a node budget (3M) and returns the deepest *completed* iteration |
| 2 | high | MCTS memory is unbounded in practice: time-budgeted searches fall back to a 20M-iteration cap = multi-GB of tree | cap constant `hardIterCap = 20_000_000`; node ≈ 100+ B | cap lowered to 3M total iterations; documented |
| 3 | high | `/api/ai` has no concurrency limit: N parallel requests × 15 s × 16 workers | code read | server semaphore (max 2 concurrent searches; others get 503 + `Retry-After`) |
| 4 | med | `arena -games 5` silently plays 5 games per pair, so one agent gets an extra colour: biased Elo | ran it: A moved first 3 of 5 | `RunArena` rejects odd game counts |
| 5 | med | `play -human 7` is accepted and then plays AI-vs-AI forever without asking | ran it | flag validated to 0/1 |
| 6 | med | In `play`, a human forced to pass must type "pass" | code read (Othello) | single forced pass is played automatically with a message |
| 7 | low | Arena table misaligns for specs longer than 26 chars | `uct:100+smart+w4+c0.7` | column width computed from the longest spec |
| 8 | low | Solver reports root `Proven=""` when one child is proven Draw but siblings are merely unlikely (UCT stops visiting them). Not a bug in soundness but surprising | solver test trial 8 | documented in README ("a proven result is always exact, an absent proof means *unproven*"); per-move proofs are exposed; tests assert every reported proof against exhaustive minimax |
| 9 | low | `Search` with `Workers > Iters` gave each worker one iteration and exceeded the budget | per = ceil(total/workers) | workers clamped to iteration budget |
| 10 | low | Server accepts unknown extra JSON fields and silently ignores a missing `game` → generic error | code read | decode with `DisallowUnknownFields`; empty game gives explicit message |
| 11 | low | No automated test covered the HTTP layer or the CLI parsers | coverage gap | httptest suite added (Phase 5) |
| 12 | info | Hex has no swap rule so 9x9 is heavily first-player favoured | design | stated in the game description and README |
| 13 | info | Time-budgeted agents are inherently non-deterministic; iteration-budgeted ones are exactly reproducible (tested) | design | documented |

Checked and found OK: perft vs published counts, `-race` clean (48 s), union-find clone isolation,
Othello pass semantics in the solver (proofs agree with exhaustive search on 6x6 endgames),
terminal-position errors, illegal-move rejection, RAVE mark clean-up between iterations.

## Re-run after fixes
Every finding above (1-4, 7, 9, 10, 11) has a regression test in `review_test.go` (`TestReview*`);
findings 5/6 are CLI behaviours verified by hand (`play -human 7` -> error; forced Othello pass is
auto-played). `go test ./...` green, `-race` green. Re-ran the original probes:
`analyze -game hex9 -agent ab:12` now returns in 0.9 s (depth 6 completed),
`arena -games 5` is rejected with an explanatory error, `play -human 7` is rejected.
Zero listed issues reproduce.
