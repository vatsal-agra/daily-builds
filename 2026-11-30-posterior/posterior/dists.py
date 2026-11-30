"""Probability distributions.

Every ``log_prob`` is written with :mod:`posterior.ad` operations so the same code
evaluates on plain floats (sampling, MH) and on autodiff ``Var`` (HMC gradients).

Each distribution also describes its *support*, which HMC uses to build a smooth
bijection between the constrained value and an unconstrained real number.
"""
from __future__ import annotations

import math
import random

from . import ad
from .ad import value

LOG_SQRT_2PI = 0.5 * math.log(2.0 * math.pi)


class DistError(ValueError):
    pass


class Dist:
    discrete = False
    kind = "real"          # real | positive | unit | interval | discrete
    name = "Dist"

    def params(self):
        return ()

    def log_prob(self, x):
        raise NotImplementedError

    def sample(self, rng: random.Random):
        raise NotImplementedError

    def in_support(self, x) -> bool:
        return True

    def bounds(self):
        return (0.0, 1.0)

    def enumerate_support(self):
        raise DistError(f"{self.name} has no finite support to enumerate")

    # unconstrained <-> constrained -----------------------------------------
    def unconstrain(self, x):
        k = self.kind
        if k == "real":
            return x
        if k == "positive":
            return math.log(max(x, 1e-300))
        if k == "unit":
            x = min(max(x, 1e-16), 1.0 - 1e-16)   # boundary values would map to +-inf
            return math.log(x) - math.log1p(-x)
        if k == "interval":
            a, b = (value(t) for t in self.bounds())
            y = min(max((x - a) / (b - a), 1e-16), 1.0 - 1e-16)
            return math.log(y) - math.log1p(-y)
        raise DistError(f"{self.name} is discrete: no unconstrained transform")

    def constrain(self, u):
        """Return (x, log|dx/du|) with ad-aware ops."""
        k = self.kind
        if k == "real":
            return u, 0.0
        if k == "positive":
            return ad.exp(u), u
        if k == "unit":
            return ad.sigmoid(u), ad.log_sigmoid(u) + ad.log_sigmoid(-u)
        if k == "interval":
            a, b = self.bounds()
            w = b - a
            s = ad.sigmoid(u)
            return a + w * s, ad.log(w) + ad.log_sigmoid(u) + ad.log_sigmoid(-u)
        raise DistError(f"{self.name} is discrete: cannot be sampled by HMC")

    def __repr__(self):
        return f"{self.name}({', '.join(repr(value(p)) for p in self.params())})"


def _need_pos(name, **kw):
    for k, v in kw.items():
        if not value(v) > 0 or math.isnan(value(v)):
            raise DistError(f"{name}: {k} must be > 0, got {value(v)!r}")


class Normal(Dist):
    name = "Normal"

    def __init__(self, mu, sigma):
        _need_pos("Normal", sigma=sigma)
        self.mu, self.sigma = mu, sigma

    def params(self): return (self.mu, self.sigma)

    def log_prob(self, x):
        z = (x - self.mu) / self.sigma
        return -0.5 * z * z - ad.log(self.sigma) - LOG_SQRT_2PI

    def sample(self, rng):
        return rng.gauss(value(self.mu), value(self.sigma))


class HalfNormal(Dist):
    name = "HalfNormal"
    kind = "positive"

    def __init__(self, sigma):
        _need_pos("HalfNormal", sigma=sigma)
        self.sigma = sigma

    def params(self): return (self.sigma,)

    def in_support(self, x): return value(x) >= 0

    def log_prob(self, x):
        if value(x) < 0:
            return -math.inf
        z = x / self.sigma
        return -0.5 * z * z - ad.log(self.sigma) - LOG_SQRT_2PI + math.log(2.0)

    def sample(self, rng):
        return abs(rng.gauss(0.0, value(self.sigma)))


