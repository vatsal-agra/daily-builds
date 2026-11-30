"""Model execution: traces and the handlers ("contexts") that interpret a model program.

A model is a Python function ``fn(m, **data)``.  It calls

    m.sample(name, dist)            -> a latent random variable
    m.observe(name, dist, value)    -> conditions the model on data
    m.factor(name, logp)            -> adds an arbitrary log-density term
    m.deterministic(name, value)    -> records a derived quantity in the output

Different contexts give those calls different meanings (draw from the prior, replay a
stored value, read a value from an unconstrained vector and differentiate, ...).
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

from . import ad
from .ad import value
from .dists import Dist, DistError


class ModelError(Exception):
    pass


@dataclass
class Site:
    name: str
    dist: Dist
    value: float
    logp: float
    observed: bool = False


@dataclass
class Trace:
    sites: dict = field(default_factory=dict)         # name -> Site (insertion = execution order)
    deterministics: dict = field(default_factory=dict)
    factors: dict = field(default_factory=dict)
    ret: object = None

    @property
    def latents(self):
        return {n: s for n, s in self.sites.items() if not s.observed}

    def latent_values(self) -> dict:
        return {n: s.value for n, s in self.sites.items() if not s.observed}

    @property
    def log_prior(self) -> float:
        return sum(s.logp for s in self.sites.values() if not s.observed)

    @property
    def log_lik(self) -> float:
        return sum(s.logp for s in self.sites.values() if s.observed) + sum(self.factors.values())

    @property
    def log_joint(self) -> float:
        return self.log_prior + self.log_lik


class Context:
    """Base handler.  Subclasses implement ``_latent``."""

    def __init__(self):
        self.trace = Trace()

    def _check_name(self, name):
        if not isinstance(name, str) or not name:
            raise ModelError(f"site name must be a non-empty string, got {name!r}")
        if name in self.trace.sites or name in self.trace.factors or name in self.trace.deterministics:
            raise ModelError(f"duplicate site name {name!r} (each sample/observe/factor needs a unique name)")

    def _check_dist(self, name, dist):
        if not isinstance(dist, Dist):
            raise ModelError(f"site {name!r}: expected a distribution, got {type(dist).__name__}")

    def sample(self, name, dist, obs=None):
        if obs is not None:
            return self.observe(name, dist, obs)
        self._check_name(name)
        self._check_dist(name, dist)
        v, lp = self._latent(name, dist)
        self.trace.sites[name] = Site(name, dist, v, lp, False)
        return v

    def observe(self, name, dist, val):
        self._check_name(name)
        self._check_dist(name, dist)
        if isinstance(val, bool):
            val = int(val)
        if isinstance(val, ad.Var) or not isinstance(val, (int, float)):
            raise ModelError(f"site {name!r}: observed value must be a plain number, got {val!r}")
        lp = dist.log_prob(val)
        self.trace.sites[name] = Site(name, dist, val, lp, True)
        return val

    def factor(self, name, logp):
        self._check_name(name)
        self.trace.factors[name] = logp

    def deterministic(self, name, val):
        self._check_name(name)
        self.trace.deterministics[name] = value(val)
        return val

    def _latent(self, name, dist):
        raise NotImplementedError


class PriorContext(Context):
    """Draw every latent from its prior (forward simulation)."""

    def __init__(self, rng):
        super().__init__()
        self.rng = rng

    def _latent(self, name, dist):
        v = dist.sample(self.rng)
        return v, dist.log_prob(v)


class ReplayContext(Context):
    """Re-execute with stored values; ``resample`` names are redrawn from their prior.

    Used by Metropolis-Hastings.  Records which sites were *fresh* (not present in the
    stored values, or no longer in the support of their new distribution).
    """

    def __init__(self, rng, values: dict, resample=()):
        super().__init__()
        self.rng, self.values, self.resample = rng, values, set(resample)
        self.fresh = set()

    def _latent(self, name, dist):
        if name in self.values and name not in self.resample:
            v = self.values[name]
            if dist.in_support(v):
                return v, dist.log_prob(v)
        v = dist.sample(self.rng)
        if name not in self.resample:
            self.fresh.add(name)
        return v, dist.log_prob(v)


class GradContext(Context):
    """Latents are read from an unconstrained vector; everything is differentiable.

    ``self.potential`` accumulates log joint + log|Jacobian| as an ad.Var.
    """

    def __init__(self, order, q):
        super().__init__()
        self.order = order      # list of latent names expected, in order
        self.q = q              # list of ad.Var (or floats), aligned with order
        self.index = {n: i for i, n in enumerate(order)}
        self.total = 0.0
        self.seen = 0

    def _latent(self, name, dist):
        if dist.discrete:
            raise ModelError(f"site {name!r} is discrete ({dist.name}); HMC needs continuous latents")
        i = self.index.get(name)
        if i is None:
            raise ModelError(f"latent site {name!r} appeared that was not in the initial trace; "
                             "HMC requires a fixed set of latent variables")
        x, logdet = dist.constrain(self.q[i])
        lp = dist.log_prob(x)
        self.total = self.total + lp + logdet
        self.seen += 1
        return x, lp

    def observe(self, name, dist, val):
        super().observe(name, dist, val)
        self.total = self.total + self.trace.sites[name].logp
        return val

    def factor(self, name, logp):
        super().factor(name, logp)
        self.total = self.total + logp


class Model:
    """A model program plus its (fixed) data."""

    def __init__(self, fn, **data):
        if not callable(fn):
            raise ModelError("Model needs a callable model function")
        self.fn, self.data = fn, data

    def _run(self, ctx):
        ctx.trace.ret = self.fn(ctx, **self.data)
        return ctx.trace

    def prior_trace(self, rng) -> Trace:
        return self._run(PriorContext(rng))

    def initial_trace(self, rng, tries=200) -> Trace:
        """A prior draw with finite log joint (retries a bounded number of times)."""
        last = None
        for _ in range(tries):
            try:
                tr = self.prior_trace(rng)
            except DistError as e:
                last = e
                continue
            if math.isfinite(tr.log_joint):
                return tr
        raise ModelError("could not find an initial state with finite log-probability"
                         + (f" (last error: {last})" if last else ""))

    def replay(self, rng, values, resample=()):
        """Returns (trace, fresh_names) or (None, None) if the program hit an invalid distribution."""
        ctx = ReplayContext(rng, values, resample)
        try:
            tr = self._run(ctx)
        except (DistError, ArithmeticError, ValueError):
            return None, None
        return tr, ctx.fresh

    def predictive(self, rng, latents: dict):
        """Run with latents fixed and *observed sites redrawn* — posterior predictive draw."""
        ctx = _PredictiveContext(rng, latents)
        self._run(ctx)
        return {n: s.value for n, s in ctx.trace.sites.items() if s.observed}


class _PredictiveContext(ReplayContext):
    def __init__(self, rng, values):
        super().__init__(rng, values)

    def observe(self, name, dist, val):
        self._check_name(name)
        self._check_dist(name, dist)
        v = dist.sample(self.rng)
        self.trace.sites[name] = Site(name, dist, v, dist.log_prob(v), True)
        return v
