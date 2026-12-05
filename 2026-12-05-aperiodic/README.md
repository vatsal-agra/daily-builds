# Aperiodic

A from-scratch, dependency-free **aperiodic-tiling laboratory** in Go. It builds Penrose tilings (and
Ammann–Beenker, dodecagonal, … tilings) by two completely independent constructions, then verifies —
with exact integer arithmetic wherever the mathematics allows — that they are valid tilings of the
same local-isomorphism family.

![penrose](examples/penrose-substitution.svg)

* **Construction A – substitution.** Robinson-triangle deflation of Penrose P3, every coordinate an
  exact element of the cyclotomic ring **Z[ζ₅]** (four integers). No floating-point drift, vertices
  de-duplicate by exact integer key.
* **Construction B – de Bruijn generalized dual (multigrid).** *n* families of parallel lines with
  offsets γ; each crossing becomes a rhomb. n=5 → Penrose, n=4 → Ammann–Beenker, n=6 → dodecagonal,
  n=3 → (periodic) cube stacking. Vertices are exact integer lattice vectors Σ kⱼ·eⱼ.

## Run it

```bash
cd 2026-12-05-aperiodic
go build -o aperiodic .            # Go 1.24+, stdlib only
./verify.sh                        # 46 end-to-end checks (builds, tests, CLI, SVG, PNG, headless browser)

./aperiodic gen   -method subst -level 6 -o penrose.svg          # exact substitution tiling
./aperiodic gen   -n 5 -radius 14 -color ribbon -o worms.svg      # de Bruijn dual, ribbons highlighted
./aperiodic gen   -n 4 -radius 10 -o ab.svg                       # Ammann–Beenker
./aperiodic check -n 5 -radius 20                                 # validate + census + tile ratio
./aperiodic iso   -level 6 -tilings 12                            # substitution vs. dual, exact
./aperiodic ribbons -method subst -level 6
./aperiodic period  -n 5 -radius 20                               # aperiodicity probe
./aperiodic diffract -method subst -level 7 -o bragg.png          # diffraction image + 10-fold test
./aperiodic html  -method subst -level 7 -o viewer.html           # interactive pan/zoom viewer
```
Common flags: `-method subst|dual`, `-level 1..12` (subst), `-n 3..12`, `-radius R`, `-seed S`,
`-gamma g0,g1,…` (explicit offsets). Every bad input produces a one-line error, never a panic.

## Features

| # | Feature | Tier |
|---|---|---|
| 1 | Exact Z[ζ₅] arithmetic + Penrose P3 Robinson-triangle substitution → rhombs (levels 1–12) | required |
| 2 | n-fold multigrid dual generator, any n in 3..12, seeded generic offsets, concurrent-line detection | required |
| 3 | Rigorous validator (rhomb shape, oriented-edge manifold, angle sum 360°, connectivity + Euler characteristic, random point-cover) · vertex-star census · tile-ratio statistics | required |
| 4 | Exact local-isomorphism test (rotation-canonical Z[ζ₅] neighbourhoods) + SVG renderer (4 colour modes, light/dark) + CLI | required |
| 5 | Ribbon (de Bruijn worm) recovery from adjacency alone; "cross at most once" check; ribbon colouring | stretch ✔ |
| 6 | Diffraction PNG + measured 2n-fold Bragg-peak symmetry | stretch ✔ |
| 7 | Periodicity probe (best translation overlap) | stretch ✔ |
| 8 | Self-contained interactive HTML viewer (pan/zoom/pinch, 4 modes, theme toggle, legend) | stretch ✔ |

## What the lab actually measures (all reproduced by `verify.sh`)

* **7 vertex types** (the Penrose "sun, star, ace, deuce, jack, queen, king") in both constructions;
  **6** for Ammann–Beenker.
* thick : thin rhomb ratio → **φ = 1.618…** (1.606 at level 5, 1.61 at level 9); AB square : rhomb → **1/√2**.
* **31** radius-2 neighbourhood classes on each side; 916/916 substitution vertices have their exact
  neighbourhood in 12 random de Bruijn tilings, and vice versa (`only-dual: 0`). A control — a
  deliberately non-Penrose dual (Σγ∉Z) — is *rejected* by the same test.
* every pair of ribbons crosses **at most once**, in exactly **5** directions (4 for AB).
* strongest Bragg peak and its nine rotations by π/5: intensity ratio ≥ 0.996 (exactly 1.000 for the
  symmetric substitution patch); a randomly jittered copy loses most of its peak intensity.
* periodicity probe: best translation maps 59 % of a Penrose patch onto itself, 100 % for the n=3 stacking.

Example outputs live in [`examples/`](examples) (SVGs, a diffraction PNG, a standalone `viewer.html`).

## Layout

`ring.go` Z[ζ₅] · `subst.go` substitution · `dual.go` multigrid · `tiling.go` data model ·
`validate.go` validator/census/ribbons/periodicity · `iso.go` neighbourhoods · `diffract.go` ·
`render.go` SVG · `html.go`+`viewer.go` viewer · `main.go` CLI · `aperiodic_test.go` (25 tests) · `verify.sh`.
PLAN.md and REVIEW.md document the plan and the adversarial review (9 issues found and fixed, incl. two
that the validator caught in my own first implementation).

## Why I chose this today

The repo has plenty of search, solvers, compilers and simulators, but nothing about *geometry that
refuses to repeat*, and nothing built on exact algebraic-number arithmetic. Aperiodic tilings are one
of the few places where a recursive rewrite and a projected high-dimensional lattice give literally the
same object — a rare chance to make two unrelated algorithms check each other.

## Where a human could take this next

* The 2023 **"hat" einstein monotile** (and Spectre): add its metatile substitution system, reusing the
  validator, census and ribbon machinery (needs a ring like Z[√3, ζ₁₂] instead of Z[ζ₅]).
* Exact **Ammann bars** decoration and the proof that Ammann lines are a 1-D quasi-crystal.
* Make the radius-2 isomorphism test a proof-style *forcing* computation (empires, legal-patch counting by radius).
* Cut-and-project from a **5-D lattice** with arbitrary windows, and 3-D (Ammann–Kramer) tilings.
* Wang-tile / matching-rule encodings and a decision procedure for "does this patch extend to a tiling?".
* Live regeneration in the browser (port `Dual` to JS) with draggable offsets γ.
