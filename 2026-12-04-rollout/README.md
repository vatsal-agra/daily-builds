# Rollout — a Monte Carlo Tree Search game-AI lab

A from-scratch **MCTS** lab in Go (standard library only, ~3,700 lines including tests and UI).
Four rule-complete games sit behind one `Game` interface; one generic search engine plays them all;
an arena measures strength with Elo and confidence intervals; and a browser UI lets you play the
engine while it shows you *what it is thinking* (per-move visit heatmap, win%, proven results).

## Run it
```bash
cd 2026-12-04-rollout
go run . serve                      # http://127.0.0.1:8080 — play in the browser
go run . demo                       # guided tour on the CLI
go run . play -game connect4 -agent uct:20000+smart        # terminal game
go run . analyze -game connect4 -agent uct:20000+smart -moves 3,0,3,0,3
go run . arena -game hex7 -games 40 random uct:1500 rave:1500   # Elo table
go run . perft -game othello -depth 6                      # rule-engine check
go test -race ./...                 # 50 tests
./verify.sh                         # vet + gofmt + race tests + CLI + live-server checks (24 checks)
```
Games: `tictactoe connect4 othello6 othello hex7 hex9`.
Agents: `random`, `uct:N`, `uct:250ms`, `rave:N`, `ab:D`, with flags `+smart` (playout policy), `+rave`,
`+nosolve`, `+wK` (K parallel trees), `+cX` (exploration constant), e.g. `uct:20000+smart+w4`.

## Features
| | Feature | Status |
|-|---------|--------|
| 1 | **Four rule-complete engines** — Tic-Tac-Toe, Connect 4, Othello 6×6/8×8 (with real pass rules), Hex 7×7/9×9 (incremental union-find win detection). Perft-verified against published counts. | required ✔ |
| 2 | **UCT MCTS** — selection / expansion / playout / backprop, iteration *or* wall-clock budgets, robust-child choice, full analysis output (visits, win rate per move, depth, value). | required ✔ |
| 3 | **MCTS-Solver** — exact proven win/loss/draw propagated up the tree, pass-aware (parent and child may share the side to move), early stop, proven moves preferred. Every proof is cross-checked against exhaustive alpha-beta in the tests. | required ✔ |
| 4 | **Arena** — parallel round-robin, colours alternate, shared random openings per colour-swapped pair, W/D/L, Wilson 95% CI, Bradley–Terry Elo (regularised so perfect records stay finite); reproducible regardless of parallelism. | required ✔ |
| 5 | **Web UI** — canvas renderers for gravity-drop, grid and hex boards, AI-thinking heatmap, win-chance bar from *your* point of view, candidate table with proven labels, hint, undo, forced-pass button, light/dark. | stretch ✔ |
| 6 | **RAVE / AMAF** blending for faster learning in Hex. | stretch ✔ |
| 7 | **Root-parallel search** across goroutines (merged visit counts, proofs shared). | stretch ✔ |
| 8 | **Alpha-beta minimax** baseline (iterative deepening under a node budget) — also the test oracle. | stretch ✔ |
| 9 | **Heuristic playouts** — Connect 4 win/block, Othello corner/X-square policy. | stretch ✔ |

## Measured results (deterministic, iteration-budgeted; 40 games per pair, 2 random opening plies)
| Match | Result |
|-------|--------|
| `rave:1500` vs `uct:1500`, Hex 7×7 | RAVE **77.5%** (CI 62–88%) |
| `uct:1000+smart` vs `uct:1000`, Connect 4 | smart playouts **65%** |
| `uct:1000+smart` vs `uct:1000` vs random, Othello 6×6 | 92.5% / 57.5% / 0% |
| `uct:2000+smart` vs `ab:6`, Connect 4 | 52.5% — roughly level with depth-6 alpha-beta |

## Design notes & honest caveats
* **Proofs are exact; absence of a proof means "unproven", not "even".** The solver never reports a wrong
  result (tested against exhaustive search), but UCT may stop visiting a move it is confident is bad, so a root
  can show a proven-draw child while siblings remain unproven.
* **Hex has no swap rule**, so 9×9 is heavily first-player favoured.
* **Time-budgeted agents are non-deterministic**; iteration-budgeted ones are exactly reproducible.
* **Server hardening**: request size cap, illegal-move rejection by replay, agent budgets capped (≤2M playouts /
  15 s / 3M search nodes), max 2 concurrent searches (others get 503 + `Retry-After`). It binds to localhost by default.
* The server is **stateless** — the client sends the move list; the server replays and validates it every time.

## Why I chose this today
The ledger has plenty of solvers, compilers and renderers but no game-AI build, and MCTS is the algorithm
that made AlphaGo possible while being tiny to write — yet the interesting parts (proof propagation through
passes, RAVE bookkeeping, measuring strength honestly) are exactly what tutorials skip. It also produces
something you can *play*, which makes the search tangible.

## Where a human could take this next
* **Neural priors** (PUCT with a policy/value net trained from self-play) — the `Game` interface and the
  analysis structure are already the right shape; Connect 4 / Othello 6×6 are small enough to train on a laptop.
* **Tree reuse and transposition tables** (Connect 4 transposes heavily), plus a bitboard Connect 4 for 50× faster playouts.
* **Hex swap rule**, Go 9×9 (needs ko/superko), and a **proof-number search** hybrid for exact endgames.
* **Persisted arenas**: store game records (already returned by `RunArena`) and render a replay/ELO-over-time page.
* **Opening books** from deep offline searches, served by the UI as "book move".

## Layout
```
game.go tictactoe.go connect4.go othello.go hex.go   engines + registry
mcts.go minimax.go agents.go                         search, baselines, spec parser
arena.go                                             tournament, Wilson CI, Bradley–Terry Elo
server.go web/index.html                             JSON API + embedded UI
main.go                                              CLI
rollout_test.go review_test.go features_test.go      50 tests;  verify.sh = end-to-end
PLAN.md REVIEW.md                                    plan and the adversarial review (13 findings)
```
