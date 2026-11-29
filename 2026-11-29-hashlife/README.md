# Hashlife (in progress — phase 5 done)

Go implementation of Gosper's Hashlife for Life-like cellular automata.

Status — phase 2 complete (4 required features working):
- R1 hash-consed quadtree + memoized power-of-two stepping (`life/`)
- R2 RLE parse/write with rule headers
- R3 exact jumps of any N generations (e.g. `hashlife run gun -n 2^40` takes ~15 ms)
- R4 stats, ASCII render, built-in pattern library, CLI

See PLAN.md. Try: `go run ./cmd/hashlife run gun -n 2^40 -stats`.

Phase 3: adversarial review complete — see REVIEW.md (6 findings fixed, incl. an RLE
writer corruption bug and unbounded memory growth; now node-limit + GC).

Phase 4: stretch features shipped — S1 arbitrary B/S rules, S2 browser viewer (`hashlife serve`),
S3 period/spaceship detector (`hashlife detect`), S4 node-table GC + memory guard.

Phase 5: verification — `./demo.sh` (18 end-to-end checks through the real binary + HTTP API) and
`go test ./...` (oracle differential tests over 6+ rules, RLE round trips, GC, memory guard, detector,
server) all green.
