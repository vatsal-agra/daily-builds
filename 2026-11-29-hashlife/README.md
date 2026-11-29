# Hashlife (in progress)

Go implementation of Gosper's Hashlife for Life-like cellular automata.

Status — phase 2 complete (4 required features working):
- R1 hash-consed quadtree + memoized power-of-two stepping (`life/`)
- R2 RLE parse/write with rule headers
- R3 exact jumps of any N generations (e.g. `hashlife run gun -n 2^40` takes ~15 ms)
- R4 stats, ASCII render, built-in pattern library, CLI

See PLAN.md. Try: `go run ./cmd/hashlife run gun -n 2^40 -stats`.
