# Locus — parametric 2D constraint sketcher

> Status: **Phase 5 (verification) complete** — `./demo.sh` exercises every feature;
> 48 tests (unit, review regressions, CLI/server, 11-scenario headless-browser e2e) green.
> See [PLAN.md](PLAN.md) for the design.

A from-scratch geometric-constraint solver (the kernel inside every CAD
sketcher) with degree-of-freedom diagnostics and an interactive browser
sketcher. Zero dependencies: plain ES modules that run in Node and the browser.

## Run it
```bash
node serve.js            # then open http://127.0.0.1:8080/web/
node --test tests/*.test.js
```

## What works so far
- **20+ constraint kinds** over points, lines, circles and arcs, with residuals
  written once over forward-mode dual numbers so every Jacobian is exact
  (verified against finite differences for every kind).
- **Weighted minimum-norm Levenberg–Marquardt solver** — under-constrained
  sketches move as little as possible; dragged geometry is "heavy" so the rest
  of the sketch yields to it; independent components solve separately.
- **DOF diagnostics** — remaining DOF = n − rank J, per-entity fully-constrained
  status (null space of J), redundant vs. conflicting constraint groups (left
  null space of J), culprit identification.
- **Web sketcher** — point / line+polyline / rectangle / circle / arc tools with
  point and curve snapping and automatic horizontal/vertical inference;
  16 constraint buttons with keyboard shortcuts that adapt to the selection;
  smart dimension tool with inline editing (numbers or expressions); live
  drag-solving; conflict rejection with an explanation; undo/redo; JSON
  save/open; SVG/DXF export; five example sketches.

## Hardening from the adversarial review
Angle dimensions have a single root (no silent 180° flips); parallel and
perpendicular no longer stall; radii can never go negative; a conflicting
sketch can always be repaired; opened files are validated (ids, extras,
types); restarts can't teleport geometry; large selections no longer freeze
the UI. Full list in [REVIEW.md](REVIEW.md).

## Stretch features (Phase 4)
- **Structural analysis** (`src/structure.js`): Hopcroft–Karp matching +
  Dulmage–Mendelsohn decomposition → structural rank/DOF, structurally
  over-determined constraints, rigid blocks in solve order. Shown in the status
  card and `locus analyze`.
- **Variables & expressions**: a Variables panel; any dimension can be
  `w/2`, `sqrt(a^2+b^2)` or `k12*1.5`; cycles, unknown names, built-in clashes,
  negative/zero results are reported clearly.
- **Locus tracer**: pick a driving dimension and a point, sweep, see the curve,
  animate the mechanism; dead ranges and branch jumps flagged.
- **CLI**: `node cli.js solve|analyze|trace|export|set|examples`.
- **Polish**: keyboard-shortcut overlay (`?`), responsive phone layout,
  conflicting sketches stay repairable, toasts explain every refusal.

## Verification (Phase 5)
- `./demo.sh` — 16 CLI checks covering every feature, then the whole suite.
- `npm test` / `node --test tests/*.test.js` — 48 tests: finite-difference
  Jacobian check of every constraint kind, solver/DOF/redundancy/conflict
  cases, structural decomposition, expressions, locus (frame-by-frame
  verification against linkage geometry), SVG/DXF format checks, 11 review
  regressions, CLI + server, and an 11-scenario Playwright walkthrough of the
  real UI. The e2e pass caught one more UX bug: double-clicking a constraint
  in the list never opened the editor, because the first click re-rendered the
  list. It is fixed.
