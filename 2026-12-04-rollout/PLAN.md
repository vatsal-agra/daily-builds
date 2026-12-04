# Rollout — PLAN

## Concept
**Rollout** is a from-scratch **Monte Carlo Tree Search (MCTS) game-AI lab** in Go (stdlib only).
Four rule-complete board games sit behind one `Game` interface; a single generic search engine
plays all of them; an arena measures agent strength with Elo; a browser UI lets a human play
the AI while seeing *what the AI is thinking* (visit-count heatmap, win probability, proven results).

## Why it's interesting
MCTS is the algorithm behind AlphaGo's search, yet it is only ~300 lines when written properly.
The interesting parts are the details most tutorials skip: the *solver* (propagating proven
wins/losses through the tree, including Othello passes where the same player moves twice),
RAVE/AMAF for Hex, root parallelism, and honest strength measurement (Bradley–Terry Elo with
confidence intervals) instead of "it feels smart". The repo has no MCTS / game-AI build yet.

## Architecture
```
game.go        Game interface + registry (Describer for UI, optional Heuristic/Playout hooks)
tictactoe.go connect4.go othello.go hex.go     rule engines
mcts.go        UCT tree search, MCTS-Solver, RAVE, smart playouts, root parallelism
minimax.go     alpha-beta negamax baseline / ground-truth oracle for tests
agents.go      spec parser: "uct:2000+smart+w4", "rave:5000ms", "ab:6", "random"
arena.go       round-robin tournament, parallel games, W/D/L, Wilson CI, Bradley-Terry Elo
server.go      stateless JSON API + embedded web UI (web/index.html)
main.go        CLI: serve | arena | analyze | play | perft | demo
```

## Features
| # | Feature | Tier |
|---|---------|------|
| 1 | Four rule-complete engines (Tic-Tac-Toe, Connect 4, Othello 6x6/8x8 with passes, Hex 7x7/9x9) behind one interface, verified by perft counts and known results | **required** |
| 2 | Generic UCT MCTS (selection/expansion/rollout/backprop, iteration or time budget) with robust-child move choice and full analysis output | **required** |
| 3 | MCTS-Solver: exact proven win/loss/draw propagation (pass-aware), early termination, validated against exhaustive minimax | **required** |
| 4 | Arena: parallel round-robin, alternating colours + random openings, W/D/L, Wilson CI, Bradley–Terry Elo | **required** |
| 5 | Interactive web UI: play any game vs any agent, AI-thinking overlay (visits heatmap, win%, proven labels), undo, light/dark | stretch |
| 6 | RAVE / AMAF blending (Hex, others) | stretch |
| 7 | Root-parallel search across goroutines | stretch |
| 8 | Alpha-beta minimax baseline agent (also the test oracle) | stretch |
| 9 | Heuristic playout policies (Connect4 win/block, Othello corners) | stretch |

Required = 1-4. Everything else stretch; goal is to ship all.
