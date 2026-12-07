"""Exact integer-root finding for integer polynomials with huge coefficients.

Coefficients are low->high.  Uses derivative recursion to cut the line into cells on
which the polynomial is monotone, then integer bisection inside each cell — no floats.
"""


def peval(p, x):
    r = 0
    for c in reversed(p):
        r = r * x + c
    return r


def deriv(p):
    return [i * c for i, c in enumerate(p)][1:] or [0]


def trim(p):
    p = list(p)
    while len(p) > 1 and p[-1] == 0:
        p.pop()
    return p


def _sgn(v):
    return (v > 0) - (v < 0)


def _breakpoints(p, lo, hi):
    p = trim(p)
    if len(p) <= 1:
        return [lo, hi]
    dp = deriv(p)
    base = _breakpoints(dp, lo, hi)
    pts = set(base)
    for a, b in zip(base, base[1:]):
        sa, sb = _sgn(peval(dp, a)), _sgn(peval(dp, b))
        if sa * sb < 0 and b - a > 1:
            l, h = a, b      # dp is monotone on [a,b]; bracket the real root by integers
            while h - l > 1:
                m = (l + h) // 2
                sm = _sgn(peval(dp, m))
                if sm == 0:
                    l = h = m
                    break
                if sm == sa:
                    l = m
                else:
                    h = m
            pts.add(l)
            pts.add(h)
    return sorted(pts)


def integer_roots(p, lo, hi):
    """All integer x in [lo, hi] with p(x) == 0 (p must not be the zero polynomial)."""
    p = trim(p)
    if lo > hi:
        return []
    if len(p) == 1:
        if p[0] == 0:
            raise ValueError("zero polynomial")
        return []
    pts = _breakpoints(p, lo, hi)
    roots = set()
    for x in pts:
        if peval(p, x) == 0:
            roots.add(x)
    for a, b in zip(pts, pts[1:]):
        sa, sb = _sgn(peval(p, a)), _sgn(peval(p, b))
        if sa * sb < 0:
            l, h = a, b
            while h - l > 1:
                m = (l + h) // 2
                sm = _sgn(peval(p, m))
                if sm == 0:
                    roots.add(m)
                    break
                if sm == sa:
                    l = m
                else:
                    h = m
    return sorted(roots)