class Cauchy(Dist):
    name = "Cauchy"

    def __init__(self, loc, scale):
        _need_pos("Cauchy", scale=scale)
        self.loc, self.scale = loc, scale

    def params(self): return (self.loc, self.scale)

    def log_prob(self, x):
        z = (x - self.loc) / self.scale
        return -math.log(math.pi) - ad.log(self.scale) - ad.log1p(z * z)

    def sample(self, rng):
        return value(self.loc) + value(self.scale) * math.tan(math.pi * (rng.random() - 0.5))


class HalfCauchy(Dist):
    name = "HalfCauchy"
    kind = "positive"

    def __init__(self, scale):
        _need_pos("HalfCauchy", scale=scale)
        self.scale = scale

    def params(self): return (self.scale,)

    def in_support(self, x): return value(x) >= 0

    def log_prob(self, x):
        if value(x) < 0:
            return -math.inf
        z = x / self.scale
        return math.log(2.0 / math.pi) - ad.log(self.scale) - ad.log1p(z * z)

    def sample(self, rng):
        return abs(value(self.scale) * math.tan(math.pi * (rng.random() - 0.5)))


class StudentT(Dist):
    name = "StudentT"

    def __init__(self, df, loc=0.0, scale=1.0):
        _need_pos("StudentT", df=df, scale=scale)
        self.df, self.loc, self.scale = df, loc, scale

    def params(self): return (self.df, self.loc, self.scale)

    def log_prob(self, x):
        nu = self.df
        z = (x - self.loc) / self.scale
        return (ad.lgamma((nu + 1.0) * 0.5) - ad.lgamma(nu * 0.5)
                - 0.5 * ad.log(nu * math.pi) - ad.log(self.scale)
                - (nu + 1.0) * 0.5 * ad.log1p(z * z / nu))

    def sample(self, rng):
        nu = value(self.df)
        z = rng.gauss(0, 1)
        chi = rng.gammavariate(nu / 2.0, 2.0)
        return value(self.loc) + value(self.scale) * z / math.sqrt(chi / nu)


class LogNormal(Dist):
    name = "LogNormal"
    kind = "positive"

    def __init__(self, mu, sigma):
        _need_pos("LogNormal", sigma=sigma)
        self.mu, self.sigma = mu, sigma

    def params(self): return (self.mu, self.sigma)

    def in_support(self, x): return value(x) > 0

    def log_prob(self, x):
        if value(x) <= 0:
            return -math.inf
        lx = ad.log(x)
        z = (lx - self.mu) / self.sigma
        return -0.5 * z * z - ad.log(self.sigma) - LOG_SQRT_2PI - lx

    def sample(self, rng):
        return math.exp(rng.gauss(value(self.mu), value(self.sigma)))


class Uniform(Dist):
    name = "Uniform"
    kind = "interval"

    def __init__(self, low, high):
        if not value(high) > value(low):
            raise DistError(f"Uniform: need high > low, got ({value(low)!r}, {value(high)!r})")
        self.low, self.high = low, high

    def params(self): return (self.low, self.high)
    def bounds(self): return (self.low, self.high)

    def in_support(self, x): return value(self.low) <= value(x) <= value(self.high)

    def log_prob(self, x):
        if not self.in_support(x):
            return -math.inf
        return -ad.log(self.high - self.low)

    def sample(self, rng):
        return rng.uniform(value(self.low), value(self.high))


class Beta(Dist):
    name = "Beta"
    kind = "unit"

    def __init__(self, a, b):
        _need_pos("Beta", a=a, b=b)
        self.a, self.b = a, b

    def params(self): return (self.a, self.b)

    def in_support(self, x): return 0.0 < value(x) < 1.0

    def log_prob(self, x):
        xv = value(x)
        if not 0.0 < xv < 1.0:
            return -math.inf
        return ((self.a - 1.0) * ad.log(x) + (self.b - 1.0) * ad.log1p(-x)
                + ad.lgamma(self.a + self.b) - ad.lgamma(self.a) - ad.lgamma(self.b))

    def sample(self, rng):
        x = rng.betavariate(value(self.a), value(self.b))
        return min(max(x, 1e-300), 1.0 - 1e-16)


