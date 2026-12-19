# Locus — parametric 2D constraint sketcher

> Status: **Phase 3 (adversarial review) complete** — 20 findings (incl. an independent
> hostile review) fixed and regression-tested; see [REVIEW.md](REVIEW.md).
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
