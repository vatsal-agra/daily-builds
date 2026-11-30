# Posterior

A **probabilistic programming language and inference lab** in pure Python (standard library only).
You write a generative model as an ordinary Python function; Posterior infers the posterior with
engines built from scratch — including one that **differentiates your model program** with its own
reverse-mode autodiff — and every engine is checked against closed-form or exactly-enumerated truth.

```python
from posterior import Model, Beta, Bernoulli, sample, summarize, format_table

def model(m, flips):
    p = m.sample("p", Beta(1, 1))                        # latent
    for i, f in enumerate(flips):
        m.observe(f"flip{i}", Bernoulli(p), f)           # data

chains = sample(Model(model, flips=[1,1,0,1,1,1,0,1]), "hmc", chains=4, samples=1000, warmup=500)
print(format_table(summarize(chains)))                   # mean, sd, quantiles, ESS, R-hat
```

## Run it
Developed and tested on Python 3.11; no third-party packages.
```bash
python3 -m posterior run examples/coin.py                      # HMC, 4 chains, summary table
python3 -m posterior run examples/changepoint.py --method mh   # discrete latents / stochastic structure
python3 -m posterior enum examples/sprinkler.py                # exact posterior by enumeration
python3 -m posterior evidence examples/coin.py -n 50000        # log marginal likelihood (1 model) or Bayes factor (2)
python3 -m posterior predict examples/linreg.py                # posterior predictive checks
python3 -m posterior report examples/eight_schools.py --out report.html   # trace/hist/ACF report
./demo.sh                                                      # 27 end-to-end checks + the unit suite
python3 -m unittest discover -s tests -t .                     # 63 tests
```
A model file defines `model(m, **data)` and an optional `DATA` dict. Inside a model use
`m.sample(name, dist)`, `m.observe(name, dist, value)`, `m.factor(name, logp)`, `m.deterministic(name, value)`.
Inside models that run under HMC use `posterior.ad.exp/log/...` rather than `math.*` (using `math.*` on a
latent raises a clear error instead of silently losing the gradient).

## Features
**Core**
1. **Trace runtime + distribution library** — models are programs; handlers give `sample/observe` different meanings (prior draw, replay, differentiable). 15 distributions (Normal, HalfNormal, Cauchy, HalfCauchy, StudentT, LogNormal, Uniform, Beta, Gamma, Exponential, Bernoulli, Binomial, Poisson, Categorical, UniformInt) with `log_prob` written once for floats *and* autodiff variables, exact samplers (incl. Hörmann PTRS Poisson, Beta-splitting Binomial) and support transforms with log-Jacobians.
2. **Single-site Metropolis–Hastings over traces** — random-walk in unconstrained space (per-site adaptive scale) or prior proposals; correct acceptance ratio when a proposal changes *which sites exist* (fresh/stale correction, |S|/|S'|).
3. **HMC with built-in reverse-mode autodiff** — constrained→unconstrained transforms, leapfrog, Nesterov dual-averaging step size, Stan-style windowed diagonal mass matrix, divergence tracking.
4. **Diagnostics & multi-chain runner** — split R-hat, Geyer-ESS, MCSE, HDI/quantiles, summary table, automatic warnings (R-hat, low ESS, divergences, stuck chains, constant variables), seeded reproducibility, CSV export.

**Stretch (all shipped)**
5. **Exact enumeration** of finite discrete models, including ones with stochastic structure (ground-truth oracle).
6. **Importance sampling + log evidence** with standard errors, and Bayes factors between models.
7. **Self-contained HTML report** — summary table plus per-variable trace, histogram and autocorrelation SVGs; light/dark, responsive.
8. **Posterior predictive checks** (mean/max/min statistics, Bayesian p-values) that work for structure-changing MH chains too.

## How it was verified
| Claim | Checked against |
|---|---|
| HMC / MH on Beta–Binomial | exact Beta(16, 6): mean 0.7273, sd 0.0929 |
| Normal–Normal | closed-form conjugate posterior |
| Structure-changing MH | analytic P(k=1 \| y) for a model with a data-dependent site |
| Discrete models | exact enumeration; sprinkler net gives the textbook 0.3577 / 0.6467 |
| Hierarchical (eight schools) | published posterior (μ≈4.4, τ≈3.6) |
| Gradients | finite differences for every distribution and for the full model potential |
| ESS / R-hat | closed-form AR(1) ESS; injected non-convergence |
| Evidence | analytic Beta-Binomial and Normal–Normal marginal likelihoods |
Tests are also *mutation-checked*: deliberately breaking the MH correction terms, a Jacobian, a density, the
product-rule derivative, etc. makes the suite fail.

## Honest limitations
Fixed (jittered) trajectory lengths rather than NUTS; HMC needs a fixed set of continuous latents; single-site MH
mixes badly across zero-probability valleys (the sprinkler net — the diagnostics flag it); pure Python is ~10⁴
gradient evaluations per second, fine for the small models this is for. See [REVIEW.md](REVIEW.md).

## Why I chose this today
The repo has dozens of from-scratch engines but no Bayesian-inference build. Probabilistic programming is a
beautiful intersection of language design (programs as models), numerical methods (autodiff, HMC) and
statistics — and unusually *verifiable*: conjugacy and enumeration give ground truth, so "does it work?" has a
crisp answer rather than a vibe.

## Where a human could take this next
- **NUTS** (no-U-turn) with multinomial sampling, and a dense mass matrix; **ADVI** variational inference.
- **Block / enumeration-Gibbs moves** for discrete latents, and **SMC / particle MCMC** for sequential models.
- Vectorised sites (`plate`) with a small tensor autodiff for 100× speed; or compile models to C.
- **Simulation-based calibration** to test every sampler automatically; a DSL parser so models needn't be Python.

Layout: `posterior/` (ad, dists, runtime, mh, hmc, diagnostics, enumerate, importance, report, cli), `examples/`, `tests/`, `demo.sh`. Plan: [PLAN.md](PLAN.md).
