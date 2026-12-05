# REVIEW — adversarial pass on Phase 2

Method: treated the code as written by someone else. Wrote `attack_test.go` (mutations of valid
tilings, hostile offsets, all n, scale/timing) and hammered the CLI with 15 bad invocations.

| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | **Validator could not see holes.** Deleting an interior tile left a hole whose rim looked like a legitimate boundary; `Validate` still said OK. | high | FIXED — added connected-component count and Euler characteristic V−E+F=1 test; mutation test now detected |
| 2 | **Dual generator initially placed rhomb corners at k−1 instead of k+1** (ceil convention): 387 tiles but 958 vertices, angle sums of 432–576°. Caught by the validator, not by eye. | high (found while building) | FIXED, regression test keeps the validator honest |
| 3 | **Substitution wheel used 18° half-steps** (ζ20, outside Z[ζ5]) — produced non-golden triangles and 18°/54° "rhombs". | high (found while building) | FIXED: wheel rotated by 18° (equivalent tiling) so every coordinate is in Z[ζ5] |
| 4 | `period` on a tiny patch printed "aperiodic" with overlap 0.0000 — a false claim from no data. | medium | FIXED — returns an explicit error if < 30 probe vertices / no candidate translation |
| 5 | Default offsets for n=3 have Σγ=0 ⇒ three lines concurrent ⇒ "degenerate offsets" error, so `-n 3` was unusable. | medium | FIXED — n=3 uses a half-integer Σγ |
| 6 | Offsets with Σγ ∉ Z (n odd) silently produced a non-Penrose tiling still labelled `dual-n5`. | medium | FIXED — tiling name flags "generalized (not a regular Penrose-type tiling)" |
| 7 | Ribbon directions were bucketed to permille of 180°: fragile for large n. | low | FIXED — millionths |
| 8 | `check` on a patch with no interior vertices printed "0 distinct types". | low | FIXED — explicit error |
| 9 | SVG kind mode had no legend; reader cannot tell thick from thin. | low (UX) | FIXED — legend band |
| 10 | Duplicate tile, moved vertex, huge offsets (1e6), zero offsets, NaN/negative radius, bad `-gamma`, level 0 / 13, unknown colour mode — probed. | — | all rejected or detected cleanly, no panics |
| 11 | Scale: R=150 (87k tiles) generates in 0.15 s and validates in 0.3 s; substitution level 10 (54k tiles) in 0.08 s. | — | no issue |

Known limitation (documented, not a bug): the local-isomorphism test is exact but finite — it
compares radius-2 neighbourhoods (31 classes). It shows containment of the substitution tiling's
local patterns in 12 independent random de Bruijn tilings, not a proof for all radii.

## Fresh run-through
After the fixes: `attack_test.go` (all mutations detected, all 10 values of n valid), `check`,
`iso`, `ribbons`, `period` on Penrose, AB and n=3, and the 15 hostile CLI invocations were re-run —
none of the listed issues reproduces.
