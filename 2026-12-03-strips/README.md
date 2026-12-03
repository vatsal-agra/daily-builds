# Strips — a from-scratch PDDL planner

Status: **Phase 3 complete** (adversarial review: see REVIEW.md, 10 issues found and fixed).

```
go build -o strips .
./strips solve domains/blocks.pddl domains/blocks-p1.pddl
./strips solve domains/hanoi.pddl domains/hanoi-p1.pddl -opt
./strips validate DOMAIN PROBLEM PLAN
./strips bench domains/logistics.pddl domains/logistics-p1.pddl
```

Done so far: PDDL parser, grounder, search (BFS, A*, WA*, lazy GBFS with preferred operators, EHC), heuristics
(blind, goal-count, hmax, hadd, hFF, landmark count), independent lifted plan validator, generators.
