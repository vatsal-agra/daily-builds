# Femto — Plan

## Concept
A from-scratch **2D finite-element analysis laboratory** in Go (stdlib only). Describe a planar part in JSON
(outline, holes, material, supports, loads); Femto meshes it with a Delaunay-based triangulator, assembles
sparse stiffness systems, solves them with preconditioned conjugate gradients, and reports temperature or
stress fields as a self-contained HTML/SVG report. The repo has no finite-element build yet.

## Why it's interesting
FEM is the workhorse behind structural and thermal engineering, and every layer can be verified against
closed-form physics: patch tests, manufactured Poisson solutions with measured O(h²) convergence, and the Kirsch
stress-concentration factor (≈3) for a plate with a hole. Nothing is mocked; the numbers must match theory.

## Architecture
```
scene.json ─► geometry (polygon/holes, point-in-domain)
          ─► mesh   (boundary sampling + hex lattice → Bowyer–Watson Delaunay → centroid filter → quality stats)
          ─► assembly (P1 triangles: Laplace/mass matrices, CST plane-stress/strain) → COO → CSR
          ─► solve  (Dirichlet by elimination, Jacobi-PCG; implicit Euler for transient)
          ─► post   (gradients, von Mises, nodal recovery, ZZ error estimator)
          ─► adapt  (insert points at high-error elements, re-mesh, repeat)
          ─► report (HTML + inline SVG, colormaps, deformed shape, convergence table)
```
Single Go module, package `main` + tests; CLI subcommands: `solve`, `mesh`, `converge`, `adapt`, `demo`.

## Features
| # | Feature | Tier |
|---|---------|------|
| 1 | Geometry + Delaunay mesh generator (outer polygon, polygon/circle holes, target size h, quality stats, validity checks) | **required** |
| 2 | Sparse CSR matrices + Jacobi-preconditioned CG solver with residual reporting and failure detection | **required** |
| 3 | Steady heat/Poisson solver (Dirichlet, Neumann flux, volumetric source, conductivity) | **required** |
| 4 | Plane-stress/strain linear elasticity (CST) with fixed supports, tractions, body force, displacement & von Mises recovery | **required** |
| 5 | Zienkiewicz–Zhu error estimator + adaptive refinement loop | stretch |
| 6 | Transient heat (implicit Euler, initial condition, time series) | stretch |
| 7 | Self-contained HTML/SVG report (colormaps, deformed shape, mesh, stats) | stretch |
| 8 | Convergence-study command (measured order vs analytic solution) | stretch |

## Verification strategy
Constant-strain patch test (exact), Poisson manufactured solution convergence rate, Kirsch hole factor,
cantilever tip deflection vs beam theory, energy/equilibrium balance (reactions = loads), transient steady-state limit.
