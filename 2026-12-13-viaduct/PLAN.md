# Viaduct — plan

## Concept
A from-scratch **printed-circuit-board autorouter** and the toolchain around it: describe a
board (outline, design rules, parts from a built-in footprint library, nets) in a small text
language, and Viaduct places it, routes every net on 1–N copper layers with vias, proves the
result legal with an *independent* geometric design-rule checker, and writes manufacturable
Gerber RS-274X + Excellon drill files, which it can read back and re-verify.

This is the repo's first **EDA physical-design** build (place & route). Gatecraft did logic
synthesis; nothing so far has turned a netlist into geometry.

## Why it is interesting
* Routing is a hard combinatorial problem with a famous, elegant practical answer:
  **PathFinder negotiated congestion** (McMurchie & Ebeling, 1995), still the heart of FPGA
  routers. Nets are allowed to overlap at first. Shared resources get more expensive every
  iteration ("present" + "history" cost), until the nets negotiate their way into a legal
  solution.
* The grid router and the checker deliberately share **no geometry code paths**: the router
  thinks in cells and edges, and the DRC thinks in exact stadiums and rectangles in millimetres.
  A router bug can't hide behind a checker that makes the same mistake.
* It is fully verifiable. A board is either legal and connected or it is not. The Gerber
  round trip extracts a netlist from the manufacturing files alone (LVS-style) and compares it
  with the input.

## Architecture (Go 1.24, standard library only)
```
board text ──► parser + footprint generators ──► Board model (mm, nets, pads, rules)
                                                     │
                                  (optional) SA placement (HPWL + overlap + RUDY)
                                                     │
                                  grid builder: fixed-obstacle cell/edge owner maps
                                                     │
                     PathFinder loop ──► A* multi-source/multi-target maze router (cell×dir state)
                                                     │  present/history congestion costs
                                  legalisation (hard-block rip-up) ──► geometry (segments, vias)
                                                     │
              ┌──────────────────────┬───────────────┴──────────┬──────────────────────┐
         geometric DRC          SVG renderer            Gerber + Excellon         web studio
 (clearance, shorts, opens,                               writer ─► reader ─► LVS
  edge, width, annular ring)                              (island extraction)
```
Packages: `board` (model, parser, footprints), `geom` (exact primitives and distances),
`route` (grid, A*, PathFinder), `drc`, `gerber`, `place`, `render`, `bench`, `server`; CLI in
`cmd/viaduct`.

## Features
### Required
1. **Board language + footprint library.** Outline, layer count, rules (track, clearance,
   via, drill, edge clearance, grid), parts placed at x,y with 0/90/180/270 rotation, nets as
   `REF.PIN` lists. Generated footprints: DIPn, SOICn, QFPn (pitch option), SOT23, R/C
   0603/0805/1206, HDR1xN/2xN, TO220. Custom `footprint` blocks too. Every error has a line
   number, and semantic checks catch unknown pins, a pin in two nets, overlapping parts and
   parts off the board.
2. **Multi-layer A\* maze router.** A grid derived from the rules (pitch = track + clearance).
   Fixed-obstacle owner maps for cells *and* edges (pad keepouts computed with exact
   distances). Preferred-direction layers, via and bend costs, multi-pin nets grown as a
   Steiner-like tree (multi-source → nearest remaining pin), and via keepout halos.
3. **PathFinder negotiated-congestion rip-up and reroute.** Present-sharing and history
   costs, a growing pressure factor, and incremental rerouting of congested nets. Then a final
   legalisation pass that re-routes each conflicting net against hard blocks, so the output is
   **never** an illegal board, only a possibly incomplete one, with the unrouted nets reported.
4. **Independent geometric DRC + SVG render.** Exact stadium/rectangle distances with a
   spatial hash. Checks copper clearance, shorts, opens (union-find connectivity across layers
   via vias and through-hole pads), board-edge clearance, track width and annular ring, and
   warns about dangling stubs. SVG output per layer or combined, with violations marked.

### Stretch
5. **Gerber RS-274X + Excellon export, a reader for both, and an LVS round trip.** Read the
   files back, extract copper islands, and check that every net is exactly one island and no
   island joins two nets. Also checks clearance between islands.
6. **Simulated-annealing placement.** Minimises HPWL plus courtyard overlap plus a RUDY
   congestion estimate, then legalises. Reports before/after wirelength and routability.
7. **Web studio.** Editor with examples, route button, canvas viewer (pan/zoom, layer toggles,
   net highlight), PathFinder convergence chart, and a clickable DRC list. Light/dark themes.
8. **Benchmark harness.** A seeded random-board generator that compares a classic sequential
   router (fixed order, hard blocking) against PathFinder on completion rate, wirelength, vias
   and time.

## Done means
Every feature works end to end, the review findings are fixed, and a test suite plus `demo.sh`
exercise everything and pass.
