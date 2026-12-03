# Strips — a from-scratch PDDL planner

Status: **Phase 5 complete** (31 checks via `go test -race` + `verify.sh` all green).

```
go build -o strips .
./strips solve domains/blocks.pddl domains/blocks-p1.pddl
./strips solve domains/hanoi.pddl domains/hanoi-p1.pddl -opt
./strips report domains/logistics.pddl domains/logistics-p1.pddl -o report.html
```
Added in this phase: HTML plan explorer (`report`), landmark heuristic + EHC, `:action-costs`, unsolvability proofs,
benchmark table (`bench`), memory/time guards. Full README arrives in Phase 6.
