# Inferno
A from-scratch Datalog engine in Rust. **Status: Phase 2 (core build) complete — parser, semi-naive engine, stratified negation, provenance work end to end** — see [PLAN.md](PLAN.md).

Try it: `cargo build --release && ./target/release/inferno run examples/family.dl` ·
`inferno explain examples/policy.dl 'allowed(alice, prod, deploy)'` · `inferno plan examples/family.dl`
