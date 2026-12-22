# Adversarial review

How it was attacked: random hand-folded sheets with a known layer order,
exhaustive enumeration by a referee that shares no code with the solver,
rounded coordinates, extreme scales, malformed files, and a scripted browser
session with screenshots read by eye.

## What held up

- Map-folding counts equal the published values for every size tried, from
  2×1 (2) to 4×4 (300,608).
- A vertex with 2n equal wedges folds in 2n × (closed meanders of order n) ways,
  as theory says, for n = 2 to 5.
- 2,962 random patterns, marked, mis-marked and part-unmarked: solver count
  equals brute-force count in every case.
- 2,998 random single vertices: the crimp test agrees with the layer solver.
- Scaling the crane by 1e-4 or 1e5, or moving it 1e5 units away, changes nothing.

## Found and fixed

| # | Finding | Fix |
|---|---------|-----|
| 1 | **Wrong answer.** Simplifying a three-layer rule twice looked up an already-constant literal as if it were a variable, so 8% of hand-folded sheets were declared impossible. | Constants pass through unchanged. 1,500 of 1,500 now agree. |
| 2 | Miura generator had mountain and valley swapped on the straight creases, giving an unfoldable pattern. | Corrected; tested at several angles. |
| 3 | Patterns saved with 5 decimals were rejected ("179.99° and 180.01°"). Short creases amplify rounding. | Angle tolerance scales with crease length; the closure check after folding still catches real errors. |
| 4 | Near-miss junctions in rounded files were reported as loose creases. | Snap distance widens only when the exact reading has loose ends, with a warning. |
| 5 | `repair` said "no choice makes this fold" when it had only run out of time. | Reported as undecided. |
| 6 | Drawing over an existing crease did not change its type, and a crease could never be made flat again. | The newest stroke wins. |
| 7 | The 3-D crane settled edge-on to the camera and shrank to a sliver. | One panel is held level and the view eases to fit. |
| 8 | At 100% fold the inner layers showed through: the physics has no collisions. | The solver's layer order takes over for the last stretch. |
| 9 | That fix failed on twists, whose panels overlap in a cycle, so no panel has a single height. | Such models are cut along overlaps and each piece uses its own stack. |
| 10 | Hairline seams between regions of the same panel. | Regions overdraw slightly under the ink. |
| 11 | A sheet folded by hand could be called "undecided" if the search timed out. | The hand folding is itself the proof. |
| 12 | Changing a crease from mountain to valley re-rooted the model, so the view jumped. | Placement is kept unless a flat crease changes. |
| 13 | Drawing past the paper edge produced a warning about ignored pieces. | Suppressed for pen strokes, kept for files. |
| 14 | Toolbar wrapped "Redo" onto its own row at 1440 px. | Ink choices appear only while drawing. |
| 15 | CLI crashed when its output pipe closed early. | Handled. |

## Known limits, stated rather than hidden

- Sheets with holes, slits or cuts are refused with an explanation.
- The 3-D motion is an animation, not a proof of rigid foldability. Paper can
  pass through itself on the way; only the flat end state is verified.
- Below about 5 decimals, intricate patterns such as the crane are genuinely
  not flat-foldable as written, and are reported as imprecise.
- Counting is exact but exponential. At the time limit the count is labelled
  "at least".
