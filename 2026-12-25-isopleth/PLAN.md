# Isopleth: plan

**Concept.** A compiler from formulas to paper. You type an equation; Isopleth works out whether it can be
drawn as a *nomogram* (a chart of graduated scales where laying a ruler across known values reads off
the unknown one), derives the scales, optimises the drawing for readability and prints it as SVG.

**Why it's interesting.** Nomograms ran engineering, artillery and medicine from the 1880s to the 1970s.
Deriving one was a craft: you had to spot by hand how to rewrite `F(u,v,w)=0` as a 3x3 determinant whose
rows each contain one variable (Massau's form). Existing software (e.g. PyNomo) makes *you* supply
that determinant. Finding it can be done mechanically:

- Sample `F` on a grid: it is a tensor. `det[A(u);B(v);C(w)]` is the Levi-Civita tensor seen through three
  bases, so every unfolding must have rank <= 3 (2 means that scale is a straight line).
- Recovering the bases from the 2x2x2 ... 3x3x3 core is *linear algebra*: look for a matrix M making every
  slice `C_i M` skew-symmetric, or (two straight scales) for a rank-one matrix orthogonal to the slices.
  So "does this expression factor as a nomogram?" is a decision, not a search.
- Separately, `f(u)+g(v)+h(w)=0` hides behind many formulas; the functions come from ratios of partial
  derivatives (Saint-Robert, 1867).

**Repo novelty.** No ledger entry covers nomography, graphical computation or printed instruments.

## Architecture
Dependency-free JavaScript ES modules, one engine for a Node CLI and an offline single-file web studio.

    expr.js     parser, printer, evaluator, symbolic derivative, rewriting
    problem.js  spec format (formula, ranges, units, constants), surface sampling, solving
    linalg.js   Jacobi SVD, least squares, null spaces, RREF
    derive.js   tensor test + canonical core -> determinant; additive (Saint-Robert) detector
    layout.js   projective optimiser driven by a ruler-error model
    compound.js 4 to 6 variables through unlabelled pivot lines
    approx.js   least-error chart when no exact one is found
    ticks.js / render.js   graduation, labelling, SVG
    read.js     geometric reader + verifier (knows the drawing only, not the formula)

## Features
Required
1. **Formula front end**: equations, units, constants, automatic ranges, helpful errors.
2. **Derivation engine**: finds the determinant, prints it, or says which test failed and by how much.
3. **Drawing engine**: projective optimisation, adaptive 1-2-5 graduation, collision-free labels, print-true SVG.
4. **Reader and verifier**: reads the finished chart with a virtual ruler, exact check and hand-error estimate.

Stretch
5. **Studio**: browser app with a draggable ruler and live derivation.
6. **Compound charts**: 4 to 6 variables with automatic pivot lines.
7. **Approximate charts** for formulas with no exact form, with measured error.
8. **Alternative geometries** for the same relation: parallel, triangle, conic (parabola).
