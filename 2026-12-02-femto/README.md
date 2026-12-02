# Femto — a 2D finite-element analysis lab

Describe a planar part in JSON (outline, holes, material, supports, loads). Femto meshes it, assembles sparse
systems, solves them, estimates its own error, refines where it matters, and writes an interactive HTML report.
Go 1.24, standard library only (~3,200 lines + ~1,000 lines of tests).

## Run it
```bash
cd 2026-12-02-femto
go build -o femto .
./femto solve scenes/plate_hole.json -html report.html     # adaptive Kirsch plate → open report.html
./femto solve scenes/cantilever.json -o result.json        # full fields as JSON
./femto mesh scenes/bracket.json                           # mesh + quality only
./femto converge scenes/poisson_square.json -probe 0.5,0.5 -h 0.2,0.1,0.05,0.025
go test ./...        # 31 tests      ./verify.sh   # tests + 20 CLI checks → ALL GREEN
```

## Scene format (JSON, strict: unknown fields and wrong-length arrays are errors)
```json
{"name":"…","h":0.2,"physics":"heat|elastic|transient",
 "domain":{"rect":[x0,y0,x1,y1]  or  "outer":[[x,y],…], "holes":[{"circle":[cx,cy,r]},{"polygon":[[x,y],…]}]},
 "material":{"k":…,"rho_c":…} | {"E":…,"nu":…,"thickness":…,"plane":"stress|strain"},
 "source":q, "body":[gx,gy],
 "fixed":[{"region":R,"value":T} | {"region":R,"ux":0,"uy":0}],
 "loads":[{"region":R,"flux":q} | {"region":R,"convection":{"h":…,"T":…}} | {"region":R,"traction":[tx,ty]} | {"region":R,"pressure":p}],
 "transient":{"initial":T0,"dt":…,"steps":…,"snapshots":…,"lumped":true},
 "adapt":{"tol":0.01,"max_iter":6,"max_nodes":12000}}
```
A region is a box (`xmin/xmax/ymin/ymax`, all optional) and/or a disc `circle:[cx,cy,r]`. Fixed values apply to
nodes in the region; loads apply to boundary edges with both ends in it. Positive `pressure` is compressive.

## Features
Required
1. **Delaunay mesher** — Bowyer–Watson with cavity repair, boundary recovery by segment splitting, graded size fields, Poisson-disk interior sampling (quadtree candidates + k-d tree), Laplacian smoothing, hard validation (area = polygon area, Euler characteristic, manifoldness, hole/nesting/tangency checks).
2. **Sparse algebra** — COO→CSR, Jacobi-preconditioned CG with symmetric Dirichlet elimination, warm starts, singular/indefinite detection.
3. **Heat / Poisson** — P1 elements; Dirichlet, flux, Robin convection, volumetric source; exact energy balance.
4. **Plane stress/strain elasticity** — CST; supports, tractions, pressure, body force; reactions, strain energy, von Mises, nodal recovery; rigid-body-mode check.

Stretch (all shipped)
5. **ZZ error estimator + adaptive refinement** to a node budget.
6. **Transient heat** (implicit Euler, consistent or lumped mass).
7. **HTML/SVG report** — view tabs, mesh overlay, deformed shape, time slider, hover probe, adaptivity chart, light/dark.
8. **Convergence study** with observed order and Richardson extrapolation.

## Verification highlights
Constant-stress patch test (exact to 1e-9), linear-field patch test, Poisson convergence (~O(h²)) to the series
value 0.0736713, cantilever vs beam theory, heat balance to 1e-9 (incl. convection), transient decay rate vs
2π², steady limit, Kirsch Kt ≈ 3 on an adaptive mesh, scale invariance 1e-6…1e3, 120-domain mesher fuzz,
determinism. See REVIEW.md for the 24 defects found and fixed along the way.

## Why this, today
The ledger had no finite-element build, and FEM is the rare domain where every layer can be checked against
closed-form physics, so "it works" is measurable rather than a feeling.

## Where a human could take this next
Quadratic (T6) or bilinear-with-incompatible-modes elements to kill CST locking; superconvergent patch recovery;
constrained Delaunay + curved (arc) boundaries; nested holes; AMG/IC(0) preconditioning and a faster triangulator
for >30k nodes; thermo-mechanical coupling; modal analysis; a scene editor in the browser.
