# Aperiodic — PLAN

## Concept
A from-scratch laboratory for **aperiodic tilings**: it builds Penrose (and Ammann–Beenker, and any
n-fold "multigrid") tilings by two completely independent constructions, then *proves to itself* that
they are valid tilings of the same family, using exact integer arithmetic wherever the maths allows.

* **Construction A — substitution.** Robinson-triangle deflation of the Penrose P3 rhomb tiling, with
  every coordinate held *exactly* as an element of the cyclotomic ring Z[ζ5] (4 integers), so there is
  no floating-point drift and vertices de-duplicate by exact integer key.
* **Construction B — de Bruijn generalized dual (multigrid).** n families of parallel lines with
  offsets γ; every intersection becomes a rhomb. n=5 → Penrose, n=4 → Ammann–Beenker, n=6 → dodecagonal…
  Vertices are exact integer lattice vectors Σ kⱼ·eⱼ.

## Why it is interesting
Aperiodic order is the sweet spot between crystals and noise: perfectly ordered, 10-fold symmetric,
never repeating. The two constructions look nothing alike (a recursive geometric rewrite vs. a
slicing of a 5-D lattice), yet they generate the same local-isomorphism class. Checking that
numerically — exact neighbourhood sets, vertex-star census (the famous 7 Penrose vertices), the
golden ratio emerging from tile counts, 10-fold Bragg peaks in the diffraction pattern, and the
absence of translational symmetry — is a satisfying end-to-end exercise in exact computation.

## Architecture (Go 1.24, stdlib only)
| file | role |
|---|---|
| `ring.go` | exact arithmetic in Z[ζ5] (add/mul/φ/ζ10 rotation, float projection) |
| `tiling.go` | `Tiling` type (exact vertex keys, rhomb tiles), builder with exact dedupe |
| `subst.go` | Robinson-triangle deflation → rhomb pairing |
| `dual.go` | multigrid / generalized dual generator for any n |
| `validate.go` | rigorous tiling validator, vertex-star census, tile statistics, ribbon recovery, periodicity probe |
| `iso.go` | exact translation/rotation-canonical neighbourhoods; local-isomorphism comparison |
| `diffract.go` | structure factor, PNG diffraction image, rotational-symmetry measure |
| `render.go` | SVG renderer (4 colour modes, light/dark) and interactive HTML viewer |
| `main.go` | CLI |

## Features
| # | feature | tier |
|---|---|---|
| 1 | Exact Z[ζ5] arithmetic + Penrose P3 Robinson-triangle substitution to rhombs | **required** |
| 2 | n-fold multigrid generalized-dual generator (Penrose n=5, Ammann–Beenker n=4, any n 3..12), exact vertex lattice keys, seeded generic offsets with degeneracy detection | **required** |
| 3 | Rigorous validator (oriented-edge manifold, angle sums = 2π, rhomb shape, random point-cover) + vertex-star census + tile-ratio stats (φ, √2) | **required** |
| 4 | Local-isomorphism check: substitution vs. dual neighbourhoods compared exactly (rotation-canonical) + SVG renderer & CLI | **required** |
| 5 | Ribbon (de Bruijn worm) recovery from adjacency alone, straightness/at-most-once-crossing check, ribbon colouring | stretch |
| 6 | Diffraction: structure factor PNG + measured 5-fold/10-fold symmetry of Bragg peaks | stretch |
| 7 | Periodicity probe (best translation overlap) showing aperiodic vs periodic (n=3) | stretch |
| 8 | Self-contained interactive HTML viewer (pan/zoom, colour modes, light/dark) | stretch |
