"""Exact linear algebra on integer / Fraction matrices (lists of lists)."""
from fractions import Fraction


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def matmul(A, B):
    cols = list(zip(*B))
    return [[sum(x * y for x, y in zip(row, c)) for c in cols] for row in A]


def identity(n):
    return [[1 if i == j else 0 for j in range(n)] for i in range(n)]


def det(M):
    """Exact determinant of a square integer matrix (Bareiss, fraction free)."""
    n = len(M)
    if any(len(r) != n for r in M):
        raise ValueError("det needs a square matrix")
    A = [list(r) for r in M]
    sign, prev = 1, 1
    for k in range(n - 1):
        if A[k][k] == 0:
            for i in range(k + 1, n):
                if A[i][k] != 0:
                    A[k], A[i] = A[i], A[k]
                    sign = -sign
                    break
            else:
                return 0
        for i in range(k + 1, n):
            for j in range(k + 1, n):
                A[i][j] = (A[i][j] * A[k][k] - A[i][k] * A[k][j]) // prev
        prev = A[k][k]
    return sign * A[n - 1][n - 1] if n else 1


def gram_schmidt(B):
    """Exact GS: returns (mu, bstar_sq) with Fractions. mu[i][j] for j < i."""
    n = len(B)
    bstar = []
    mu = [[Fraction(0)] * n for _ in range(n)]
    bsq = []
    for i in range(n):
        v = [Fraction(x) for x in B[i]]
        for j in range(i):
            mu[i][j] = dot(B[i], bstar[j]) / bsq[j]
            v = [a - mu[i][j] * b for a, b in zip(v, bstar[j])]
        bstar.append(v)
        bsq.append(dot(v, v))
        if bsq[i] == 0:
            raise ValueError("basis vectors are linearly dependent (row %d)" % i)
    return mu, bsq


def norm2(v):
    return sum(x * x for x in v)


def hnf(M):
    """Row-style Hermite normal form of an integer matrix of full row rank.

    Returns (H, U) with H = U*M, U unimodular, H upper-triangular echelon with
    positive pivots and entries above each pivot reduced into [0, pivot).
    """
    A = [list(r) for r in M]
    rows, cols = len(A), len(A[0])
    U = identity(rows)
    r = 0
    for c in range(cols):
        if r >= rows:
            break
        while True:
            nz = [i for i in range(r, rows) if A[i][c] != 0]
            if not nz:
                break
            p = min(nz, key=lambda i: abs(A[i][c]))
            A[r], A[p] = A[p], A[r]
            U[r], U[p] = U[p], U[r]
            done = True
            for i in range(r + 1, rows):
                if A[i][c]:
                    q = A[i][c] // A[r][c]
                    A[i] = [a - q * b for a, b in zip(A[i], A[r])]
                    U[i] = [a - q * b for a, b in zip(U[i], U[r])]
                    if A[i][c]:
                        done = False
            if done:
                break
        if not any(A[i][c] for i in range(r, rows)):
            continue
        if A[r][c] < 0:
            A[r] = [-a for a in A[r]]
            U[r] = [-a for a in U[r]]
        for i in range(r):
            q = A[i][c] // A[r][c]
            if q:
                A[i] = [a - q * b for a, b in zip(A[i], A[r])]
                U[i] = [a - q * b for a, b in zip(U[i], U[r])]
        r += 1
    return A, U


def check_hnf(M, H, U):
    """Independent validation of an HNF result; returns a list of problems (empty = valid)."""
    bad = []
    if matmul(U, M) != [list(r) for r in H]:
        bad.append("U*M != H")
    if abs(det(U)) != 1:
        bad.append("U is not unimodular")
    last_pivot_col = -1
    pivots = []
    for i, row in enumerate(H):
        nz = next((j for j, v in enumerate(row) if v), None)
        if nz is None:
            if any(any(r) for r in H[i + 1:]):
                bad.append("zero row %d above a non-zero row" % i)
            continue
        if nz <= last_pivot_col:
            bad.append("row %d pivot is not strictly right of the previous pivot" % i)
        last_pivot_col = nz
        if row[nz] <= 0:
            bad.append("pivot of row %d is not positive" % i)
        pivots.append((i, nz))
    for i, j in pivots:
        for r in range(i):
            if not (0 <= H[r][j] < H[i][j]):
                bad.append("entry (%d,%d) is not reduced modulo the pivot" % (r, j))
    return bad
