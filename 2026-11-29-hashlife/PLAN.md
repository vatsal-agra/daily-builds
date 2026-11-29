# Hashlife — Plan

## Concept
A Game of Life engine built on Gosper's **Hashlife** algorithm, in Go. Universe = canonical
(hash-consed) quadtree; the future of every node is memoized, so repetitive patterns are
computed once. A glider gun reaches generation 2^40 in milliseconds. Includes CLI, RLE
import/export, arbitrary B/S rules, and a browser viewer served by the Go binary.

## Why interesting
Nothing in the ledger touches cellular automata. Hashlife is a beautiful "memoization turns
exponential time into logarithmic" algorithm, and testable against a naive simulator.

## Architecture
- `life/node.go` — canonical quadtree nodes (level, nw/ne/sw/se, pop), intern table, rule.
- `life/step.go` — `Result(n, k)`: centre-half advanced 2^k gens (memoized per node+k).
- `life/universe.go` — set/get cells, expand, `Advance(n)` for any n via binary decomposition, bbox, population.
- `life/rle.go` — RLE parse/write (with `rule = B3/S23` header).
- `life/naive.go` — sparse-set reference simulator (for differential tests).
- `cmd/hashlife` — CLI: `run`, `info`, `render`, `serve`.
- `web/` — embedded canvas viewer (pan/zoom, play, jump), JSON API for viewport tiles.

## Features
Required:
1. **R1 Hashlife core**: hash-consed quadtree + memoized power-of-two stepping.
2. **R2 RLE I/O**: parse and write standard RLE incl. rule header and comments.
3. **R3 Arbitrary generation jumps**: advance by any N (not just 2^k) exactly, up to 2^60.
4. **R4 Stats & CLI**: population, bounding box, node count, cache stats; ASCII/PBM render of any region; built-in pattern library.
Stretch:
5. S1 Arbitrary outer-totalistic rules (B/S notation) in the Hashlife base case.
6. S2 Web viewer (canvas, pan/zoom, step/jump, pattern picker).
7. S3 Periodicity / spaceship detector (period + displacement).
8. S4 Garbage collection of the node table.
