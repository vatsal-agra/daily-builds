"""Integral LLL (Cohen, A Course in Computational Algebraic Number Theory, Alg. 2.6.7).

Everything is exact integer arithmetic: the Gram-Schmidt data is kept as the
integers d_i = prod_{j<=i} |b*_j|^2 and lambda_ij = d_j * mu_ij, so no floating point
and no rounding error is possible.  The unimodular transform U (R = U*B) is tracked,
and `certify` re-derives every LLL property with independent Fraction arithmetic.
"""
from fractions import Fraction
from .linalg import dot, gram_schmidt, det, matmul, norm2


class LLLStats(dict):
    pass


def _round_div(a, d):
    """round(a/d) for d > 0 (ties up)."""
    return (2 * a + d) // (2 * d)


def lll(B, delta=Fraction(3, 4), want_transform=True):
    """Reduce rows of B.  Returns (R, U, stats) with R = U*B.

    Rows must be linearly independent (rectangular m x n with m <= n is fine).
    """
    delta = Fraction(delta)
    if not Fraction(1, 4) < delta <= 1:
        raise ValueError("delta must be in (1/4, 1]")
    n = len(B)
    if n == 0:
        return [], [], LLLStats(swaps=0, reductions=0)
    if any(len(r) != len(B[0]) for r in B):
        raise ValueError("ragged matrix")
    b = [list(map(int, r)) for r in B]
    U = [[1 if i == j else 0 for j in range(n)] for i in range(n)] if want_transform else None
    stats = LLLStats(swaps=0, reductions=0)
    if n == 1:
        if norm2(b[0]) == 0:
            raise ValueError("zero vector in basis")
        return b, U, stats
    p, q = delta.numerator, delta.denominator
    d = [0] * (n + 1)          # d[0] = 1, d[i] = prod |b*_1..i|^2 (1-based like Cohen)
    d[0] = 1
    lam = [[0] * (n + 1) for _ in range(n + 1)]  # 1-based, lam[i][j], j < i
    d[1] = dot(b[0], b[0])
    if d[1] == 0:
        raise ValueError("zero vector in basis")

    def red(k, l):
        if 2 * abs(lam[k][l]) > d[l]:
            qq = _round_div(lam[k][l], d[l])
            bk, bl = b[k - 1], b[l - 1]
            b[k - 1] = [x - qq * y for x, y in zip(bk, bl)]
            if U is not None:
                U[k - 1] = [x - qq * y for x, y in zip(U[k - 1], U[l - 1])]
            lam[k][l] -= qq * d[l]
            for i in range(1, l):
                lam[k][i] -= qq * lam[l][i]
            stats["reductions"] += 1

    def swap(k, kmax):
        b[k - 1], b[k - 2] = b[k - 2], b[k - 1]
        if U is not None:
            U[k - 1], U[k - 2] = U[k - 2], U[k - 1]
        for j in range(1, k - 1):
            lam[k][j], lam[k - 1][j] = lam[k - 1][j], lam[k][j]
        l_ = lam[k][k - 1]
        B_ = (d[k - 2] * d[k] + l_ * l_)
        assert B_ % d[k - 1] == 0
        B_ //= d[k - 1]
        for i in range(k + 1, kmax + 1):
            t = lam[i][k]
            num1 = d[k] * lam[i][k - 1] - l_ * t
            assert num1 % d[k - 1] == 0
            lam[i][k] = num1 // d[k - 1]
            num2 = B_ * t + l_ * lam[i][k]
            assert num2 % d[k] == 0
            lam[i][k - 1] = num2 // d[k]
        d[k - 1] = B_
        stats["swaps"] += 1

    k, kmax = 2, 1
    while k <= n:
        if k > kmax:
            kmax = k
            for j in range(1, k + 1):
                u = dot(b[k - 1], b[j - 1])
                for i in range(1, j):
                    num = d[i] * u - lam[k][i] * lam[j][i]
                    assert num % d[i - 1] == 0
                    u = num // d[i - 1]
                if j < k:
                    lam[k][j] = u
                else:
                    if u == 0:
                        raise ValueError("basis vectors are linearly dependent")
                    d[k] = u
        red(k, k - 1)
        # Lovasz: d_k d_{k-2} < delta d_{k-1}^2 - lam^2  (scaled by q)
        if q * d[k] * d[k - 2] < p * d[k - 1] * d[k - 1] - q * lam[k][k - 1] ** 2:
            swap(k, kmax)
            k = max(2, k - 1)
        else:
            for l in range(k - 2, 0, -1):
                red(k, l)
            k += 1
    return b, U, stats


def certify(B, R, U, delta=Fraction(3, 4)):
    """Independent check.  Returns a list of violation strings (empty = certified).

    Verifies (1) R == U*B, (2) det U = +-1 so R generates the same lattice,
    (3) size-reduction |mu_ij| <= 1/2, (4) the Lovasz condition — all in Fractions.
    """
    delta = Fraction(delta)
    bad = []
    if matmul(U, B) != [list(r) for r in R]:
        bad.append("U*B != R")
    if abs(det(U)) != 1:
        bad.append("transform is not unimodular (det=%d)" % det(U))
    mu, bsq = gram_schmidt(R)
    n = len(R)
    for i in range(n):
        for j in range(i):
            if abs(mu[i][j]) > Fraction(1, 2):
                bad.append("size-reduction fails at (%d,%d): mu=%s" % (i, j, mu[i][j]))
    for i in range(1, n):
        lhs = bsq[i]
        rhs = (delta - mu[i][i - 1] ** 2) * bsq[i - 1]
        if lhs < rhs:
            bad.append("Lovasz fails at %d" % i)
    return bad


def is_lll_reduced(R, delta=Fraction(3, 4)):
    mu, bsq = gram_schmidt(R)
    delta = Fraction(delta)
    for i in range(len(R)):
        for j in range(i):
            if abs(mu[i][j]) > Fraction(1, 2):
                return False
    return all(bsq[i] >= (delta - mu[i][i - 1] ** 2) * bsq[i - 1] for i in range(1, len(R)))
