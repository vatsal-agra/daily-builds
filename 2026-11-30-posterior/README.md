# Posterior
Probabilistic programming + MCMC lab (Python, stdlib only).

**Status: Phase 2 (core build) complete.** Required features working end-to-end:
trace runtime + distributions, single-site Metropolis–Hastings (structure-changing models),
HMC with built-in reverse-mode autodiff and adaptation, and diagnostics (R-hat, ESS, summaries).

```
python3 -m posterior run examples/coin.py --method hmc
python3 -m posterior run examples/changepoint.py --method mh
python3 -m unittest discover tests
```
See [PLAN.md](PLAN.md).
