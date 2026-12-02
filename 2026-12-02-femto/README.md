# Femto (2026-12-02)
2D finite-element analysis lab in Go (stdlib only).

**Status: Phase 2 complete** — the four required features work end to end:
1. Delaunay mesh generator (polygons, holes, graded size fields, quality stats, validation)
2. Sparse CSR + Jacobi-PCG solver with residual reporting and singular-system detection
3. Steady heat / Poisson solver (Dirichlet, flux, convection, source) with energy balance
4. Plane stress/strain elasticity (CST) with reactions, strain energy, von Mises recovery

Try it: `go build -o femto . && ./femto solve scenes/cantilever.json`, `go test`.
See PLAN.md for the full roadmap (adaptive refinement, transient heat, HTML report, convergence study).
