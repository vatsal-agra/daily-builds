"""Reverse-mode automatic differentiation on scalars.

``Var`` wraps a float and records how it was computed.  All math helpers in this
module accept plain floats *or* Vars, so a function written once with them (such
as a distribution's log_prob) works for both sampling and gradient-based inference.
"""
from __future__ import annotations

import itertools
import math

_counter = itertools.count()


class Var:
    __slots__ = ("v", "parents", "id", "g")

    def __init__(self, v: float, parents=()):
        self.v = float(v)
        self.parents = parents  # tuple of (Var, local_derivative)
        self.id = next(_counter)
        self.g = 0.0

    # --- arithmetic -------------------------------------------------------
    def __add__(self, o):
        if isinstance(o, Var):
            return Var(self.v + o.v, ((self, 1.0), (o, 1.0)))
        return Var(self.v + o, ((self, 1.0),))

    __radd__ = __add__

    def __sub__(self, o):
        if isinstance(o, Var):
            return Var(self.v - o.v, ((self, 1.0), (o, -1.0)))
        return Var(self.v - o, ((self, 1.0),))

    def __rsub__(self, o):
        return Var(o - self.v, ((self, -1.0),))

    def __mul__(self, o):
        if isinstance(o, Var):
            return Var(self.v * o.v, ((self, o.v), (o, self.v)))
        return Var(self.v * o, ((self, o),))

    __rmul__ = __mul__

    def __truediv__(self, o):
        if isinstance(o, Var):
            return Var(self.v / o.v, ((self, 1.0 / o.v), (o, -self.v / (o.v * o.v))))
        return Var(self.v / o, ((self, 1.0 / o),))

    def __rtruediv__(self, o):
        return Var(o / self.v, ((self, -o / (self.v * self.v)),))

    def __neg__(self):
        return Var(-self.v, ((self, -1.0),))

    def __pos__(self):
        return self

    def __pow__(self, p):
        if isinstance(p, Var):
            val = self.v ** p.v
            return Var(val, ((self, p.v * self.v ** (p.v - 1.0)),
                             (p, val * math.log(self.v))))
        return Var(self.v ** p, ((self, p * self.v ** (p - 1.0)),))

    def __rpow__(self, b):
        val = b ** self.v
        return Var(val, ((self, val * math.log(b)),))

    # --- comparisons act on values ---------------------------------------
    def __lt__(self, o): return self.v < value(o)
    def __le__(self, o): return self.v <= value(o)
    def __gt__(self, o): return self.v > value(o)
    def __ge__(self, o): return self.v >= value(o)

    def __abs__(self):
        return abs_(self)

    # NOTE: deliberately no __float__: ``math.exp(var)`` must raise TypeError instead of silently
    # dropping the gradient.  Use posterior.ad.exp / log / ... inside models.

    def __eq__(self, o):
        return self.v == value(o)

    def __ne__(self, o):
        return self.v != value(o)

    __hash__ = object.__hash__

    def __repr__(self):
        return f"Var({self.v!r})"


def value(x) -> float:
    return x.v if isinstance(x, Var) else x


def backward(out: Var) -> None:
    """Accumulate d(out)/d(node) into ``node.g`` for every node reachable from out."""
    seen = {out.id: out}
    stack = [out]
    while stack:
        n = stack.pop()
        for p, _ in n.parents:
            if p.id not in seen:
                seen[p.id] = p
                stack.append(p)
    for n in seen.values():
        n.g = 0.0
    out.g = 1.0
    for n in sorted(seen.values(), key=lambda t: -t.id):
        if n.g != 0.0:
            for p, d in n.parents:
                p.g += n.g * d


def value_and_grad(f, xs):
    """Evaluate scalar ``f(*vars)`` at floats ``xs``; return (value, [df/dx_i])."""
    leaves = [Var(x) for x in xs]
    out = f(*leaves)
    if not isinstance(out, Var):
        return float(out), [0.0] * len(xs)
    backward(out)
    return out.v, [l.g for l in leaves]


# --- differentiable elementary functions ------------------------------------

def _unary(x, val, d):
    return Var(val, ((x, d),)) if isinstance(x, Var) else val


def log(x):
    xv = value(x)
    if xv <= 0.0:
        return -math.inf  # outside the domain: log-density treated as impossible
    return _unary(x, math.log(xv), 1.0 / xv)


def exp(x):
    xv = value(x)
    e = math.exp(xv) if xv < 709.0 else math.inf
    return _unary(x, e, e)


def log1p(x):
    xv = value(x)
    if xv <= -1.0:
        return -math.inf
    return _unary(x, math.log1p(xv), 1.0 / (1.0 + xv))


def sqrt(x):
    xv = value(x)
    s = math.sqrt(xv)
    return _unary(x, s, 0.5 / s if s > 0 else math.inf)


def sin(x):
    xv = value(x)
    return _unary(x, math.sin(xv), math.cos(xv))


def cos(x):
    xv = value(x)
    return _unary(x, math.cos(xv), -math.sin(xv))


def tanh(x):
    t = math.tanh(value(x))
    return _unary(x, t, 1.0 - t * t)


def abs_(x):
    xv = value(x)
    return _unary(x, abs(xv), 1.0 if xv >= 0 else -1.0)


def sigmoid(x):
    xv = value(x)
    s = 1.0 / (1.0 + math.exp(-xv)) if xv >= 0 else math.exp(xv) / (1.0 + math.exp(xv))
    return _unary(x, s, s * (1.0 - s))


def softplus(x):
    """log(1 + exp(x)), stable."""
    xv = value(x)
    val = max(xv, 0.0) + math.log1p(math.exp(-abs(xv)))
    return _unary(x, val, 1.0 / (1.0 + math.exp(-xv)) if xv >= -700 else 0.0)


def log_sigmoid(x):
    return -softplus(-x)


def digamma(xv: float) -> float:
    """Digamma for float x > 0 (recurrence + asymptotic series)."""
    r = 0.0
    while xv < 6.0:
        r -= 1.0 / xv
        xv += 1.0
    f = 1.0 / (xv * xv)
    return r + math.log(xv) - 0.5 / xv - f * (1.0 / 12 - f * (1.0 / 120 - f * (1.0 / 252 - f * (1.0 / 240 - f / 132))))


def lgamma(x):
    xv = value(x)
    return _unary(x, math.lgamma(xv), digamma(xv))


def logsumexp(xs):
    """Differentiable log-sum-exp of a list of floats/Vars."""
    vals = [value(x) for x in xs]
    m = max(vals)
    if m == -math.inf:
        return -math.inf
    total = 0.0
    ws = []
    for v in vals:
        w = math.exp(v - m)
        ws.append(w)
        total += w
    out = m + math.log(total)
    parents = tuple((x, w / total) for x, w in zip(xs, ws) if isinstance(x, Var))
    return Var(out, parents) if parents else out
