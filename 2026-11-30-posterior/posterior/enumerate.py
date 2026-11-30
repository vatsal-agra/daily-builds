"""Exact inference by enumerating every execution of a finite discrete model.

The model is run repeatedly under a *script* of choices.  Whenever a latent site is reached
that is beyond the script, its (finite) support is branched over depth-first.  Each complete
execution contributes weight exp(log joint).  The result is the exact posterior and exact
evidence — used as ground truth for the sampling engines.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

from . import ad
from .dists import DistError
from .runtime import Context, Model, ModelError


class _Branch(Exception):
    def __init__(self, support):
        self.support = support


class _ScriptContext(Context):
    def __init__(self, script):
        super().__init__()
        self.script = script
        self.pos = 0

    def _latent(self, name, dist):
        if not dist.discrete:
            raise ModelError(f"latent {name!r} is continuous ({dist.name}); exact enumeration needs a "
                             "model whose latents are all finite discrete")
        if self.pos < len(self.script):
            v = self.script[self.pos]
            self.pos += 1
            return v, dist.log_prob(v)
        try:
            support = dist.enumerate_support()
        except DistError as e:
            raise ModelError(f"latent {name!r}: {e}") from e
        raise _Branch(support)


@dataclass
class Execution:
    values: dict
    log_joint: float
    deterministics: dict
    prob: float = 0.0       # posterior probability


class Enumeration:
    def __init__(self, executions, log_evidence):
        self.executions = executions
        self.log_evidence = log_evidence

    def marginal(self, name):
        """{value: probability} for a latent or deterministic; probabilities sum to P(site exists)."""
        out = {}
        for e in self.executions:
            src = e.values if name in e.values else e.deterministics
            if name in src:
                out[src[name]] = out.get(src[name], 0.0) + e.prob
        if not out:
            raise KeyError(f"no such variable {name!r}")
        return dict(sorted(out.items()))

    def mean(self, name):
        m = self.marginal(name)
        z = sum(m.values())
        return sum(k * v for k, v in m.items()) / z

    def expect(self, fn):
        return sum(e.prob * fn(e.values) for e in self.executions)

    def names(self):
        seen = []
        for e in self.executions:
            for k in list(e.values) + list(e.deterministics):
                if k not in seen:
                    seen.append(k)
        return seen


def enumerate_posterior(model: Model, max_executions: int = 200_000) -> Enumeration:
    stack = [[]]
    done = []
    runs = 0
    while stack:
        script = stack.pop()
        runs += 1
        if runs > max_executions:
            raise ModelError(f"more than {max_executions} executions to enumerate; the model is too large "
                             "for exact inference (raise max_executions or use sampling)")
        ctx = _ScriptContext(script)
        try:
            tr = model._run(ctx)
        except DistError as e:
            raise ModelError(f"cannot enumerate: {e}") from e
        except _Branch as b:
            for v in reversed(b.support):
                stack.append(script + [v])
            continue
        lj = tr.log_joint
        if lj > -math.inf:
            done.append(Execution(tr.latent_values(), lj, dict(tr.deterministics)))
    if not done:
        raise ModelError("every execution has zero probability under the observed data")
    logz = ad.logsumexp([e.log_joint for e in done])
    for e in done:
        e.prob = math.exp(e.log_joint - logz)
    return Enumeration(done, logz)
