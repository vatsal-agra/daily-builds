# Adversarial review

Method: I attacked the Phase-2 code as a hostile user — numeric edge cases, silent-failure hunting,
bad CLI input, tiny/zero warmup, boundary values, timing of diagnostics — then read each module
looking for places where the code gives a *plausible but wrong* answer. Each item has a regression
test in `tests/test_review.py` (IDs R1..R9) that failed before the fix.

| ID | Severity | Finding | Fix |
|----|----------|---------|-----|
| R1 | **critical** | `Binomial.sample` for large n (e.g. n=5000, p=.5) used inversion starting from `q**n`, which underflows to 0; the loop then ran off the end and **always returned n**. Silent, wildly wrong draws. | Replaced with exact Beta order-statistic splitting (Knuth) — O(log n), no underflow. Tested at n up to 1e5 for mean and variance. |
| R2 | **critical** | `Var.__float__` existed, so `math.exp(latent)` inside a model **silently converted to float and dropped the gradient** — HMC would run and converge to the wrong posterior with no error. | Removed `__float__` (so `math.*` raises TypeError); `Potential` converts that into a `ModelError` explaining to use `posterior.ad.*`. Added `__abs__`, value-based `__eq__/__ne__` (previously `latent == 1` was silently identity comparison). |
| R3 | **high** | `Categorical` normalised probabilities with a float constant, so with `Var` probabilities (e.g. mixture weights) the **gradient ignored the normalisation** (d/da gave 0 instead of −1/(a+b)). HMC mixture models were biased. | Normalise with a differentiable sum. Test: HMC mixture weight recovers the exact Beta posterior. |
| R4 | **high** | `unconstrain` crashed with `ValueError: math domain error` for values exactly on a boundary (HalfNormal 0, Beta 0/1, Uniform ends) — e.g. user-supplied `init`, or a walk proposal underflowing. | Clamp to the open interval before the log/logit. |
| R5 | **high** | `warmup=0` HMC: step-size heuristic returned the *overshoot* step (2.0 for a 1-D model); chain accepted nothing (sd 0.0000, acceptance 0.00). | Heuristic now steps back one halving after overshooting upward. |
| R6 | medium | A stuck/constant series reported ESS 2 with a misleading "low ESS" message; no warning that a chain barely moved. | ESS is NaN for constant series; new warnings "never changed" and "chain barely moved (accept < 5%)". Removed a tautological condition in the ESS warning. |
| R7 | medium | HMC computed deterministics by re-running the model through the MH replay machinery, which consumed RNG state, could silently *resample* a latent sitting on a support boundary, and doubled the model-evaluation cost per draw. | Deterministics are read from the same constrain pass that produces the draw. |
| R8 | medium | ESS computed every autocovariance lag up front (O(n·1000) per split chain): 0.9 s per variable for 4×4000 draws. | Lazy lags with Geyer early stopping. |
| R9 | medium | CLI leaked Python tracebacks for a model that raises (NameError) and for an unwritable `--csv` path. | Clean `error:` messages with exit code 2; `--debug` re-enables tracebacks. |

Also checked and found **correct** (no change): MH acceptance ratio under stochastic structure
(`test_structure_changing_*` match analytic probabilities for both kernels), Jacobians for every
support (finite-difference verified), eight-schools posterior vs. published values, R-hat/ESS on
AR(1) against closed-form ESS, reproducibility under fixed seeds.

## Phase 5 addendum — found while verifying
| ID | Severity | Finding | Resolution |
|----|----------|---------|------------|
| R10 | medium | `enumerate_posterior` leaked a raw `DistError` for infinite-support latents (Poisson). | Converted to a clean `ModelError` (test in `test_stretch.py`). |
| R11 | design | Single-site MH on the sprinkler network reports P(rain|wet)=0.30 vs exact 0.358: the posterior has 3 states and going (0,1)->(1,0) needs two simultaneous flips through an impossible state, so the chain is nearly reducible. | Not an engine bug — a known limit of single-site kernels. The diagnostics *do* catch it (ESS 58, warning printed) and `demo.sh` asserts that warning fires. Soft-constrained models (`examples/dice.py`) match enumeration. Block moves are listed under "next steps". |
| R12 | test-quality | Three of my own test expectations were wrong (not the code): Cauchy tail mass beyond the integration grid, the linreg `sigma` target (data's realised noise is 0.76, not the simulating 0.6), E[total] in the enumeration test. | Tests now compare to independently computed truths (OLS fit, analytic integrals). |

## Known limitations (documented, not bugs)
- HMC needs a fixed set of continuous latents; discrete latents → use MH or enumeration (clear errors).
- Single-site MH cannot cross zero-probability valleys between modes (see R11).
- Pure-Python speed: ~10^4 gradient evaluations/s on small models.
- Fixed-length (jittered) HMC trajectories rather than NUTS; funnel-shaped posteriors may diverge
  (divergences are counted and warned about).

Gate: a fresh run-through of the list above (tests R1–R9 + the original 35) is green — see Phase 5 log.
