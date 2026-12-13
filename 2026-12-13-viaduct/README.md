# Viaduct: a PCB autorouter whose output is checked by an independent checker

Describe a printed circuit board in a small text language: outline, design rules, parts from
a footprint library, and nets. Viaduct can **place** the parts, then **routes** every net on
1–8 copper layers with vias. An independent geometric **design-rule checker** then verifies
the result. Viaduct writes **Gerber RS-274X + Excellon** manufacturing files, and can read
those files back to **re-extract the netlist** (an LVS check that uses nothing but the files
you would send to a fab).

The core is **PathFinder negotiated congestion** (McMurchie & Ebeling, 1995), the algorithm
inside FPGA routers. Nets may overlap at first. Every shared grid node gets a "present" cost
that grows each iteration, plus a "history" cost that accumulates where fights keep happening.
The nets then negotiate their way to a legal solution. A legalisation pass guarantees the
router never emits an illegal board: a net is either routed legally or reported as unrouted,
with the reason.

Go 1.24, **standard library only**: ~5,200 lines of Go, a 350-line single-page studio and
~1,450 lines of tests.

![Viaduct studio routing the QFP44 breakout](docs/studio.png)

| `mcu.vd`: QFP44 breakout, 38 nets, 68 vias | `dense.vd`: two DIP28s on a bus, 20 nets |
|---|---|
| ![mcu](docs/mcu.png) | ![dense](docs/dense.png) |

Red is top copper, blue is bottom, white rings are vias. Both boards are DRC-clean, and the
sequential baseline router leaves nets unrouted on both.

## Run it

```sh
cd 2026-12-13-viaduct
go build -o viaduct ./cmd/viaduct

./viaduct check  examples/mcu.vd              # parse, validate, report grid access
./viaduct route  examples/mcu.vd -o out       # route + DRC -> out/mcu.routed.vd, out/mcu.svg
./viaduct drc    out/mcu.routed.vd            # re-check any routed board file
./viaduct gerber out/mcu.routed.vd -o gerber  # RS-274X copper/outline + Excellon drill
./viaduct lvs    out/mcu.routed.vd -d gerber  # read them back, extract netlist, compare
./viaduct place  examples/blinky.vd -route    # simulated-annealing placement, before/after routing
./viaduct bench  -n 20 -parts 22              # PathFinder vs sequential on random boards
./viaduct serve                               # web studio on http://127.0.0.1:8080

./demo.sh                                     # everything above + full test suite + browser test
```

`route` exit codes: 0 = everything routed and DRC-clean, 3 = DRC errors, 4 = some nets
unrouted, 1 = error, 2 = usage.

### The board language

```
board 40 30                      # mm
layers 2
rules track 0.3 clearance 0.25 via 0.7 drill 0.35 edge 0.5 ring 0.15   [grid g]
footprint MYPART                 # optional custom footprints
  pad 1 smd rect  -1 0 1.0 1.3
  pad 2 th  circle 1 0 1.6 1.6 drill 0.8
end
part U1 DIP8   at 14 15          # library: DIPn SOICn QFPn[_Pp] HDR1xN HDR2xN R/C/L/D0402..1206 SOT23 TO220
part C1 C0805  at 26 18 rot 90 fixed
net VCC U1.8 U1.4 C1.1
```

Routed files add `track <layer> x1 y1 x2 y2 <width> <net>` and
`via x y <dia> <drill> <net>` lines. So a routed board is still a `.vd` file, and `drc` can
check routing written by hand or by another tool.

## Features

### Required (all shipped)
1. **Board language and footprint library.** A parser collects every error, sorted by line
   and without cascades: unknown pins, a pin in two nets, overlapping parts, parts off the
   board, bad rules. Generated footprints: DIP, SOIC, QFP (any pitch), 1/2-row headers, chip
   passives, SOT23 and TO220. Custom footprints, 90° rotations, and a writer whose output
   re-parses to an identical board.
2. **Multi-layer grid A\* maze router.**
   * The grid pitch comes from the rules. The grid origin is *searched* so that as many pads
     as possible are reachable.
   * Pad keepouts use exact distances for both **cells and edges**. The edges matter because
     a segment between two legal cells can still clip a pad corner.
   * Through-via halos, same-net drill spacing, preferred-direction layers, and via and bend
     costs.
   * Multi-pin nets grow as Steiner-like trees: A\* runs from the whole tree to the nearest
     remaining pin.
3. **PathFinder negotiated congestion.** Present and history costs, a capped pressure
   factor, and incremental re-routing of conflicting nets. Then **legalisation**: the worst
   offenders are ripped up and re-routed with conflicts hard-blocked, so the output is always
   legal. If nets fail on the default grid, Viaduct **retries on a half-pitch grid** and keeps
   the better result.
4. **Independent geometric DRC and SVG render.** Exact stadium/rectangle distances in
   millimetres. It shares no code paths with the router's grid. It checks shorts, clearance
   (exact to the µm), opens (union-find through vias and through-hole pads), edge clearance,
   track width, annular ring, drill-to-drill spacing, off-board copper and dangling stubs.
   SVG output marks every violation.

### Stretch (all four shipped)
5. **Gerber RS-274X + Excellon writer, reader and LVS.** The reader handles the common
   subset (FS/MO, C/R/O apertures, draws, flashes, inch or mm) and *rejects* what it cannot
   read (arcs, regions, clear polarity) instead of misreading it. LVS rebuilds copper islands
   across layers through plated holes. It then checks that each net is exactly one island, that
   no island joins two nets, and the spacing between islands.
