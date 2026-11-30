# Posterior
Probabilistic programming + MCMC lab (Python, stdlib only).

**Status: Phase 3 (adversarial review) complete** — 9 defects found and fixed, see [REVIEW.md](REVIEW.md).
Working: trace runtime + distributions, single-site MH (structure-changing models), HMC with
built-in reverse-mode autodiff, diagnostics (R-hat, ESS, summaries).

```
python3 -m posterior run examples/coin.py --method hmc
python3 -m posterior run examples/changepoint.py --method mh
python3 -m unittest discover -s tests -t .
```
See [PLAN.md](PLAN.md).
