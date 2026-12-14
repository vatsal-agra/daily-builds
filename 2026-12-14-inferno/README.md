# Inferno
A from-scratch Datalog engine in Rust. **Status: Phase 3 (adversarial review) complete** — plan in
[PLAN.md](PLAN.md), review findings and fixes in [REVIEW.md](REVIEW.md).

Try it: `cargo build --release && ./target/release/inferno run examples/family.dl` ·
`inferno explain examples/policy.dl 'allowed(alice, prod, deploy)'` · `inferno plan examples/family.dl`