class Gamma(Dist):
    """Gamma(shape, rate)."""
    name = "Gamma"
    kind = "positive"

    def __init__(self, shape, rate):
        _need_pos("Gamma", shape=shape, rate=rate)
        self.shape, self.rate = shape, rate

    def params(self): return (self.shape, self.rate)

    def in_support(self, x): return value(x) > 0

    def log_prob(self, x):
        if value(x) <= 0:
            return -math.inf
        return (self.shape * ad.log(self.rate) + (self.shape - 1.0) * ad.log(x)
                - self.rate * x - ad.lgamma(self.shape))

    def sample(self, rng):
        return rng.gammavariate(value(self.shape), 1.0 / value(self.rate))


class Exponential(Dist):
    name = "Exponential"
    kind = "positive"

    def __init__(self, rate):
        _need_pos("Exponential", rate=rate)
        self.rate = rate

    def params(self): return (self.rate,)

    def in_support(self, x): return value(x) >= 0

    def log_prob(self, x):
        if value(x) < 0:
            return -math.inf
        return ad.log(self.rate) - self.rate * x

    def sample(self, rng):
        return rng.expovariate(value(self.rate))


# ---------------------------------------------------------------- discrete --

class Bernoulli(Dist):
    name = "Bernoulli"
    discrete = True
    kind = "discrete"

    def __init__(self, p):
        if not 0.0 <= value(p) <= 1.0:
            raise DistError(f"Bernoulli: p must be in [0,1], got {value(p)!r}")
        self.p = p

    def params(self): return (self.p,)

    def in_support(self, x): return value(x) in (0, 1)

    def log_prob(self, x):
        xv = value(x)
        if xv == 1:
            return ad.log(self.p)
        if xv == 0:
            return ad.log1p(-self.p)
        return -math.inf

    def sample(self, rng):
        return 1 if rng.random() < value(self.p) else 0

    def enumerate_support(self): return [0, 1]


class Binomial(Dist):
    name = "Binomial"
    discrete = True
    kind = "discrete"

    def __init__(self, n, p):
        if int(n) != n or n < 0:
            raise DistError(f"Binomial: n must be a non-negative integer, got {n!r}")
        if not 0.0 <= value(p) <= 1.0:
            raise DistError(f"Binomial: p must be in [0,1], got {value(p)!r}")
        self.n, self.p = int(n), p

    def params(self): return (self.n, self.p)

    def in_support(self, x):
        return float(value(x)).is_integer() and 0 <= value(x) <= self.n

    def log_prob(self, x):
        if not self.in_support(x):
            return -math.inf
        k, n = int(value(x)), self.n
        lc = math.lgamma(n + 1) - math.lgamma(k + 1) - math.lgamma(n - k + 1)
        pv = value(self.p)
        if pv == 0.0:
            return 0.0 if k == 0 else -math.inf
        if pv == 1.0:
            return 0.0 if k == n else -math.inf
        return lc + k * ad.log(self.p) + (n - k) * ad.log1p(-self.p)

    def sample(self, rng):
        p = value(self.p)
        if self.n <= 64:
            return sum(1 for _ in range(self.n) if rng.random() < p)
        return _binomial_split(rng, self.n, p)

    def enumerate_support(self): return list(range(self.n + 1))


def _binomial_split(rng, n, p):
    """Exact Binomial(n, p) draw by Beta order-statistic splitting (Knuth); no underflow for large n."""
    k = 0
    while n > 32:
        if p <= 0.0:
            return k
        if p >= 1.0:
            return k + n
        a = 1 + n // 2
        b = n + 1 - a
        x = rng.betavariate(a, b)
        if x >= p:
            n, p = a - 1, p / x
        else:
            k, n, p = k + a, b - 1, (p - x) / (1.0 - x)
    return k + sum(1 for _ in range(n) if rng.random() < p)


