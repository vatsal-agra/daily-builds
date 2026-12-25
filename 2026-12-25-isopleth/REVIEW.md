# Adversarial review

Method: random 3x3 determinants with random functions, expanded and fed back in (must be recovered) plus
perturbed copies (must be refused); 17,500 random expressions compared with JavaScript's own evaluator;
22 charts on two sheet sizes checked from the SVG text for overlaps, lost labels and gaps; 35 hostile specs;
and looking at the rendered sheets.

| # | Finding | Fix |
|---|---|---|
| 1 | A valid 3x3x3 determinant was refused ("only singular matrices"): the core tensor was built in badly scaled functions | Core solved in orthonormal bases, converted to readable functions afterwards |
| 2 | The first fix for 1 then lost correct charts, because row reduction compared unscaled columns | Pivoting on normalised columns; 117 of 117 later random cases recovered, 29 of 29 perturbed ones refused |
| 3 | `w=u*sqrt(u+v)` with negative `u` is squared during derivation, so the chart shows a false second answer. The checker counted these but the count was disabled | False crossings are now counted for every chart, reported by `check`, and printed on the sheet as a caution |
| 4 | A formula with no nomogram (`abs(u-v)`, `sin(u*v)+u`) produced a "fitted" chart up to 90% wrong | Fitted charts worse than 5% of a scale are refused with the measured error |
| 5 | The ruler reader and the solver missed pairs of close roots and tangent rulers (top of a thrown ball's flight) | Both look for dips between samples |
| 6 | Scales covering many decades lost all marks below the first crowded decade | Fallback 1-2-5 marks per decade; end of range always marked |
| 7 | Labels stepped unevenly (5, 5.4, 6, 6.5) | Labels come from the same 1-2-5 recursion as the marks, with room for text |
| 8 | An automatic range rounded down to a singularity (`u^v` at 1) and wasted a third of the scale | Rounding is limited when the scale runs away |
| 9 | `foo(u)` was read as `foo * u`, then asked for a range for `foo` | Reported as an unknown function |
| 10 | `w=u+v-v+t` blamed partial derivatives | "v cancels out of the formula; remove it" |
| 11 | `1..1e400`, `1..5..7` were accepted; a variable called `constructor` "was described twice" | Validated; lookup tables have no prototype |
| 12 | Horizontal scales on landscape sheets ran into the legend rule | More clearance |
| 13 | Unrecognised scale functions were re-integrated on every use (6 s to draw) | Tabulated once (0.1 s) |
| 14 | Determinants had ugly coefficients such as `0.0034751*q` | Free row and scale factors chosen to make coefficients 1: the quadratic now prints `[1 p 0] [0 q 1] [x -x^2 1]` |
| 15 | Wide or exotic geometries beat a plain chart by 1% | Plain charts win unless an exotic one is clearly better |

Rejected as a non-issue: 9 of 17,564 derivative mismatches are `0/0` at expressions like `sqrt(a-a)`.

Known limits, stated rather than hidden:
- "Not a determinant" is a decision about the equation as written and the forms reached by undoing its outer
  operations. It is not a proof that no nomogram exists under some cleverer transformation.
- With 4 to 6 variables only formulas that reduce to a sum of one-variable functions are supported.

## Found while building the studio and the tests
| # | Finding | Fix |
|---|---|---|
| 16 | `a²` was read as a variable called "a²" | Superscripts are no longer letters |
| 17 | On scales covering ten decades the lowest marks were lost: the end tolerance was relative to the top value | Tolerance follows each end |
| 18 | Editing an example's formula kept its old title, units and descriptions | Dropped when the variables change |
| 19 | Printed determinants contained `-(-1/v)` | Simplified |
| 20 | The first studio test swallowed timeouts, so it could pass without checking | Rewritten without a catch |
