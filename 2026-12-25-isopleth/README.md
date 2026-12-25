# Isopleth

Type a formula, get a **nomogram**: a printed chart of graduated scales that solves the formula with nothing but a
ruler. Lay the ruler across the two values you know and read the third.

![The studio, solving x² + x − 6 = 0](studio.png)

Engineers, gunners and doctors used these charts for about a century, and designing one was a craft: you had to see by
hand how to rewrite the formula as a 3×3 determinant with one variable per row. Isopleth finds that determinant itself.

## Run it
Open **`studio.html`** in a browser. It is one offline file: edit the formula, drag the marks, print or save the SVG.

Or use the command line (Node 18+, nothing to install):

```
node bin/isopleth.js draw "1/f = 1/u + 1/v" u=10..100 v=10..100 f=5..50 -o lens.svg
node bin/isopleth.js explain windchill            # the derivation and the determinant
node bin/isopleth.js read quadratic --at p=-5,q=6 # x = 2 or 3, read off the chart
node bin/isopleth.js check pipe                   # reads the drawing back and measures its error
npm test                                          # 34 tests; the studio test needs Playwright
```

A spec file adds a title, units, constants and a worked example:

```
title: Head loss in a pipe (Darcy-Weisbach)
let g = 9.81
h = 8*f*L*Q^2/(pi^2*g*D^5)
f: 0.01..0.05 "Friction factor"
L: 10..1000 m "Length"
Q: 0.01..1 m³/s "Flow"
D: 0.1..1 m "Diameter"
h: auto m "Head loss"
example: f=0.02, L=100, Q=0.1, D=0.3
```

`ln` is natural, `log` is base 10, `sind`/`cosd`/`tand` take degrees. Ten finished charts are in [`gallery/`](gallery).

## Features
- **Formula front end**: equations in any form, implicit products, constants, units, automatic result range, specific errors.
- **Derivation engine**: decides whether the equation is a one-variable-per-row determinant, prints it, or says which test failed.
- **Drawing engine**: picks the projection that minimises ruler error, graduates in 1-2-5 steps, places labels, prints true to size.
- **Reader and verifier**: reads the finished drawing with a virtual ruler, exactly and with a hand that is off by 0.2 mm.
- **Studio**: draggable ruler, solve for any variable, live determinant, geometry picker, light and dark, phone layout.
- **4 to 6 variables**: chains of charts joined by pivot lines, for formulas that reduce to a sum (products and powers do).
- **Fitted charts** when there is no exact one, labelled with their measured error and refused above 5% of a scale.
- **Four geometries**: straight or curved, parallel, triangle, and two scales on a parabola.

## How it works
1. **Tensor test.** Sampled on a grid, `F(u,v,w)` is a three-way tensor. If `F = det[A(u); B(v); C(w)]`, each unfolding has
   rank at most 3, and rank 2 means that scale is a straight line.
2. **Finding the rows is linear algebra.** With two rank-3 variables, some matrix `M` makes every slice `Cᵢ M` skew-symmetric,
   and that is a linear system. With two straight scales, the slices are orthogonal to a rank-one matrix. For three straight
   scales the sign of the 2×2×2 hyperdeterminant decides. If the test fails, `F` is not such a determinant.
3. **Undoing outer operations.** `w = sqrt(u²+v²)` fails, `w² = u²+v²` passes, so roots, logs, fractions and so on are peeled off.
4. **Hidden sums.** `f(u)+g(v)+h(w)=0` is found from ratios of partial derivatives (Saint-Robert, 1867). This catches
   `(u+v)/(1−uv)`, which step 2 correctly refuses, as `atan u + atan v = atan w`.
5. **Layout.** Any projective map of a nomogram is still a nomogram. Only 4 numbers change its shape; they are searched.

## Limits
- "Not a determinant" refers to the equation as written and the forms reached in step 3. It is not a proof that no
  cleverer transformation exists.
- With 4 or more variables, mixed formulas such as `(a−b)·c·d` are refused.
- Very narrow ranges (1990 to 2030 in a product) or A5 sheets can leave a scale with only a few labels.
- Fitted charts are the best found, not proved best.

## Why I chose this today
Every other solver in this repo hands you an answer. I wanted one that hands you an instrument. It also hid a nice
surprise: a skill people learned from textbooks of tricks turns out to be a rank test and a null space.

## Where a human could take this next
- Mixed compound charts, where a pivot line joins a sum to a curved chart.
- Grid nomograms, where one mark carries two variables, which would cover many more formulas.
- Circular charts and two-sided scales for unit conversion.
- Bounds on the best possible fitted chart.
- Laser-cut or folded versions with a string for the ruler.

[PLAN.md](PLAN.md) has the design, [REVIEW.md](REVIEW.md) the 20 problems found and fixed.
