# Strips — a from-scratch PDDL planner

Status: **Phase 2 complete** (core build). See PLAN.md.

```
go build -o strips .
./strips solve domains/blocks.pddl domains/blocks-p1.pddl
./strips solve domains/hanoi.pddl domains/hanoi-p1.pddl -opt
./strips validate DOMAIN PROBLEM PLAN
./strips bench domains/logistics.pddl domains/logistics-p1.pddl
```

Done so far: PDDL parser, grounder (static elimination, relaxed reachability, negative-precondition compilation),
search (BFS, A*, WA*, GBFS multi-queue with preferred operators, EHC), heuristics (blind, goal-count, hmax, hadd, hFF,
landmark count), independent lifted plan validator, problem generators.
