# Meniscus

A lens-design laboratory: trace, diagnose, optimise and invent lenses. **In progress.**
Phases 1 to 5 are done: core, review, browser studio (`dist/meniscus.html`), pictures and tolerancing.
Verified by `cargo test --release`, `test/studio.mjs`, `test/outside.py` and `demo.sh`. See [PLAN.md](PLAN.md).

```
cargo build --release
cargo test --release
./target/release/meniscus help
./target/release/meniscus analyse designs/cooke.lens
./target/release/meniscus invent --efl 50 --f 5 --field 20 --elements 3
```
