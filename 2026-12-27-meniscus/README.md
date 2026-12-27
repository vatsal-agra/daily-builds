# Meniscus

A lens-design laboratory: trace, diagnose, optimise and invent lenses. **In progress.**
Phases 1 to 3 are done: the core works and has been through an [adversarial review](REVIEW.md).
Next: a browser studio, pictures through the lens, and tolerancing. See [PLAN.md](PLAN.md).

```
cargo build --release
cargo test --release
./target/release/meniscus help
./target/release/meniscus analyse designs/cooke.lens
./target/release/meniscus invent --efl 50 --f 5 --field 20 --elements 3
```
