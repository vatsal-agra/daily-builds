# Adversarial review (Phase 3)

Method: a 90-case hostile probe script (degenerate bases, dependent rows, 1x1, bad deltas,
wrong-dimension targets, absurd CLI parameters, malformed expressions, zero/rational
inputs, parameters outside theoretical bounds) plus a statistical run of the knapsack
attack over seeds and sizes. Every item below was reproduced, then fixed.

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| 1 | high | **Knapsack attack failed on ~1/6 of n=40..48 instances** although density < 0.94: the lattice holds *shorter* spurious {-1,0,1} relations (norm² 20 vs the answer's 40) so the answer is not in the first rows of the reduced basis. (Found in Phase 2 while measuring; first fix is already in the code.) | Exact ball enumeration of every lattice vector with norm² ≤ n (`enumerate_ball`), node-capped; success 6/6 up to n=56. Remaining failures at n≥64 reported as `None`, not faked. |
| 2 | high | `find_minpoly('0')` crashed (`Decimal(0)**0` InvalidOperation); `--digits 0` **accepted a bogus polynomial** `x^2 - x` for sqrt(2) (tolerance 10^0 = 1). | Horner evaluation; reject digits < 20 and max-degree < 1 with an error; tolerance can never exceed 1e-10. |
| 3 | high | `coppersmith ... --unknown 900 --bits 1000` printed "top -400 bits known" and burned 82 s on a hopeless instance. | CLI validates sizes and refuses unknown-bit counts beyond the theoretical bound N^(β²/d), explaining the bound. |
| 4 | med | `--bits 8` crashed with a bare traceback. | Minimum 64 bits, clean error. |
| 5 | med | `knapsack -n 0/-3` traceback. | n must be 1..200; clean error. |
| 6 | med | `--delta abc` traceback. | Parsed in CLI → clean error. |
| 7 | med | `cvp()` silently accepted a target with the wrong dimension (returned garbage). | Library raises ValueError. |
| 8 | med | `small_roots` with a leading coefficient sharing a factor with N raised "no inverse" — which actually means N is **already factored**. | Error message now states the factor and that N is already factored. |
| 9 | med | `integer_roots(p, lo, hi)` with lo > hi returned roots outside the range. | Empty list. |
| 10 | med | `recover_stereotyped` with e=65537 would build a degree-65537 polynomial (memory blow-up). | Degree capped (≤ 12) with explanation; lattice dimension capped (`max_dim`) so `small_roots` cannot run for hours. |
| 11 | low | `_accept` mixed `and`/`or` without parentheses — correct by accident, unreadable. | Rewritten. |
| 12 | low | SVP/CVP/BKZ from the CLI had no node cap: a 40-dim random basis would hang. | `--max-nodes` (default 2e6) → clear message on EnumLimit. |
| 13 | low | HNF was returned with no check that it is a valid HNF/unimodular. | `check_hnf` verifies U*M=H, det U=±1, echelon form, positive pivots, reduced entries; the CLI runs it. |
| 14 | low | HNF on dependent rows silently yields zero rows (documented behaviour but undocumented). | Documented; CLI prints rank. |
| 15 | low | README/CLI output did not state that minpoly is *numerically* certified. | Output says "verified at 2× precision (numerical evidence, not a proof)". |

Considered and rejected as non-issues: `cs.small_roots` accepting X larger than N^(1/d)
(it simply fails to reduce and returns [] or a genuine root); `bkz` with beta > n (clamped).

## Gate
`python3 /tmp/.../probe.py` re-run after fixes: zero tracebacks, every row above prints
a clean error or the corrected behaviour (see tests/test_review_regressions.py, which
encodes each item as a permanent test).

## Found later, by Phase 5 verification
| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| 16 | high | `find_minpoly` built its lattice rows with `pw[i] * scale` **outside** a precision context, so Python's default 28-digit `decimal` context silently rounded every entry. Degree ≤ 4 cases worked by luck; the degree-8 `sqrt(3)+sqrt(5)+sqrt(7)` test returned None at any digit count. | Row construction now runs under `prec = digits + 40`; the degree-8 case is a permanent test. |
