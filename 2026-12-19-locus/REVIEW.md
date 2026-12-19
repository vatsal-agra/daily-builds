# Locus — adversarial review (Phase 3)

I ran two passes: my own probes (a random-constraint fuzzer, degenerate
geometry, headless-browser walkthroughs), and an **independent hostile review
by a separate agent** that saw only the code. Every finding below was fixed and
then re-checked with the script that reproduced it. Scratch reproductions are
not shipped. The behaviours worth keeping are now regression tests in
`tests/core.test.js`, `tests/stretch.test.js` and `tests/review.test.js`.

## Findings and fixes

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | critical | **Selecting ≥10 entities froze the UI and ≥12 hung it.** `plan()` called `ordered()`, which built all n! permutations of the selection, on every panel refresh. | `ordered()` returns early when there are more than 3 entities (no signature has more than 3). Ctrl+A on 12 entities now takes 8 ms instead of hanging. |
| 2 | critical | **Stored XSS.** Ids from an opened `.json` were interpolated into `innerHTML`, so `p"><img onerror=…>` ran script. | Ids are validated everywhere they enter the model (`/^[A-Za-z_][\w-]{0,63}$/`), and `describe()` escapes its output. The reviewer's payload no longer runs. |
| 3 | high | **Radii could go negative.** Tangency and point-on-circle residuals have roots with r < 0. Dragging a tangent line through the centre gave r = −10. The file then saved but could not be reopened, and undo/redo threw. | `solve()` treats any r ≤ 0 as a failure with a reason. Drags stop at the last valid pose, and commits are rejected with "radius of c3 would become non-positive". |
| 4 | high | **A conflicting sketch locked the user out.** Every commit required a clean solve, so you could not even delete the constraint that caused the conflict. | Removals always apply. When the sketch was already broken, edits apply too and a warning says what still fails. Only a transition from solvable to unsolvable is rejected. |
| 5 | high | **Restart jitter teleported geometry.** A perpendicular constraint stretched a 100-unit line to 10 488. The cause was unbounded steps plus jitter on every parameter. | Restarts use bounded steps, and any solution that moves more than the scene's size is rejected. Steps are capped at 0.1× scene scale in general, so big rotations follow an arc: the same edit now gives 117. |
| 6 | high | **Angle dimension had a phantom root.** `sin(φ−θ)` is also zero at θ+180°, so a 194° crank silently solved as 14°. I found this when the locus tracer reached "infeasible" angles. | The residual is now the wrapped angle error `atan2(sin, cos)`, which has a single root. A test checks that every traced frame has the commanded crank angle. |
| 7 | high | **Parallel/perpendicular stalled.** The sin/cos residuals have a zero gradient exactly at the worst violation, so "make these perpendicular lines parallel" failed. | Both use the line-to-line angle wrapped to (−90°, 90°]. The slope is 1 everywhere. |
| 8 | medium | **Wrong DOF for zero distances.** `distance = 0` is non-smooth at the solution, so the DOF count was off by one (3 instead of 2). | Distance, length, radius and diameter must be > 0. The error message points to Coincident instead. Expressions that evaluate to 0 are rejected too. |
| 9 | medium | **Constraint extras from JSON were not validated.** Bad `side`/`at` values made NaN residuals or a wrong tangency mode. | `sanitizeExtras` keeps only well-formed `side` ∈ {±1} (tangent: {1, −1, −2}), finite `at`, `offset` and `labelAngle`. Anything else is dropped and recomputed from the geometry. |
| 10 | medium | **Id collisions.** A huge `nextId` or an id like `p9007199254740993` made `addPoint` overwrite entities. | `nextId` is clamped to a sane range, and `_id()` skips ids already in use. |
| 11 | medium | **NaN residuals were reported as "redundant".** | Non-finite rows are zeroed for the linear algebra and their owners are reported as a conflicting (degenerate) group. |
| 12 | medium | **Stale locus trace after a drag.** Saving during an animation also stored an animation frame. | A drag calls `invalidateTrace()`. `commit()` and every top-bar action stop the animation first, and the driver's value is restored. |
| 13 | medium | **"Fix" on an arc pinned only its centre.** | It now pins the centre, start and end. The help text now says that fixing a circle pins its centre. |
| 14 | low | `constraints: {}` in a file threw a raw TypeError. | Both `constraints` and `variables` are type-checked and raise a `SketchError`. |
| 15 | low | `applyExpressions` wrote some dimension values before failing on a later one, so it was not atomic. | It validates everything first and writes only after that. |
| 16 | low | The culprit choice parsed ids as numbers, which gave NaN for named ids like `drive`. | Constraints are ordered by insertion order instead. |
| 17 | low | An arc whose start equals its end (a full turn) drew nothing in SVG or the canvas, and DXF got start = end. | It is emitted as a CIRCLE (DXF), a `<circle>` (SVG) or two half-arcs (canvas). |
| 18 | low | Undo during a live drag mixed stale parameter indices with the restored sketch. | Undo and redo are ignored while a pointer gesture is active. |
| 19 | low | `name in CONSTS` matched prototype keys: `toString*2` evaluated to NaN and a variable named `constructor` was rejected. | Uses `Object.hasOwn` instead. |
| 20 | low | The conflict toast listed the edited dimension as conflicting with itself. Toolbar buttons kept focus, so Space or Enter fired them again. | The edited target is excluded from the list, and the canvas takes focus back after every button click. |

## Re-run results
- The reviewer's reproduction scripts (XSS, Ctrl+A hang, negative radius, conflict lock-out, bad extras, nextId, expressions) all show the fixed behaviour. The XSS payload no longer runs, Ctrl+A takes 8–9 ms, the radius stops at a positive value, and deleting a conflicting constraint works.
- Random-constraint fuzzer: 300 random sketches per seed, each with 8 random constraints applied to geometry that does not satisfy them. Over several seeds, 4–7 per 300 fail where some random restart of the oracle finds a solution. I inspected these: they are degenerate configurations where lines collapse or circles become tangent at a point, and Newton converges only linearly there. Every other failure is a genuinely inconsistent random system. **Known limitation:** near singular configurations, convergence can stop above tolerance. The solver reports failure honestly; it never accepts a wrong answer.
- `node --test`: all suites green after the fixes.

## Replaced features
None. All required and planned features are intact.
