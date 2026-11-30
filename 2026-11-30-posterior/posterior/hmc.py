"""Hamiltonian Monte Carlo driven by the built-in reverse-mode autodiff.

Pipeline
  1. run the model once from the prior to discover the latent sites (names, supports);
  2. map every continuous latent to an unconstrained real via its support transform;
  3. potential U(q) = -(log joint + log|Jacobian|), gradient by autodiff through the *model program*;
  4. leapfrog trajectories with Metropolis correction;
  5. warmup adapts the step size (Nesterov dual averaging) and a diagonal mass matrix
     (Stan-style windowed variance estimates).
"""
from __future__ import annotations

import math
import random

from . import ad
from .chain import assemble
from .dists import DistError
from .runtime import GradContext, Model, ModelError

DIVERGENCE_THRESHOLD = 1000.0


class Potential:
    """Negative log posterior over the unconstrained vector, with gradient."""

    def __init__(self, model: Model, order):
        self.model, self.order = model, list(order)

    def __call__(self, q):
        qs = [ad.Var(v) for v in q]
        ctx = GradContext(self.order, qs)
        try:
            self.model._run(ctx)
        except (DistError, ArithmeticError, ValueError):
            return math.inf, None
        except TypeError as e:
            if "Var" in str(e):
                raise ModelError("a model used a plain-float function (e.g. math.exp) on a latent value; "
                                 "that would silently drop gradients. Use posterior.ad.exp/log/... instead "
                                 f"({e})") from e
            raise
        if ctx.seen != len(self.order):
            raise ModelError("the set of latent variables changed between runs; "
                             "HMC requires a fixed set of latent sites (use run_mh for stochastic structure)")
        total = ctx.total
        if not isinstance(total, ad.Var):
            return -float(total), [0.0] * len(q)
        if not math.isfinite(total.v):
            return math.inf, None
        ad.backward(total)
        g = [-v.g for v in qs]
        if any(not math.isfinite(x) for x in g):
            return math.inf, None
        return -total.v, g


class _DualAveraging:
    def __init__(self, eps0, target):
        self.target = target
        self.restart(eps0)

    def restart(self, eps0):
        self.mu = math.log(10.0 * eps0)
        self.m, self.hbar, self.xbar = 0, 0.0, 0.0
        self.eps = eps0

    def update(self, accept_stat):
        self.m += 1
        m, t0, gamma, kappa = self.m, 10.0, 0.05, 0.75
        eta = 1.0 / (m + t0)
        self.hbar = (1 - eta) * self.hbar + eta * (self.target - accept_stat)
        x = self.mu - math.sqrt(m) / gamma * self.hbar
        mk = m ** (-kappa)
        self.xbar = mk * x + (1 - mk) * self.xbar
        self.eps = math.exp(x)

    def final(self):
        return math.exp(self.xbar) if self.m else self.eps


class _Welford:
    def __init__(self, n):
        self.n, self.mean, self.m2 = 0, [0.0] * n, [0.0] * n

    def add(self, q):
        self.n += 1
        for i, v in enumerate(q):
            d = v - self.mean[i]
            self.mean[i] += d / self.n
            self.m2[i] += d * (v - self.mean[i])

    def variance(self):
        n = self.n
        return [(m2 / (n - 1)) if n > 1 else 1.0 for m2 in self.m2]


def _leapfrog(pot, q, p, g, eps, minv, steps):
    """Returns (q, p, U, g) or None if the trajectory hit an invalid region."""
    U = None
    for _ in range(steps):
        p = [pi - 0.5 * eps * gi for pi, gi in zip(p, g)]
        q = [qi + eps * mi * pi for qi, mi, pi in zip(q, minv, p)]
        U, g = pot(q)
        if g is None:
            return None
        p = [pi - 0.5 * eps * gi for pi, gi in zip(p, g)]
    return q, p, U, g


def _find_eps(pot, q, U, g, minv, rng, eps):
    """Stan's heuristic: double/halve until the acceptance probability crosses 0.8."""
    p = [rng.gauss(0, 1) / math.sqrt(m) for m in minv]
    H0 = U + 0.5 * sum(m * x * x for m, x in zip(minv, p))
    direction = None
    for _ in range(60):
        res = _leapfrog(pot, q, p, g, eps, minv, 1)
        if res is None:
            dH = -math.inf
        else:
            _, p1, U1, _ = res
            dH = H0 - (U1 + 0.5 * sum(m * x * x for m, x in zip(minv, p1)))
        d = 1 if dH > math.log(0.8) else -1
        if direction is None:
            direction = d
        elif d != direction:
            # crossed the 0.8 line: going up we overshot (step back); going down we are now acceptable
            if direction == 1:
                eps /= 2.0
            break
        eps = eps * 2.0 if d == 1 else eps / 2.0
    return max(eps, 1e-8)


