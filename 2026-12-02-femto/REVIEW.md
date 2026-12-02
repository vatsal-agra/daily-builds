# Adversarial review (Phase 3)

Method: fed the CLI hostile scene files (see the probe list in `review_test.go`), fuzzed the mesher with 120 random
star-shaped polygons ± holes, read the code looking for lazy shortcuts, and compared every printed number against
physics (energy balance, equilibrium, scale invariance). Every issue below was fixed and has a regression test in
`review_test.go` (or `core_test.go`) that fails on the old behaviour.

| ID | Severity | Finding | Fix |
|----|----------|---------|-----|
| R-01 | critical | Bowyer–Watson used a strict `<` circumcircle test; with exactly collinear/cocircular points (any regular boundary sampling) the cavity was not star-shaped, silently dropping area — a 10×1 strip lost 0.06 % of its area. | Closed-disc test with relative epsilon; mesh area is now asserted equal to the polygon area on every build, plus Euler-characteristic and manifold checks. |
| R-17 | critical | `SolveCG` ignored a warm start's free values in the initial residual → transient solve diverged to 1e91. | Residual now computed from the full initial guess (found by the transient test; regression `TestCGWarmStartResidual`). |
| R-15 | high | Heat balance printed `heat in = 6000` with `out = -13200` for a convective plate: "in" included the constant `h·T∞` load terms and the fixed-node sign convention was inverted. | `SourceIn` = generation + prescribed flux only; `ConvOut` = ∫h(T−T∞) exactly; `FixedHeat` = heat leaving. Balance residual now 1e-9. |
| R-02 | high | Go decodes JSON arrays into fixed-size arrays leniently: `"circle":[1,1,0.3,9]` and `"rect":[0,0,1]` were silently truncated/zero-padded. | All coordinate arrays are slices with explicit length checks. |
| R-10 | high | `"region":{}` or `"circle":[]` selected the whole body, pinning every node. | Empty regions are rejected. |
| R-03 | high | A hole inside a hole produced a cryptic "mesh area differs" error. | Explicit "nested holes are not supported" validation. |
| R-04 | high | A hole tangent to the outer boundary gave "could not recover boundary conformity". | Minimum ring-to-ring gap check (≥ 0.2·h) with location and advice. |
| R-05 | medium | A duplicate consecutive vertex was reported as "size field too fine". | Repeated-point validation naming ring and index; tiny segments vs h are also rejected. |
| R-06 | medium | `h` larger than the domain silently produced a 2-triangle "mesh". | Refused with advice. |
| R-07 | medium | Absolute tolerances (`1e-14` areas) broke mm-scale models. | Tolerances relative to extent / local area; `TestScaleInvariance` runs 1e-6 … 1e3. |
| R-09 | medium | Mesh depended on Go map iteration order → non-reproducible results. | Cavity edges sorted; `TestMeshDeterministic`. |
| R-11/12/13 | medium | Thermal properties accepted on elastic scenes (and vice versa), unvalidated transient parameters, NaN/Inf tolerated. | Cross-physics checks, finite checks, transient bounds. |
| R-14 | low | Load-free or uniform-field scenes returned a clean "solution" of zeros. | Warnings printed and carried in the result. |
| R-16 | low | Consistent-mass implicit Euler overshoots the initial temperature (600.04 > 600) on the quench scene. | `transient.lumped` option (row-sum mass, satisfies discrete maximum principle); test. |
| R-18 | low | Summary printed a meaningless "imbalance" for transient runs. | Transient shows time span and mean temperature start → end. |
| R-19 | medium | Short polygon edges (e.g. a 40-segment arc) next to a coarse interior produced 3° slivers. | Size field graded from boundary segment lengths (gradation 0.5): min angle 3.3° → 12.8°+. |
| R-08 | low | Pressure sign convention untested. | `TestPressureSign` (positive = compressive). |

## Known limitations (documented, not bugs)
* CST elements lock in bending and under-resolve stress peaks; mitigated by adaptive refinement, not removed.
* Delaunay triangulator is O(n·T): hard cap of 30 000 nodes.
* No nested holes; no curved-edge geometry (circles are inscribed polygons).
* Jacobi-PCG iteration count grows ~√n; fine at this size.

## Phase 4 addendum (found while building the stretch features)
| ID | Severity | Finding | Fix |
|----|----------|---------|-----|
| R-20 | critical | A second Bowyer–Watson failure mode: near-cocircular points made the insertion cavity non-star-shaped and an adaptive mesh lost 2e-4 of the area (caught by the area assertion, not silently). | Cavity repair: any boundary edge with `p` not strictly on its left absorbs the neighbouring triangle until the cavity is star-shaped. |
| R-21 | high | The mesher produced only ~64 % of the requested element density (Poisson-disk radius 0.9h), so adaptive size fields under-delivered and refinement stalled. | Disk radius calibrated to 0.75h (uniform h now gives within 10 % of the ideal count). |
| R-22 | high | Candidate lattice built at the finest local size over the whole domain → "size field too fine" on the Kirsch plate, and a uniform spatial hash was O(cells) per query. | Quadtree candidate generator + insertion-only k-d tree. |
| R-23 | low | Kirsch test read σx at one symmetry-plane node (268 vs ≈300 at its neighbours: recovery noise at a node shared by few elements). | Test averages the crown nodes; limitation noted. |
| R-24 | low | Bracket refinement is slow (12.5 % → 7.8 %): its re-entrant corner is a genuine stress singularity. | Not a bug; adaptive test asserts a ≥25 % reduction and growth only. |
