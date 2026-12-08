# Tricolor — a garbage-collector laboratory (Rust, zero dependencies)

**Status: Phase 3 (adversarial review) complete** — 10 findings fixed, see REVIEW.md. Stretch features and polish in progress (PLAN.md).

Five collectors run the same mutator programs on simulated word-addressed memory and are checked
against a no-GC oracle:

| collector | what |
|---|---|
| `ms` | stop-the-world mark-sweep, best-fit coalescing free-space manager |
| `semi` | Cheney semispace copying collector |
| `gen` | generational: copying nursery + mark-sweep old space, write barrier + remembered set |
| `inc-dijkstra` / `inc-yuasa` | incremental tri-colour with insertion / deletion barrier |
| `inc-none` | incremental with no barrier (intentionally unsound) |

## Quick start
```
cargo build --release
target/release/tricolor run -w lists -n 300 --verify 500     # all collectors vs oracle
target/release/tricolor fuzz --seeds 150 --stress            # differential fuzzing
target/release/tricolor gen trees -n 50 > trees.gc           # emit a workload as a script
target/release/tricolor run trees.gc --gc gen
cargo test
```
