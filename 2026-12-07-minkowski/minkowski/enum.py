"""Exact Schnorr-Euchner enumeration (SVP, CVP), Babai's nearest plane, and BKZ.

All arithmetic is in `Fraction`, so a returned vector is *provably* the shortest /
closest one (no floating-point pruning error).  Enumeration is exponential in the
dimension; it is meant for reduced bases of dimension up to ~25-30.
"""
from fractions import Fraction
from math import isqrt, floor, ceil
from .linalg import dot, gram_schmidt, norm2
from .lll import lll


class EnumLimit(Exception):
    pass


def _gs_target(B, t, mu, bsq):
    """Coordinates c_i = <t, b*_i> / |b*_i|^2 of the target in the GS frame."""
    n = len(B)
    bstar = []
    for i in range(n):
        v = [Fraction(x) for x in B[i]]
        for j in range(i):
            v = [a - mu[i][j] * b for a, b in zip(v, bstar[j])]
        bstar.append(v)
    return [dot(t, bstar[i]) / bsq[i] for i in range(n)]


def _enumerate(mu, bsq, c, lo, hi, radius2, forbid_zero, max_nodes):
    """Find integer x[lo:hi] minimizing sum_i (x_i + sum_{j>i} x_j mu_ji - c_i)^2 bsq_i.

    Returns (best_dist2, x_dict) with dist2 < radius2 or (None, None).  Levels
    below `lo` are ignored, which is exactly the projected sub-lattice used by BKZ.
    """
    best = [radius2, None]
    nodes = [0]
    x = [0] * hi

    def rec(i, partial):
        nodes[0] += 1
        if max_nodes and nodes[0] > max_nodes:
            raise EnumLimit()
        ctr = c[i] - sum(x[j] * mu[j][i] for j in range(i + 1, hi))
        rem = best[0] - partial
        if rem <= 0:
            return
        w = rem / bsq[i]
        s = isqrt(w.numerator // w.denominator) + 1
        base = floor(ctr)
        cands = sorted(range(base - s, base + s + 2), key=lambda v: abs(v - ctr))
        for v in cands:
            diff = v - ctr
            cost = partial + diff * diff * bsq[i]
            if cost >= best[0]:
                if abs(diff) > s:
                    break
                continue
            x[i] = v
            if i == lo:
                if forbid_zero and not any(x[lo:hi]):
                    continue
                best[0] = cost
                best[1] = x[lo:hi]
            else:
                rec(i - 1, cost)
        x[i] = 0

    rec(hi - 1, Fraction(0))
    return (best[0], best[1]) if best[1] is not None else (None, None)


def enumerate_ball(R, radius2, visit, max_nodes=0):
    """Call visit(vector) for EVERY lattice vector of squared norm <= radius2 (R reduced).
    Stops early if visit returns True.  Raises EnumLimit past max_nodes tree nodes."""
    mu, bsq = gram_schmidt(R)
    n = len(R)
    radius2 = Fraction(radius2)
    nodes = [0]
    x = [0] * n

    def rec(i, partial):
        nodes[0] += 1
        if max_nodes and nodes[0] > max_nodes:
            raise EnumLimit()
        ctr = -sum(x[j] * mu[j][i] for j in range(i + 1, n))
        rem = radius2 - partial
        w = rem / bsq[i]
        s = isqrt(w.numerator // w.denominator) + 1
        base = floor(ctr)
        for v in range(base - s, base + s + 2):
            diff = v - ctr
            cost = partial + diff * diff * bsq[i]
            if cost > radius2:
                continue
            x[i] = v
            if i == 0:
                if any(x) and visit(_combine(R, x)):
                    return True
            elif rec(i - 1, cost):
                return True
        x[i] = 0
        return False

    return rec(n - 1, Fraction(0))


def _combine(B, coeffs):
    n = len(B[0])
    return [sum(c * B[i][k] for i, c in enumerate(coeffs)) for k in range(n)]


def babai(B, t):
    """Babai nearest-plane approximation (B should be LLL-reduced). Returns (coeffs, vector)."""
    mu, bsq = gram_schmidt(B)
    c = _gs_target(B, t, mu, bsq)
    n = len(B)
    x = [0] * n
    for i in range(n - 1, -1, -1):
        ctr = c[i] - sum(x[j] * mu[j][i] for j in range(i + 1, n))
        x[i] = floor(ctr + Fraction(1, 2))
    return x, _combine(B, x)


def svp(B, max_nodes=0, reduce=True):
    """Shortest non-zero lattice vector. Returns (vector, coeffs_in_B, squared_norm)."""
    R, U, _ = lll(B, Fraction(99, 100)) if reduce else (B, None, None)
    mu, bsq = gram_schmidt(R)
    n = len(R)
    r0 = Fraction(norm2(R[0]))
    # strict < so we accept anything shorter than the first row; fall back to row 0
    d2, x = _enumerate(mu, bsq, [Fraction(0)] * n, 0, n, r0, True, max_nodes)
    if x is None:
        v, coeffs = list(R[0]), [1] + [0] * (n - 1)
    else:
        v, coeffs = _combine(R, x), x
    if U is not None:  # express in terms of the ORIGINAL basis
        coeffs = [sum(coeffs[i] * U[i][j] for i in range(n)) for j in range(n)]
    return v, coeffs, norm2(v)


def cvp(B, t, max_nodes=0, reduce=True):
    """Exact closest lattice vector to t. Returns (vector, coeffs_in_B, squared_distance)."""
    if len(t) != len(B[0]):
        raise ValueError("target has %d coordinates but the lattice lives in %d dimensions" % (len(t), len(B[0])))
    R, U, _ = lll(B, Fraction(99, 100)) if reduce else (B, None, None)
    mu, bsq = gram_schmidt(R)
    n = len(R)
    c = _gs_target(R, t, mu, bsq)
    xb, vb = babai(R, t)
    r0 = Fraction(norm2([a - b for a, b in zip(t, vb)]))
    d2, x = _enumerate(mu, bsq, c, 0, n, r0 + 1, False, max_nodes)  # +1: accept the Babai point itself
    coeffs = xb if x is None else x
    v = _combine(R, coeffs)
    if U is not None:
        coeffs = [sum(coeffs[i] * U[i][j] for i in range(n)) for j in range(n)]
    dist2 = norm2([a - b for a, b in zip(t, v)])
    return v, coeffs, dist2


def _insert_primitive(B, x, k):
    """Given coefficients x (over B[k:k+len(x)]) of a primitive combination v, rewrite the
    block by unimodular row operations so that v itself is a basis vector, moved to row k."""
    block = [list(r) for r in B[k:k + len(x)]]
    x = list(x)
    while True:
        nz = [i for i, v in enumerate(x) if v]
        if len(nz) == 1:
            break
        nz.sort(key=lambda i: abs(x[i]))
        b, a = nz[0], nz[-1]          # |x_b| <= |x_a|
        q = x[a] // x[b]
        # c_b' = c_b + q c_a  keeps v = (x_a - q x_b) c_a + x_b c_b'
        block[b] = [u + q * w for u, w in zip(block[b], block[a])]
        x[a] -= q * x[b]
    i = next(i for i, v in enumerate(x) if v)
    assert abs(x[i]) == 1, "coefficient vector was not primitive"
    if x[i] < 0:
        block[i] = [-u for u in block[i]]
    block.insert(0, block.pop(i))
    return B[:k] + block + B[k + len(x):]


def bkz(B, beta=10, delta=Fraction(99, 100), max_tours=20, max_nodes=0):
    """BKZ-beta: LLL, then repeatedly replace b_k by the shortest vector of the projected
    block [k, k+beta) whenever that is strictly shorter than |b*_k|.  Returns (R, stats)."""
    R, _, _ = lll(B, delta, want_transform=False)
    n = len(R)
    beta = max(2, min(beta, n))
    stats = {"tours": 0, "insertions": 0, "nodes_limited": False}
    for _ in range(max_tours):
        stats["tours"] += 1
        changed = False
        for k in range(n - 1):
            hi = min(k + beta, n)
            mu, bsq = gram_schmidt(R)
            try:
                d2, x = _enumerate(mu, bsq, [Fraction(0)] * n, k, hi, bsq[k], True, max_nodes)
            except EnumLimit:
                stats["nodes_limited"] = True
                continue
            if x is None:
                continue
            R = _insert_primitive(R, x, k)
            R, _, _ = lll(R, delta, want_transform=False)
            stats["insertions"] += 1
            changed = True
        if not changed:
            break
    return R, stats


def brute_force_svp(B, bound):
    """Test oracle: exhaustive search over coefficients in [-bound, bound]^n."""
    import itertools
    best = None
    for co in itertools.product(range(-bound, bound + 1), repeat=len(B)):
        if not any(co):
            continue
        v = _combine(B, co)
        nv = norm2(v)
        if best is None or nv < best[0]:
            best = (nv, v)
    return best