def _windows(warmup):
    """Stan's adaptation schedule: (init_buffer, slow windows, term_buffer)."""
    if warmup < 20:
        return warmup, [], 0
    init, term, base = 75, 50, 25
    if init + base + term > warmup:
        init, term = int(0.15 * warmup), int(0.1 * warmup)
        base = warmup - init - term
    wins, start, size = [], init, base
    end_all = warmup - term
    while start < end_all:
        end = start + size
        if end + 2 * size > end_all:
            end = end_all
        wins.append((start, end))
        start, size = end, size * 2
    return init, wins, term


def run_hmc(model: Model, n_samples: int, warmup: int = 1000, seed: int = 0,
            target_accept: float = 0.8, int_time: float = 1.2, max_steps: int = 256,
            init: dict | None = None, adapt_mass: bool = True):
    if n_samples < 1 or warmup < 0:
        raise ModelError("need n_samples >= 1 and warmup >= 0")
    if not 0.05 < target_accept < 0.99:
        raise ModelError("target_accept must be between 0.05 and 0.99")
    rng = random.Random(seed)
    tr = model.initial_trace(rng) if init is None else model.replay(rng, init)[0]
    if tr is None:
        raise ModelError("invalid initial values")
    order = list(tr.latents)
    if not order:
        raise ModelError("model has no latent variables to infer")
    for n in order:
        d = tr.sites[n].dist
        if d.discrete:
            raise ModelError(f"latent {n!r} is discrete ({d.name}); HMC needs continuous latents "
                             "(use run_mh or exact enumeration)")
    pot = Potential(model, order)
    q = [tr.sites[n].dist.unconstrain(tr.sites[n].value) for n in order]
    U, g = pot(q)
    if g is None:
        raise ModelError("initial point has non-finite potential or gradient")
    dim = len(q)
    minv = [1.0] * dim
    eps = _find_eps(pot, q, U, g, minv, rng, 0.1 if dim > 1 else 0.5)
    da = _DualAveraging(eps, target_accept)

    init_buf, wins, term = _windows(warmup)
    win_ends = {e: i for i, (s, e) in enumerate(wins)}
    welford = _Welford(dim)
    rows, dets, lps, stats = [], [], [], []
    divergences = 0
    total_steps = 0

    for it in range(warmup + n_samples):
        in_warm = it < warmup
        cur_eps = da.eps if in_warm else eps
        steps = max(1, min(max_steps, int(round(int_time / cur_eps * rng.uniform(0.8, 1.2)))))
        p = [rng.gauss(0, 1) / math.sqrt(m) for m in minv]
        H0 = U + 0.5 * sum(m * x * x for m, x in zip(minv, p))
        res = _leapfrog(pot, q, p, g, cur_eps, minv, steps)
        total_steps += steps
        if res is None:
            accept_prob, diverged = 0.0, True
        else:
            q1, p1, U1, g1 = res
            H1 = U1 + 0.5 * sum(m * x * x for m, x in zip(minv, p1))
            dH = H0 - H1
            diverged = (not math.isfinite(dH)) or -dH > DIVERGENCE_THRESHOLD
            accept_prob = 0.0 if diverged else min(1.0, math.exp(min(dH, 0.0)))
        if not diverged and rng.random() < accept_prob:
            q, U, g = q1, U1, g1
        if diverged and not in_warm:
            divergences += 1
        if in_warm:
            da.update(accept_prob)
            if adapt_mass and wins and wins[0][0] <= it < wins[-1][1]:
                welford.add(q)
            if adapt_mass and it + 1 in win_ends:
                n = welford.n
                var = welford.variance()
                minv = [(n / (n + 5.0)) * v + 1e-3 * (5.0 / (n + 5.0)) for v in var]
                welford = _Welford(dim)
                U, g = pot(q)
                eps = _find_eps(pot, q, U, g, minv, rng, da.eps)
                da.restart(eps)
            if it + 1 == warmup:
                eps = da.final() if da.m > 1 else da.eps
        else:
            stats.append(accept_prob)
            vals, det = _constrain_all(model, order, q)
            rows.append(vals)
            dets.append(det)
            lps.append(-U)
    if warmup == 0:
        eps = da.eps
    return assemble("hmc", seed, rows, dets, lps, sum(stats) / len(stats),
                    {"step_size": eps, "mass_diag_inv": minv, "divergences": divergences,
                     "warmup": warmup, "grad_evals": total_steps})


def _constrain_all(model, order, q):
    """Constrained values at unconstrained q.  Dist parameters can depend on earlier latents, so
    re-run the model with a float GradContext to get each site's actual dist."""
    ctx = GradContext(order, list(q))
    model._run(ctx)
    return ({n: float(ad.value(ctx.trace.sites[n].value)) for n in order},
            dict(ctx.trace.deterministics))
