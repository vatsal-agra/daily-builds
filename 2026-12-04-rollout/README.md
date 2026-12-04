# Rollout — MCTS game-AI lab (work in progress)

A from-scratch Monte Carlo Tree Search lab in Go (stdlib only): four board games, one generic
search engine, an Elo arena and a browser UI.

## Status
- [x] Phase 1 — plan (`PLAN.md`)
- [x] Phase 2 — core build: game engines, UCT, MCTS-Solver, arena
- [x] Phase 3 — adversarial review (`REVIEW.md`)
- [x] Phase 4 — stretch + polish: web UI, RAVE, root-parallel, alpha-beta, smart playouts
- [x] Phase 5 — verification (`go test -race`, `verify.sh`: 24 checks green)
- [ ] Phase 6 — ship

## Phase 2 notes
Required features 1-4 implemented and covered by `go test`:
engines (perft-verified), UCT MCTS, MCTS-Solver (every proof cross-checked against exhaustive
alpha-beta), arena with Wilson CI and Bradley-Terry Elo. Try: `go run . demo`.

## Phase 4 notes
All five stretch features are in: browser UI (`rollout serve`, board renderers for drop/grid/hex, AI-thinking
heatmap, hint, undo, light/dark), RAVE, root-parallel trees (`+wN`), alpha-beta baseline (`ab:D`, iterative
deepening under a node budget) and heuristic playouts (`+smart`). Measured (40 games/pair, 2 random opening plies):
RAVE 77.5% vs plain UCT on Hex 7x7; smart playouts 65% vs plain on Connect 4; UCT+smart 2k = 52.5% vs alpha-beta depth 6.

## Phase 5 notes
`./verify.sh` runs vet, gofmt, `go test -race` (all features, deterministic strength tests) and CLI + live-server
smoke checks: 24/24 green. Verification also caught a real bug (solver-off searches leaked terminal-node proofs),
fixed in `mcts.go`. The web UI was additionally driven headlessly through full Connect 4 and Othello games
(including the pass button) with no JS errors.
