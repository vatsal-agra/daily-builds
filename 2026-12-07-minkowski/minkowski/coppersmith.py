"""Coppersmith / Howgrave-Graham small roots.

Given monic f(x) of degree d and a modulus N, find every integer x0 with |x0| <= X and
f(x0) = 0 (mod b) for a divisor b >= N^beta of N (beta = 1 means mod N itself).  The
guaranteed bound is X < N^(beta^2/d).  A lattice of polynomials
    x^j N^(m-i) f(x)^i  (0<=i<m, 0<=j<d)   and   x^i f(x)^m  (0<=i<t)
evaluated at xX is LLL-reduced; short vectors become integer polynomials sharing the
roots, which are then extracted exactly (no floating point anywhere).
"""
import math
from fractions import Fraction
from math import gcd
from .lll import lll
from .numtheory import modinv, iroot
from .polyroots import integer_roots, peval, trim


def poly_mul(a, b):
    r = [0] * (len(a) + len(b) - 1)
    for i, x in enumerate(a):
        if x:
            for j, y in enumerate(b):
                r[i + j] += x * y
    return r


def poly_pow(a, e):
    r = [1]
    for _ in range(e):
        r = poly_mul(r, a)
    return r


def make_monic(f, N):
    f = list(f)
    while f and f[-1] % N == 0:
        f.pop()
    if len(f) < 2:
        raise ValueError("polynomial must have degree >= 1 modulo N")
    inv = modinv(f[-1], N)
    return [c * inv % N for c in f]


def build_lattice(f, N, X, m, t):
    """Rows = coefficient vectors of g(xX).  Returns the integer matrix."""
    d = len(f) - 1
    dim = d * m + t
    polys = []
    fp = [poly_pow(f, i) for i in range(m + 1)]
    for i in range(m):
        for j in range(d):
            polys.append([0] * j + [c * N ** (m - i) for c in fp[i]])
    for i in range(t):
        polys.append([0] * i + fp[m])
    rows = []
    for g in polys:
        g = g + [0] * (dim - len(g))
        rows.append([c * X ** k for k, c in enumerate(g)])
    return rows


def small_roots(f, N, X, beta=1.0, m=None, t=None, max_m=12, delta=Fraction(99, 100),
                min_divisor_check=True):
    """Return sorted list of x0 in [-X, X] with gcd(f(x0), N) >= N^beta-ish divisor.

    For beta == 1 a root satisfies f(x0) = 0 mod N (verified exactly).  For beta < 1 a
    root is accepted if gcd(f(x0), N) is a non-trivial divisor of N that is >= N^beta.
    If m is None the smallest m for which the lattice yields a verified root is used.
    """
    f = make_monic(f, N)
    d = len(f) - 1
    if X < 1:
        raise ValueError("X must be >= 1")
    tries = [m] if m else range(1, max_m + 1)
    for mm in tries:
        tt = t if t is not None else (int(d * mm * (1 / beta - 1)) if beta < 1 else 0)
        rows = build_lattice(f, N, X, mm, tt)
        R, _, _ = lll(rows, delta, want_transform=False)
        found = set()
        for v in R:
            h = []
            for k, c in enumerate(v):
                q, r = divmod(c, X ** k)
                assert r == 0
                h.append(q)
            h = trim(h)
            if len(h) < 2 or all(c == 0 for c in h):
                continue
            for x0 in integer_roots(h, -X, X):
                if _accept(f, N, x0, beta):
                    found.add(x0)
        if found:
            return sorted(found)
    return []


def _accept(f, N, x0, beta):
    val = peval(f, x0)
    if beta >= 1:
        return val % N == 0
    g = gcd(val, N)
    return 1 < g < N and g >= N ** beta - 1 or (1 < g < N and g.bit_length() >= int(beta * N.bit_length()))


def recover_stereotyped(N, e, c, known_prefix, unknown_bits, **kw):
    """RSA with a known high part: message = known_prefix * 2^k + x, x < 2^k, c = msg^e mod N."""
    shift = 1 << unknown_bits
    base = known_prefix * shift
    f = poly_pow([base, 1], e)
    f[0] -= c
    roots = small_roots([x % N for x in f], N, shift - 1, beta=1.0, **kw)
    return [base + x for x in roots if x >= 0 and pow(base + x, e, N) == c % N]


def recover_factor_from_high_bits(N, p_high, unknown_bits, **kw):
    """N = p*q with p's top bits known: p = p_high * 2^k + x.  Returns p or None."""
    shift = 1 << unknown_bits
    base = p_high * shift
    roots = small_roots([base, 1], N, shift - 1, beta=0.5, **kw)
    for x in roots:
        p = base + x
        if 1 < p < N and N % p == 0:
            return p
    g = None
    for x in roots:
        g = gcd(base + x, N)
        if 1 < g < N:
            return g
    return None
