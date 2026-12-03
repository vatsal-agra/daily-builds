# Strips — a from-scratch PDDL classical planner

## Concept
Give it a PDDL `domain` + `problem`; it returns a provably valid plan (or proves none exists in the
delete-relaxation / exhaustively). Implements the machinery behind Fast Downward / FF / LAMA in miniature:
PDDL parsing, typed grounding with relaxed-reachability pruning, delete-relaxation heuristics
(h_max, h_add, h_FF), fact landmarks, and several search algorithms — plus an *independent* plan validator that
checks plans against the lifted domain (not the grounded task), and an HTML plan explorer.

## Why interesting
AI planning is a new domain for this repo (logic builds exist — SAT, Prolog, Datalog — but no
goal-directed state-space search with heuristics derived automatically from a declarative model).
The heuristics are *domain-independent*: the same code solves blocksworld, logistics and gripper.

## Architecture (Go, stdlib only)
- `sexpr.go`  tokenizer / s-expression reader with line numbers for errors
- `pddl.go`   domain & problem AST: types, constants, predicates, actions, `=`, negative preconds, `:action-costs`
- `ground.go` lifted → ground task: static-predicate elimination, relaxed reachability, fact/op numbering
- `heur.go`   h_blind, goal-count, h_max, h_add, h_FF (relaxed plan), LM-count (landmarks)
- `search.go` BFS, A*, weighted A*, greedy best-first (+ preferred ops), enforced hill-climbing
- `validate.go` independent lifted plan validator with step-by-step diagnostics
- `report.go` self-contained HTML plan explorer (state timeline, fact diffs)
- `main.go`   CLI: `solve`, `validate`, `ground`, `report`, `bench`

## Features
Required:
1. **R1 PDDL parser** (typing with hierarchy, constants, `=`, negative preconditions, comments, good errors).
2. **R2 Grounder** with static elimination + relaxed-reachability pruning.
3. **R3 Search + heuristics**: BFS, A*, GBFS, WA*, with h_max/h_add/h_FF/goal-count; optimal with admissible h.
4. **R4 Independent plan validator** against the lifted model, with precise failure messages.
Stretch:
5. S1 Fact landmarks (LM-count heuristic) + enforced hill-climbing.
6. S2 `:action-costs` / `(:metric minimize (total-cost))` cost-aware optimal search.
7. S3 HTML plan explorer report.
8. S4 Unsolvability detection (relaxed unreachable goal; exhaustive proof) and benchmark table across planners.
