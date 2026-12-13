# Viaduct — PCB autorouter (in progress)

**Status: Phase 5 (verification) complete.** `./demo.sh` builds, exercises every feature, runs `go test ./...` (unit tests, oracles, fuzz, CLI, HTTP) and a headless-browser UI test. All green. See [PLAN.md](PLAN.md) and [REVIEW.md](REVIEW.md).

All 4 required and all 4 stretch features work:

* **Board language and footprint library** (`board/`).
* **Grid A\* router + PathFinder negotiation + legalisation + automatic grid refinement**
  (`route/`).
* **Independent geometric DRC** (`drc/`) and SVG output (`render/`).
* **Gerber RS-274X + Excellon writer and reader with LVS** (`gerber/`).
  `viaduct gerber` / `viaduct lvs` re-extract the netlist from the files alone.
* **Simulated-annealing placement** (`place/`): HPWL + overlap + RUDY, then legalisation.
  On the blinky example it cuts routed wire from 155 to 84 mm.
* **Web studio** (`server/`, `viaduct serve`): editor, examples, canvas viewer with net
  highlight, convergence chart, clickable DRC list, `.vd`/SVG/Gerber-zip downloads, light/dark
  themes and a phone layout.
* **Benchmark** (`bench/`, `viaduct bench`): PathFinder fully routes 12/12 random 22-part
  boards; the sequential baseline manages 5/12. Both are always DRC-legal.

```
go build -o viaduct ./cmd/viaduct
./viaduct route examples/mcu.vd -o out
./viaduct serve            # http://127.0.0.1:8080
```