class Poisson(Dist):
    name = "Poisson"
    discrete = True
    kind = "discrete"

    def __init__(self, rate):
        _need_pos("Poisson", rate=rate)
        self.rate = rate

    def params(self): return (self.rate,)

    def in_support(self, x): return float(value(x)).is_integer() and value(x) >= 0

    def log_prob(self, x):
        if not self.in_support(x):
            return -math.inf
        k = int(value(x))
        return k * ad.log(self.rate) - self.rate - math.lgamma(k + 1)

    def sample(self, rng):
        lam = value(self.rate)
        if lam < 30:
            L, k, p = math.exp(-lam), 0, 1.0
            while True:
                p *= rng.random()
                if p <= L:
                    return k
                k += 1
        # Hormann's PTRS transformed rejection
        slam = math.sqrt(lam)
        loglam = math.log(lam)
        b = 0.931 + 2.53 * slam
        a = -0.059 + 0.02483 * b
        invalpha = 1.1239 + 1.1328 / (b - 3.4)
        vr = 0.9277 - 3.6224 / (b - 2)
        while True:
            u = rng.random() - 0.5
            v = rng.random()
            us = 0.5 - abs(u)
            k = math.floor((2 * a / us + b) * u + lam + 0.43)
            if us >= 0.07 and v <= vr:
                return k
            if k < 0 or (us < 0.013 and v > us):
                continue
            if (math.log(v) + math.log(invalpha) - math.log(a / (us * us) + b)
                    <= -lam + k * loglam - math.lgamma(k + 1)):
                return k

    def enumerate_support(self):
        raise DistError("Poisson has infinite support: cannot enumerate")


class Categorical(Dist):
    name = "Categorical"
    discrete = True
    kind = "discrete"

    def __init__(self, probs):
        vals = [value(p) for p in probs]
        if not vals or any(v < 0 or math.isnan(v) for v in vals) or sum(vals) <= 0:
            raise DistError(f"Categorical: probs must be non-negative with positive sum, got {vals!r}")
        tot = sum(probs)          # may be an ad.Var: keeps the normalisation differentiable
        self.probs = [p / tot for p in probs]

    def params(self): return tuple(self.probs)

    def in_support(self, x):
        return float(value(x)).is_integer() and 0 <= value(x) < len(self.probs)

    def log_prob(self, x):
        if not self.in_support(x):
            return -math.inf
        return ad.log(self.probs[int(value(x))])

    def sample(self, rng):
        u, c = rng.random(), 0.0
        for i, p in enumerate(self.probs):
            c += value(p)
            if u < c:
                return i
        return len(self.probs) - 1

    def enumerate_support(self): return list(range(len(self.probs)))


class UniformInt(Dist):
    """Uniform over the integers low..high inclusive."""
    name = "UniformInt"
    discrete = True
    kind = "discrete"

    def __init__(self, low, high):
        if int(low) != low or int(high) != high or high < low:
            raise DistError(f"UniformInt: need integers low <= high, got ({low!r}, {high!r})")
        self.low, self.high = int(low), int(high)

    def params(self): return (self.low, self.high)

    def in_support(self, x): return float(value(x)).is_integer() and self.low <= value(x) <= self.high

    def log_prob(self, x):
        return -math.log(self.high - self.low + 1) if self.in_support(x) else -math.inf

    def sample(self, rng): return rng.randint(self.low, self.high)

    def enumerate_support(self): return list(range(self.low, self.high + 1))


REGISTRY = {c.name: c for c in (Normal, HalfNormal, Cauchy, HalfCauchy, StudentT, LogNormal, Uniform,
                                Beta, Gamma, Exponential, Bernoulli, Binomial, Poisson, Categorical,
                                UniformInt)}
