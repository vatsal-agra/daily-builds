# Inferno
A from-scratch Datalog engine in Rust. **Status: Phase 5 (verification) complete — 39 tests + demo.sh green** — plan in
[PLAN.md](PLAN.md), review findings and fixes in [REVIEW.md](REVIEW.md). Final README lands in Phase 6.

Shipped so far: parser with caret diagnostics + lints · semi-naive indexed engine · stratified negation ·
aggregates (`count/sum/min/max`) · provenance (`explain`) · `whynot` · magic-sets (`magic`) · `bench` ·
differential `fuzz` · `repl`.

```
cargo build --release
./target/release/inferno run examples/sales.dl
./target/release/inferno explain examples/policy.dl 'allowed(alice, prod, deploy)'
./target/release/inferno whynot  examples/policy.dl 'allowed(dave, repo, write)'
./target/release/inferno magic   examples/samegen.dl 'sg(l, X)' --show
./target/release/inferno bench && ./target/release/inferno fuzz --cases 500
```

Verification: `cargo test --release` (39 tests incl. Floyd–Warshall / Rust-oracle checks, 600-program differential
fuzz naive ≡ semi-naive ≡ magic, proof-tree validation of every derived fact, CLI golden tests) and `./demo.sh`.
