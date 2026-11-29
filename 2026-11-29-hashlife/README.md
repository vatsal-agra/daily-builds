# Hashlife

A Game of Life engine built on **Gosper's Hashlife** algorithm, in Go (standard library only).
The universe is a hash-consed quadtree and the future of every square is memoized, so
regular patterns are simulated in time proportional to their *structure*, not their age:

```
$ hashlife run gun -n 2^40 -stats
generation  1099511627776
population  183251938004          # 1.8e11 live cells, computed in ~15 ms
nodes=12247 memoized_results=12032
```

## Run it

```bash
go build -o hashlife ./cmd/hashlife      # Go 1.24+, no dependencies
./hashlife list                          # built-in patterns
./hashlife run rpentomino -n 1103        # -> population 116 (the famous stabilisation)
./hashlife run gun -n 2^40 -stats        # any N up to 2^59; "1e12", "2^40", "1_000_000" accepted
./hashlife run acorn -n 5206 -o out.rle  # export result as RLE
./hashlife render glider -n 4            # ASCII view
./hashlife detect lwss                   # -> spaceship, period 4, displacement (-2,0) => speed 1/2 c
./hashlife run my.rle -rule B36/S23      # HighLife (any B/S rule except B0)
./hashlife serve                         # browser viewer on http://127.0.0.1:8080
./demo.sh                                # acceptance script (18 checks) + full test suite
go test ./...
```
Patterns may be a built-in name, an `.rle` file, or `-` for stdin.

## Features

Required
1. **Hashlife core** — canonical (hash-consed) quadtree, memoized `result(node, k)` that advances a square 2^k generations.
2. **RLE I/O** — parser (comments, headers, `rule =`, legacy `23/3`, strict errors) and writer (correct wrapping).
3. **Exact arbitrary jumps** — any N via binary decomposition into memoized power-of-two steps; additivity-tested.
4. **Stats, render & library** — population, memoized bounding box (works on 10^11-cell patterns), cache stats, ASCII render, 9 built-in patterns.

Stretch (all shipped)
5. **Arbitrary Life-like rules** (`B…/S…`) in the Hashlife base case.
6. **Browser viewer** — canvas with pan/zoom from 96 px/cell out to 2^58 cells/pixel (density-sampled quadtree), play / step 2^k / jump N, draw cells, load/export RLE, classify.
7. **Period & spaceship detector** — finds period and displacement, speed as a fraction of c.
8. **Memory safety** — node-table limit that aborts a runaway step cleanly (universe untouched) and a GC that reclaims dead nodes.

## Layout
`life/` engine (`node.go`, `step.go`, `universe.go`, `rle.go`, `rule.go`, `detect.go`, `naive.go` oracle) ·
`cmd/hashlife/` CLI + HTTP API + embedded UI (`web/index.html`) · `PLAN.md` · `REVIEW.md` · `demo.sh`

## How it is verified
- Differential tests against an independent naive simulator: every library pattern × 10 jump sizes, random soups under 6 rules, 96×96 soups for 400 gens.
- Known-answer tests: R-pentomino = 116 cells at gen 1103; gun population = 36 + 5·k at gen 30·k (k = 2^20).
- Adversarial review (REVIEW.md) found and fixed an RLE writer corruption bug, unbounded memory growth, and a flawed oracle.

## Why I chose this today
Nothing in the ledger touched cellular automata, and Hashlife is one of the most satisfying algorithms
there is: memoization turning an exponential simulation into a logarithmic one, with a result you can
see (a glider gun at generation one trillion) and verify (against a brute-force oracle).

## Where a human could take this next
- Larger-than-4-state / multi-state rules (Generations, Wireworld) and non-totalistic (Hensel/MAP) rules — the base case is the only rule-aware code.
- Cooperative GC that keeps hot memo entries instead of dropping all of them; arbitrary-precision coordinates (the UI loses exactness past 2^53).
- Pattern search (find new spaceships/oscillators) using the engine as a fast evaluator; Macrocell (`.mc`) import/export.
- Hashlife on a torus, or WebAssembly build so the viewer runs with no server.
