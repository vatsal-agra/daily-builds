# Posterior — Plan

## Concept
A tiny **probabilistic programming language and inference lab** in pure Python (stdlib only).
You write a generative model as an ordinary Python function using `m.sample(name, dist)` and
`m.observe(name, dist, value)`; Posterior then infers the posterior over the latent variables
with several engines written from scratch — including one that differentiates your model
program with its own reverse-mode autodiff.

## Why it's interesting
- Repo has many "from scratch" engines but no MCMC / Bayesian inference build yet.
- The model is a *program*: control flow, loops, data-dependent structure. Inference must work
  on executions (traces), which is the core idea behind Stan / Pyro / Gen / Turing.
- Correctness is checkable: conjugate models have closed-form posteriors, and discrete models
  can be solved exactly by enumerating every execution — so every sampler is verified against truth.

## Architecture
```
posterior/
  ad.py          reverse-mode autodiff Var + differentiable math (log, exp, lgamma, ...)
  dists.py       distributions: log_prob written once with ad-ops (works on floats AND Vars),
                 sampling, support + bijective transform to R (with log-Jacobian)
  runtime.py     Model context `m`, Trace (ordered sites), handlers: prior / replay / constrained
  mh.py          single-site Metropolis-Hastings over traces (handles stochastic structure)
  hmc.py         HMC: model -> unconstrained potential U(q) + gradient via ad; leapfrog,
                 dual-averaging step-size, diagonal mass-matrix adaptation, divergence tracking
  diagnostics.py ESS (Geyer initial positive sequence), split R-hat, summary, quantiles, MCSE
  enumerate.py   exact inference for finite discrete models: DFS over all executions
  importance.py  likelihood weighting / importance sampling + log evidence estimate
  report.py      self-contained HTML report with SVG traces, histograms, ACF
  cli.py         `python -m posterior run|enum|report MODEL.py ...`
examples/        coin, linreg, eight_schools, changepoint, mixture, ...
tests/           unittest suite incl. statistical-vs-analytic checks
demo.sh          end-to-end run
```

## Features
| # | Feature | Status |
|---|---------|--------|
| 1 | **Trace runtime + distribution library** — models as Python functions, sites recorded in traces, 10+ distributions with log_prob/sample/support/transforms | **required** |
| 2 | **Single-site Metropolis–Hastings** with correct Wingate-style acceptance ratio for models whose structure changes (fresh/stale sites) | **required** |
| 3 | **HMC with built-in reverse-mode autodiff** — constrained→unconstrained transforms w/ Jacobians, leapfrog, dual-averaging step size, mass-matrix warmup | **required** |
| 4 | **Diagnostics & multi-chain runner** — split R-hat, ESS, MCSE, quantiles, summary table, seeded reproducibility | **required** |
| 5 | **Exact enumeration** engine for discrete models (ground-truth oracle for MH) | stretch |
| 6 | **Importance sampling** with log-evidence estimate (model comparison via Bayes factors) | stretch |
| 7 | **HTML report** — trace plots, histograms, autocorrelation, R-hat table, all inline SVG | stretch |
| 8 | **Posterior predictive** sampling | stretch |

## Definition of done
Every sampler matches an analytic/exact answer in tests (Beta–Binomial, Normal–Normal,
enumerated discrete models); autodiff gradients match finite differences; CLI works end-to-end.
