# Locus — a parametric 2D geometric-constraint sketcher

## Concept
Every mechanical CAD package (SolidWorks, Fusion, FreeCAD, SolveSpace, Onshape)
starts a part the same way: you draw a rough 2D *sketch*, then pin it down with
**geometric constraints** (coincident, parallel, tangent, horizontal…) and
**dimensions** (this length is 40, that angle is 30°). A solver then moves the
geometry so every constraint holds *and* tells you how many degrees of freedom
are left, which bits are still floppy, and which constraints fight each other.

Locus is that engine, built from scratch, plus a browser sketcher on top of it
and a linkage "locus tracer" that animates a driving dimension and records the
curve a point draws — which is how four-bar linkages, Jansen legs and
straight-line mechanisms are designed.

## Why it's interesting
- The repo has ~170 builds and none is a geometric-constraint solver / parametric
  CAD kernel. It's a different kind of numerical problem from anything there:
  a *non-square*, usually under-determined nonlinear system, where "which
  solution" matters as much as "a solution" (the sketch must move minimally
  when you drag it, not teleport).
- Diagnostics are linear algebra done honestly: DOF = n − rank(J), redundancy =
  left null space of J, "which entity is still free" = null space of J.
- Structural (graph-theoretic) analysis — the Dulmage–Mendelsohn decomposition
  of the equation/variable bipartite graph — finds over-constraint without any
  numerics, which is what real kernels (D-Cubed, SolveSpace) layer on top.

## Architecture (vanilla ES modules, zero dependencies, runs in Node and the browser)
```
src/
  linalg.js      dense matrices, Cholesky, rank-revealing RREF, null spaces
  sketch.js      entity model: point, line, circle, arc (parameter vector layout)
  constraints.js constraint catalogue: residuals + analytic Jacobian rows
  solver.js      weighted, damped Gauss–Newton / Levenberg–Marquardt
                 (minimum-norm steps → minimal motion), component splitting
  analysis.js    DOF, fully-constrained params, redundant/conflicting groups
  structure.js   bipartite matching + Dulmage–Mendelsohn decomposition
  expr.js        dimension expressions & named variables (parser, cycle check)
  locus.js       drive a dimension through a range, trace a point (continuation)
  io.js          JSON save/load, SVG export, DXF R12 export
web/             the interactive sketcher (index.html, app.js, style.css)
cli.js           solve / analyze / trace / export from the command line
serve.js         tiny static server for the web UI
tests/           node:test suites + Playwright e2e
```

## Features
### Required
1. **Entity + constraint library** — points, lines, circles, arcs; 20 constraint
   kinds (coincident, fixed, horizontal, vertical, parallel, perpendicular,
   distance, h/v-distance, length, equal length, radius, equal radius, angle,
   point-on-line, point-on-circle/arc, midpoint, symmetric, concentric, tangent
   line–circle/arc and circle–circle, point–line distance). Each has a
   well-scaled residual and an analytic Jacobian checked against finite
   differences.
2. **Numerical solver** — weighted minimum-norm damped Gauss–Newton
   (Levenberg–Marquardt in dual form), independent components solved
   separately, so under-constrained sketches move as little as possible and
   dragging feels physical.
3. **DOF & diagnostics** — exact remaining DOF, per-entity "fully
   constrained" status, redundant vs. conflicting constraint groups (via left
   null space of the Jacobian), clear failure reports.
4. **Interactive web sketcher** — draw points/lines/polylines/rectangles/
   circles/arcs with snapping, apply constraints from selection, drag with live
   re-solve, edit dimensions inline, colour-coded DOF status.

### Stretch
5. **Structural analysis** — Hopcroft–Karp matching + Dulmage–Mendelsohn
   decomposition: structurally over/well/under-determined parts.
6. **Parametric expressions** — named variables; dimensions like `w/2` or
   `sqrt(a^2+b^2)`; cycle and unknown-name detection.
7. **Locus tracer** — sweep a driving dimension, trace a point's path with
   continuation; detect dead points / branch loss (four-bar coupler curves).
8. **Persistence & export** — undo/redo, JSON save/load, SVG and DXF export,
   CLI (`solve`, `analyze`, `trace`, `export`).
