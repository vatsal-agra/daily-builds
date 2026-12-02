# Femto (2026-12-02)
2D finite-element analysis lab in Go (stdlib only).

**Status: Phase 3 complete** — adversarial review done (REVIEW.md, 19 findings fixed with regression tests).

Implemented: Delaunay mesher (holes, graded sizes, validation), sparse CSR + Jacobi-PCG, steady heat/Poisson
(Dirichlet, flux, convection, source), plane stress/strain elasticity with von Mises recovery, transient heat
(implicit Euler, optional lumped mass).

Try it: `go build -o femto . && ./femto solve scenes/cantilever.json`, `go test`.
Roadmap in PLAN.md: adaptive refinement, HTML report, convergence study (phase 4).
