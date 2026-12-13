# Viaduct — PCB autorouter (in progress)

**Status: Phase 3 (adversarial review) complete.** See [PLAN.md](PLAN.md) for the design and [REVIEW.md](REVIEW.md) for the 15 findings, all fixed: a hard-mode legalisation hole, a fuzzer that silently skipped its fine-grid cases, a DRC hash that could miss violations, and automatic grid refinement.

Working now (Go 1.24, standard library only):

* `board/`: the `.vd` board language. It has a parser that reports every error with its line
  number, generated footprints (DIP, SOIC, QFP, headers, chip passives, SOT23, TO220), custom
  footprints, and a writer for routed boards.
* `route/`: a multi-layer grid A\* maze router with exact pad keepouts for cells *and* edges,
  via halos, and a grid-origin search. It routes multi-pin nets as trees and uses PathFinder
  negotiated congestion, with a hard-blocking legalisation pass afterwards.
* `drc/`: an independent geometric DRC (exact stadium/rectangle distances). It checks shorts,
  clearance, opens, edge clearance, width, annular ring, hole spacing and dangling ends.
* `render/`: SVG output with violation markers.

```
go build -o viaduct ./cmd/viaduct
./viaduct route examples/mcu.vd -o out      # 38/38 nets, DRC clean (sequential router: 35/38)
./viaduct drc out/mcu.routed.vd
```
