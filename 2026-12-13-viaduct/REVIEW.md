# Viaduct: adversarial review

I reviewed my own Phase 2 build as a hostile reviewer would. I attacked it with fuzzers and
oracles rather than by reading alone:

* **Router-legality fuzzer** (`internal/fuzz`): seeded random boards × {1, 2, 4} layers ×
  {default, explicit} grid. Every result must have **zero** DRC errors other than opens, and
  the number of opens must equal the number of nets the router *says* it failed.
* **DRC oracle** (`drc/brute_test.go`): 200 random boards of tracks and vias. The spatial-hash
  DRC must report exactly the same shorts and clearance violations as an O(n²) loop.
* **Round trip**: route → write `.vd` → re-parse → DRC must still be clean.
* Hand probes: 1-layer boards, 4-layer boards, 0.5 mm-pitch QFPs, an empty board, malformed
  input, determinism (two runs must give byte-identical output) and a 74-net random board for
  timing.

Each finding below gives its severity, how I found it, and the fix. All are fixed.

## Found while building (Phase 2, before the formal review)

| # | Sev | Finding | Fix |
|---|-----|---------|-----|
| B1 | **High** | The DRC spatial hash binned items by their exact bounding boxes. Two items closer than the clearance but in neighbouring hash cells were **never compared**, so a real clearance violation could go unreported. It showed up as a false "dangling" warning whose neighbour sat in the next cell. | Boxes are inflated by the clearance before hashing, so any pair within the clearance shares a cell. Point queries scan every cell their disc touches. The brute-force oracle test now guards this. |
| B2 | Med | The dangling-end check tested the track's *endpoint* rather than its *end cap*. Every track that legitimately ended 0.05 mm short of a pad edge (its copper overlapping the pad) was flagged: 14 false warnings on the first board. | The test uses a disc of the track's radius at the end. |

## Review findings

| # | Sev | Finding | Fix |
|---|-----|---------|-----|
| R1 | **High** | **Hard-blocking mode never checked its source nodes.** A* starts at the tree and pad terminal cells at cost 0, with no conflict test. In legalisation a net could "successfully" re-route from a terminal cell inside another net's keepout. The new route would still conflict, so the legalise loop could spin forever or end in the `internal error` path. | When blocking hard, sources that are not yet the net's own copper must be conflict-free. When negotiating, they pay congestion like any other node (before, they were free, so congestion at a pad got no pressure). Legalisation also has a hard iteration cap as a backstop. |
| R2 | **High** | **Coarse grid lost routable boards.** On one layer, `blinky` left GND unrouted on the default 0.55 mm grid, yet it routes fully at 0.275 mm (single tracks fit between DIP pins only when aligned). On a 0.5 mm QFP64, 2 of 6 pads had **no grid access at all**. | Automatic grid refinement. If nets fail and the board sets no `grid` rule, the router retries at half pitch and keeps the better result (more nets, then less wire). It reports what it did. `-no-refine` turns it off. |
| R3 | **High** | **The fuzzer was lying to me.** `bench.Generate` never wrote `Rules.Grid` into the board text. Every "explicit grid" fuzz case silently re-tested the default grid (the outputs were identical, which gave it away). | The generator emits `grid`. The legality fuzz now really covers fine grids. |
| R4 | Med | The present-congestion factor grew without bound (2.5×10⁸ by iteration 50). That is far beyond float32 cost precision, so the history and base costs were numerically erased. | `pres` is capped at 1000. I also added stagnation detection. Measuring it showed a ~30-iteration plateau *before* a successful convergence: with a 12-iteration window it gave up on a board that converges at iteration 40. So the window is 40, and it only matters with `-iters` > 50. |
| R5 | Med | `board.Write` skipped any footprint whose name the library could generate. A user's custom `DIP8` came back as the library DIP8 on re-read, silently changing the design. | Footprints carry a `Custom` flag, and custom ones are always written. Covered by a round-trip test. |
| R6 | Med | Parse errors came out of line order: net errors were resolved last, so they were listed after later lines. A part with a bad footprint also cascaded into "unknown part" errors on every net that used it. | Errors are sorted by line. Parts that failed are remembered and the nets that reference them don't pile on. |
| R7 | Med | `REF.PIN` was split at the *last* dot, so a pin named `1.1` (legal in a custom footprint) could never be referenced. | Split at the first dot (refs may not contain dots). |
| R8 | Low | A second `board` line silently overrode the first. | It is an error now. |
| R9 | Low | Pads closer to the board edge than the edge rule passed DRC silently. Only routed copper was checked. | Reported as an `edge-clearance` warning ("move the part"). |
| R10 | Low | `check` said "OK" for boards that could not be routed: unreachable pads, or nets with one pin (usually a typo). | `check` builds the routing grid, then lists pads with no grid access and suggests the refined pitch. It also warns about single-pin nets. |
| R11 | Low | The DRC tolerance (1e-6) equalled the writer's rounding (1e-6). The router puts parallel tracks at *exactly* the clearance, so rounding in a written `.vd` could turn into false clearance errors after re-reading. | The DRC tolerance is 1e-5 mm (10 nm, far below fab resolution). The round trip is now tested on every example. |
| R12 | Low | No way to bound run time from the CLI, and the exit codes weren't documented. | `-time` flag. The exit codes (0 ok / 1 error / 2 usage / 3 DRC errors / 4 unrouted nets) are in `--help`. |
| R13 | Low | Track-layer errors in a routed file had no location. | The message gives the track's coordinates. |

## Things I checked and found correct (not issues)
* **Track-vs-track legality between grid cells.** Two axis-aligned unit segments on the
  lattice can only meet at lattice points. Point-to-segment distances between lattice features
  are always attained at endpoints. So cell-centre conflict radii are *exact* for routed
  copper, and only fixed, off-grid pads need the separate edge maps.
* **A\* heuristic.** Manhattan distance to the pin's bounding box, plus the via cost when the
  pin has no terminal on the current layer. Both are admissible and consistent.
* **Determinism.** Two runs give byte-identical `.routed.vd` output.

## Gate: fresh run-through
After the fixes: the legality fuzz is clean, the DRC oracle passes 200/200, the round trip is
clean on every example, the QFP64 and 1-layer blinky route 100%, and malformed input gives
sorted, non-cascading errors. Details are in the Phase 5 test suite.

## Found during verification (Phase 4–5) and fixed
| # | Sev | Finding | Fix |
|---|-----|---------|-----|
| V1 | **High** | The headless-browser test found that the studio **crashed on the success path**. A clean DRC serialised `violations` as JSON `null`, and the page iterated it (`j.drc.violations is not iterable`). Every board that routed cleanly showed "Request failed". | `drc.Check` and `gerber.Extract` always return empty slices, never nil. The UI guards anyway. A server test asserts `"violations":[]`. |
| V2 | Low | The LVS reported the same short once per pad (4× "nets GND and THR are one copper island"). | Each net pair is reported once. |
| V3 | Low | The sequential router's summary read "0 iterations (converged)". | It now reads "sequential, one pass". |
| V4 | Low | `demo.sh` died silently after its first line: `check … | head -1` raised SIGPIPE under `set -o pipefail`. | It uses `sed -n 1p`. |
