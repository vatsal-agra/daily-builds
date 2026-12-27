# Meniscus

A lens-design laboratory: trace, diagnose, optimise and invent lenses. **In progress.**
Phase 2 is done: the ray engine, aberration analysis, optimiser and inventor all work from the
command line. See [PLAN.md](PLAN.md).

```
cargo build --release
./target/release/meniscus help
./target/release/meniscus analyse designs/cooke.lens
./target/release/meniscus invent --efl 50 --f 5 --field 20 --elements 3
```
