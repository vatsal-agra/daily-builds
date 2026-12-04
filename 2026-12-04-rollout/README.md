# Rollout — MCTS game-AI lab (work in progress)

A from-scratch Monte Carlo Tree Search lab in Go (stdlib only): four board games, one generic
search engine, an Elo arena and a browser UI.

## Status
- [x] Phase 1 — plan (`PLAN.md`)
- [x] Phase 2 — core build: game engines, UCT, MCTS-Solver, arena
- [x] Phase 3 — adversarial review (`REVIEW.md`)
- [ ] Phase 4 — stretch + polish (web UI, RAVE, parallel, alpha-beta)
- [ ] Phase 5 — verification
- [ ] Phase 6 — ship

## Phase 2 notes
Required features 1-4 implemented and covered by `go test`:
engines (perft-verified), UCT MCTS, MCTS-Solver (every proof cross-checked against exhaustive
alpha-beta), arena with Wilson CI and Bradley-Terry Elo. Try: `go run . demo`.
