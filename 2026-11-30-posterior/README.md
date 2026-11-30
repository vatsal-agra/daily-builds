# Posterior
Probabilistic programming + MCMC lab (Python, stdlib only).

**Status: Phase 4 (stretch + polish) complete.** Added: exact enumeration, importance sampling with
log-evidence / Bayes factors, posterior predictive checks, self-contained HTML report.
See [PLAN.md](PLAN.md), [REVIEW.md](REVIEW.md).

```
python3 -m posterior run examples/coin.py --method hmc
python3 -m posterior run examples/changepoint.py --method mh
python3 -m posterior enum examples/sprinkler.py
python3 -m posterior evidence examples/coin.py
python3 -m posterior predict examples/linreg.py
python3 -m posterior report examples/eight_schools.py --out report.html
python3 -m unittest discover -s tests -t .
```
