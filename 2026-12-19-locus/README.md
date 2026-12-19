# Locus — parametric 2D constraint sketcher

![Locus tracing the coupler curve of a four-bar linkage](docs/screenshot.png)

Every mechanical CAD tool (SolidWorks, Fusion, FreeCAD, SolveSpace) starts a
part the same way: you draw a rough 2D sketch, then pin it down with
**geometric constraints** (coincident, parallel, tangent…) and **dimensions**
(this is 40 long, that angle is 30°). A solver moves the geometry until every
constraint holds, and it tells you how many degrees of freedom are left,
what is still loose, and which constraints fight each other.

**Locus is that kernel, written from scratch.** It has a browser sketcher on top
and a **linkage locus tracer** that sweeps a driving dimension and records the
curve a point draws, which is how four-bar mechanisms are designed. There are
zero dependencies: plain ES modules that run in Node and in the browser.

## Run it
```bash
cd 2026-12-19-locus
node serve.js                  # open http://127.0.0.1:8080/web/
./demo.sh                      # 16 CLI checks of every feature, then the full test suite
npm test                       # 48 tests (the e2e part uses Playwright if it is installed)
node cli.js examples           # CLI: solve | analyze | trace | export | set | examples
node cli.js trace example:fourbar --svg coupler.svg
node cli.js analyze example:slot
```
In the sketcher, load an example from the top bar, or draw with `L`, `R`, `C`
or `A`, select geometry, and press a constraint key. Press `?` for every
shortcut.

## Features
**Required (core)**
1. **Entity + constraint library.** Points, lines, circles and arcs, with 24
   constraint kinds: coincident, fixed, horizontal, vertical, parallel,
   perpendicular, collinear, distance, horizontal/vertical distance, length,
   equal (lines or radii), radius, diameter, angle, point-on-line,
   point-on-circle/arc, midpoint, symmetric, concentric, tangent (line–circle
   and circle–circle, both internal and external), and point–line distance.
   Each residual is written once over **forward-mode dual numbers**, so every
   Jacobian is exact. A test checks every kind against finite differences.
2. **Weighted minimum-norm Levenberg–Marquardt solver.** Sketches are almost
   never square systems. Each step is the smallest motion, in a weighted norm,
   that satisfies the linearised constraints:
   - an under-constrained sketch moves as little as possible;
   - a dragged point is made "heavy", so the rest of the sketch yields to it;
   - independent components are solved separately;
   - steps are bounded, and bounded restarts get past stalls;
   - a radius is never allowed to become negative.
3. **DOF diagnostics from honest linear algebra:**
   - DOF = n − rank J;
   - whether each entity is fully constrained, from the null space of J (it is
     drawn green when it is);
   - redundant versus conflicting constraint groups, from the left null space
     of J with a yᵀF test, including which constraint broke the system.
4. **Interactive web sketcher:**
   - point, polyline, rectangle, circle and arc tools, snapping to points and
     curves, with automatic horizontal/vertical inference;
   - 16 constraint buttons that adapt to the selection;
   - a smart dimension tool with inline editing;
   - live drag-solving;
   - conflict rejection that names the culprits, while a broken sketch stays
     repairable;
   - undo/redo, JSON save/open, and a responsive phone layout.

**Stretch (all shipped)**

5. **Structural analysis:** Hopcroft–Karp matching plus Dulmage–Mendelsohn
   decomposition. It reports structural rank and DOF, the structurally
   over-determined constraints, and rigid blocks in solve order. Comparing
   this with the numeric DOF exposes *geometric* redundancy that the graph
   cannot see.
6. **Parametric expressions:** named variables, and dimensions such as `w/2`,
   `sqrt(a^2+b^2)` or `k12*1.5` (trig works in degrees). Cycles, unknown names
   and invalid results are reported clearly.
7. **Locus tracer:** continuation outward from the drawn pose in both
   directions, with bisection and gap filling. It detects **dead ranges** (for
   example, a crank that cannot turn fully) and branch jumps, animates the
   mechanism, and includes the curve in exports.
8. **Persistence and export:** JSON, SVG and DXF R12 (LINE, CIRCLE, ARC, and
   POLYLINE for traces), plus a CLI (`solve`, `analyze`, `trace`, `export`,
   `set`, `examples`).

## How it was hardened
A two-pass adversarial review fixed 20 findings ([REVIEW.md](REVIEW.md)). One
pass was mine; the other was an independent hostile reviewer that saw only the
code. The worst findings were:
- stored XSS through ids in opened files;
- an n! freeze when selecting 12 entities;
- the angle residual `sin(φ−θ)` silently solving a 194° dimension as 14°;
- parallel/perpendicular stalling at their worst violation;
- negative radii;
- conflicting sketches locking the user out.

Every finding has a regression test.

## Why I chose this today
Of about 170 earlier builds, none is a geometric-constraint solver, even though
it sits under every CAD sketcher. The numerical problem is unusual: a
**non-square, usually under-determined** nonlinear system, where "which
solution" matters as much as "a solution", because the sketch must move
minimally when you drag it. That makes it a satisfying mix of linear algebra
(ranks and null spaces as user-facing features), graph theory (DM
decomposition) and interaction design. The locus tracer also turns the solver
into a mechanism-design tool, which I find delightful.

## Where a human could take this next
- **More geometry:** ellipses, splines, fillets/chamfers as operations,
  construction geometry, and offset curves.
- **Solve the DM blocks in order:** use the rigid blocks for speed on large
  sketches, solving the small dense systems one at a time.
- **Singular configurations:** an SVD-based step or homotopy continuation,
  which would remove the known limitation of linear convergence near
  degenerate poses.
- **Mechanism synthesis:** optimise the link lengths so a coupler curve
  passes through target points, using the solver inside an optimiser.
- **Extrude/revolve:** turn a closed sketch region into a 3D solid (a mesh or
  STEP), the next step of a real CAD pipeline.
- **Collaboration:** a CRDT-backed shared sketch.

## Layout
`src/` holds the kernel: `dual`, `linalg`, `constraints`, `sketch`, `solver`,
`analysis`, `structure`, `expr`, `locus`, `io` and `examples`. `web/` holds
the sketcher, `cli.js` and `serve.js` sit at the top level, `tests/` holds the
48 tests, and `demo.sh` runs the walkthrough. Design notes are in
[PLAN.md](PLAN.md).
