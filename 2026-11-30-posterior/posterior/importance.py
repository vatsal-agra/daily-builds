"""Likelihood-weighted importance sampling with a log-evidence estimate, and posterior predictive checks."""
from __future__ import annotations

import math
import random
from dataclasses import dataclass

from . import ad
from .runtime import Model, ModelError


@dataclass
class ImportanceResult:
    values: list        # list of dict latent -> value
    log_w: list         # log likelihood weight of each draw
    log_evidence: float
    log_evidence_se: float
    ess: float

    def _norm(self):
        z = ad.logsumexp(self.log_w)
        return [math.exp(w - z) for w in self.log_w]

    def mean(self, name):
        ws = self._norm()
        num = den = 0.0
        for w, v in zip(ws, self.values):
            if name in v:
                num += w * v[name]
                den += w
        if den == 0:
            raise KeyError(f"no weighted draws contain {name!r}")
        return num / den

    def sd(self, name):
        mu = self.mean(name)
        ws = self._norm()
        num = den = 0.0
        for w, v in zip(ws, self.values):
            if name in v:
                num += w * (v[name] - mu) ** 2
                den += w
        return math.sqrt(num / den)


def importance_sample(model: Model, n: int = 20000, seed: int = 0) -> ImportanceResult:
    """Propose latents from the prior; weight by the likelihood (observed sites + factors)."""
    if n < 2:
        raise ModelError("need n >= 2 importance samples")
    rng = random.Random(seed)
    values, lws = [], []
    for _ in range(n):
        tr = model.prior_trace(rng)
        lw = tr.log_lik
        if math.isnan(lw):
            lw = -math.inf
        values.append(tr.latent_values())
        lws.append(lw)
    if all(w == -math.inf for w in lws):
        raise ModelError("every prior draw has zero likelihood; importance sampling cannot work here "
                         "(prior far from the data) — use MCMC")
    logz = ad.logsumexp(lws) - math.log(n)
    # Standard error of log Z-hat via the relative variance of the weights (delta method).
    m = max(lws)
    ew = [math.exp(w - m) for w in lws]
    mean_w = sum(ew) / n
    var_w = sum((x - mean_w) ** 2 for x in ew) / (n - 1)
    se = math.sqrt(var_w / n) / mean_w
    s1 = sum(ew)
    s2 = sum(x * x for x in ew)
    return ImportanceResult(values, lws, logz, se, s1 * s1 / s2)


def log_bayes_factor(a: ImportanceResult, b: ImportanceResult):
    """(log BF of a over b, combined standard error)."""
    return a.log_evidence - b.log_evidence, math.hypot(a.log_evidence_se, b.log_evidence_se)


def posterior_predictive(model: Model, chains, n: int = 500, seed: int = 0):
    """Replicate the observed sites from the model at posterior draws.

    Returns {site: [replicated values]} plus the observed values {site: value}.
    """
    rng = random.Random(seed)
    pool = []
    for c in chains:
        for i in range(len(c)):
            d = {k: v[i] for k, v in c.samples.items() if not math.isnan(v[i])}
            pool.append(d)
    if not pool:
        raise ModelError("no posterior draws to predict from")
    rep, observed = {}, {}
    ref = model.initial_trace(random.Random(seed))
    observed = {n_: s.value for n_, s in ref.sites.items() if s.observed}
    for _ in range(n):
        draw = pool[rng.randrange(len(pool))]
        for k, v in model.predictive(rng, draw).items():
            rep.setdefault(k, []).append(v)
    return rep, observed


def predictive_check(rep, observed, stat=None):
    """Bayesian p-value of a statistic of ALL observed values: P(T(y_rep) >= T(y_obs))."""
    stat = stat or (lambda ys: sum(ys) / len(ys))
    names = [k for k in observed if k in rep]
    if not names:
        raise ModelError("no observed sites to check")
    t_obs = stat([observed[k] for k in names])
    n = len(rep[names[0]])
    t_rep = [stat([rep[k][i] for k in names]) for i in range(n)]
    p = sum(1 for t in t_rep if t >= t_obs) / n
    return t_obs, t_rep, p