6. **Simulated-annealing placement.** It minimises HPWL, courtyard overlap, out-of-board area
   and **RUDY** congestion overflow, using displace/rotate/swap moves. A Lam-style range
   controller keeps acceptance near 44%, and spiral legalisation runs at the end. On
   `blinky`, routed wire drops from **155 to 84 mm**. From a random start, HPWL drops 235 → 101 mm.
7. **Web studio** (`viaduct serve`).
   * Editor with the bundled examples, and a canvas viewer with pan/zoom, layer toggles and
     net highlighting on hover.
   * PathFinder convergence chart, and a clickable DRC list that zooms to each violation.
   * Downloads: routed `.vd`, SVG and a Gerber `.zip`.
   * Light/dark themes and a phone layout.
   * Bounded concurrency and per-request time limits.
8. **Benchmark harness.** A seeded random-board generator, and PathFinder vs the classic
   sequential router (same grid, same costs, same net order):

| router | boards fully routed | nets routed | wire on common boards | vias | time | illegal boards |
|---|---|---|---|---|---|---|
| **PathFinder** | **20/20** | **730/730 (100%)** | 7453 mm | 601 | 7.1 s | 0 |
| sequential | 8/20 | 698/730 (95.6%) | 7549 mm | 613 | 4.8 s | 0 |

(20 random 60×45 mm 2-layer boards with up to 22 parts. From `viaduct bench -n 20 -parts 22`.)

## How it is verified
`./demo.sh` runs every command, then `go vet` and `go test ./...` (43 test functions), then a
headless-Chromium test of the studio. The tests use oracles wherever possible:

* **Geometry:** exact distances against known values and against dense sampling.
* **Obstacle maps vs exact geometry:** every grid cell, edge and via site the router
  considers legal is re-checked against the real pad shapes.
* **DRC vs brute force:** on 200 random boards, the spatial-hash checker must match an O(n²)
  loop exactly. Every rule has a planted-fault test, and clearance is tested at exactly the
  limit and 1 µm inside it.
* **Router legality fuzz:** random boards × {1, 2, 4} layers × {default, explicit} grid.
  There must be zero DRC errors, and the opens must equal exactly the nets the router *says*
  it failed.
* **Gerber/LVS:** round trips on every example match. Tampered files (deleted copper, a
  bridging bar, deleted drill hits) are caught as opens or shorts.
* **Placement:** HPWL improves, the result is re-checked for legality independently,
  fixed parts stay put, a given seed is deterministic, and impossible boards are reported.
* **Routing determinism:** two runs give byte-identical output.
* **CLI and HTTP:** every command's output and exit code, including errors. HTTP status codes
  400/405/413/422/503 and the Gerber zip contents.

The adversarial review ([REVIEW.md](REVIEW.md)) found and fixed 19 issues. The sharpest:

* Hard-blocked legalisation could start from a conflicting pad terminal and loop.
* The fuzzer silently skipped its own fine-grid cases.
* The DRC's spatial hash could miss violations across cell boundaries.
* The studio crashed on every *successful* route (a JSON `null`).

## Why I chose this today
The ledger has compilers, solvers, renderers, simulators, codecs and two hardware builds.
Nothing turns a netlist into *physical geometry*. Gatecraft did logic synthesis and stopped
where place-and-route begins. PCB routing is a satisfying problem for a few reasons:

* It is visual.
* It is genuinely hard: sequential routing fails on boards that are clearly routable.
* It has one famously elegant practical answer, PathFinder.
* Its correctness can be checked absolutely. A board is legal and connected, or it is not.

That last point shaped the design: a grid router checked by a geometry-only DRC, plus an LVS
that trusts nothing but the Gerbers, so the tool can't grade its own homework.

## Where a human could take this next
* **45° routing and post-route optimisation**: diagonal moves (which need corner keepouts),
  then rip-and-reroute passes that minimise vias and smooth staircases. Today's output is
  Manhattan only.
* **Copper pours and plane layers.** Assign GND/VCC to inner planes with thermal reliefs, and
  route only signals. This is the single biggest win for real boards.
* **Gridless or shape-based routing.** The grid limits fine-pitch parts. Refinement rescues
  0.5 mm QFPs at a 4× node cost; a tile-based or shape-based router would not need it.
* **Differential pairs, length matching and net classes** (per-net widths and clearances).
* **Blind/buried vias, bottom-side SMD parts** and keep-out regions in the language.
* **KiCad import/export** (`.kicad_pcb` S-expressions), so it can route real designs.
* **Smarter negotiation**: net ordering by criticality, A\* with bounding-box windows, and
  parallel re-routing of non-overlapping nets.

## Layout
```
board/   model, .vd parser/writer, footprint generators
geom/    exact stadium/rectangle geometry
route/   grid + obstacle maps, A*, PathFinder, legalisation, refinement
drc/     independent geometric DRC
gerber/  RS-274X + Excellon writer/reader, LVS extraction
place/   simulated-annealing placer (HPWL + overlap + RUDY)
render/  SVG
bench/   random-board generator + router comparison
server/  web studio (index.html embedded)
cmd/viaduct/  CLI      examples/  boards      tests/ui.js  browser test      demo.sh
```
