# Strips — a from-scratch PDDL planner

Give it a PDDL domain and problem; it grounds the model, searches with domain-independent heuristics it derives
*automatically from the declarative description*, and returns a plan that is then re-checked by an **independent
validator** that works on the lifted domain (sharing no code with the grounder or the search). Go, standard library
only, ~3,700 lines including 730 lines of tests.

```
go build -o strips .
./strips solve domains/blocks.pddl domains/blocks-p1.pddl          # satisficing: lazy GBFS, hFF + landmarks
./strips solve domains/hanoi.pddl  domains/hanoi-p1.pddl -opt       # A* + hmax: 15 steps, "proven optimal"
./strips report domains/logistics.pddl domains/logistics-p1.pddl -o report.html   # interactive explorer
./strips bench domains/logistics.pddl domains/logistics-p1.pddl     # ten planners side by side
./strips validate DOMAIN PROBLEM PLAN                               # check any plan file
./strips ground domains/doors.pddl domains/doors-p1.pddl -lm        # grounding stats + fact landmarks
./strips gen blocks 40 7 > p.pddl                                   # random instances: blocks|gripper|hanoi|logistics
./verify.sh                                                          # build + go test + 63 end-to-end checks
```
Exit status: 0 solved, 1 error, 2 proved unsolvable, 3 limit/timeout, 4 invalid plan.

## Features
**Required**
1. **PDDL parser** — `:typing` with hierarchies, constants, `=`, negative preconditions/goals, `:action-costs`,
   case-insensitive, CRLF, comments; errors carry line numbers and name unsupported constructs (`or`, `forall`, …).
2. **Grounder** — static-predicate elimination, relaxed-reachability pruning (blocks-100 → 20,000 operators in 0.4 s),
   always-true fact pruning, add-wins effect semantics, negative preconditions compiled to complement facts so the
   ground task is pure STRIPS; goals refuted during grounding when unreachable.
3. **Search + heuristics** — BFS, A*, weighted A*, **lazy** greedy best-first with preferred-operator queues and
   boosting (FD-style, multi-heuristic alternation), enforced hill-climbing (with fallback); heuristics: blind,
   goal-count, h_max (admissible), h_add, h_FF (relaxed plans + helpful actions). Optimality is only claimed when
   it is true (A*, w=1, admissible h; BFS on unit costs).
4. **Independent plan validator** — replays the plan on the lifted domain with a plain set-of-atoms state; precise
   messages (`step 4 (pick ball2 rooma left): precondition (free left) is false`), type/arity/unknown-object checks,
   goal check including negative goals. Every plan the planner prints is validated before it is shown.

**Stretch (all four shipped)**
5. Fact **landmarks** (Zhu–Givan fixpoint) + LAMA-style LM-count heuristic.
6. **Action costs** (`:action-costs`, `(:metric minimize (total-cost))`) with cost-aware optimal search.
7. **HTML plan explorer** — self-contained, light/dark: step list, fact diffs, goal progress, play/scrub, fact×time
   timeline for every fact that changes.
8. **Unsolvability proofs** (relaxed dead end at grounding/root, or exhaustion of the state space) and the `bench` table.

Safety rails: `-timeout`, `-max` expansions, `-maxnodes` memory guard (default 3M states), deterministic search.

## Verification
`go test -race ./...` (19 test groups) and `./verify.sh` (63 checks). Highlights: BFS, A*+blind and A*+hmax agree on
the optimal cost of 24 random instances; Hanoi optimum is 2ⁿ−1 for n=1..6; h_max ≤ true optimum; every reported
landmark is verified necessary by brute force; removing any step of an optimal plan makes the validator reject it;
cost-aware A* picks 3 cheap moves (cost 3) over 1 pricey jump (cost 10) while BFS does not claim optimality;
a contradictory goal invisible to the relaxation is proven unsolvable by exhaustion. REVIEW.md lists the 10 issues
the adversarial pass found (lazy GBFS rewrite was the big one: blocks-30 went from timeout to 0.05 s).

Sample numbers (this machine): logistics-15 in 0.4 s, blocks-60 (282–326 steps) in 3.5 s, Hanoi-12 plan in ~6 s.
Honest caveat: on the small bench, A*+h_max is *slower* than A*+blind — h_max is admissible but weak and costs a
relaxed exploration per node. LM-cut or a PDB would be the right optimal heuristic (see below).

## Why this today
The repo has SAT, Prolog, Datalog, model checkers and solvers, but nothing that *searches* a declarative model with
heuristics derived from the model itself. Planning is the classic place where that idea (delete relaxation) turned
brute-force search into something that solves 300-step plans, and it is small enough to build faithfully in a day.

## Where a human could take this next
- LM-cut / merge-and-shrink for stronger admissible heuristics; landmark orderings (reasonable/greedy-necessary).
- Lazy WA* and restarting weighted A* (the LAMA anytime loop); h_FF with cost+1 to tame zero-cost plateaus.
- Mutex groups / invariant synthesis (SAS⁺ translation) for compact states and better dead-end detection.
- ADL: `or`, `forall`, `when` via compilation; derived predicates; numeric fluents; temporal PDDL.
- A trace viewer that draws domain-specific pictures (block towers, road maps) from a tiny layout DSL.
