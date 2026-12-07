"""Subset-sum / knapsack cryptanalysis via the CJLOSS lattice embedding.

Merkle-Hellman: private superincreasing sequence w, modulus q > sum(w), multiplier r;
public key a_i = r*w_i mod q; ciphertext s = sum m_i a_i.  The attack never touches
(w, q, r): it reduces the lattice with rows (2 e_i | 2N a_i) and (1,...,1 | 2N s) and
looks for a vector with entries +-1 and last coordinate 0 (Coster et al. 1992).  It
succeeds with good probability when density n / log2(max a) < 0.9408.
"""
import math
from fractions import Fraction
from itertools import combinations
from .lll import lll
from .enum import bkz, enumerate_ball, EnumLimit
from .numtheory import modinv, egcd


def density(a):
    return len(a) / math.log2(max(a))


def mh_keygen(n, rng, bits_per_item=None):
    """Return (public, private).  private = (w, q, r)."""
    w, total = [], 0
    for _ in range(n):
        nxt = total + rng.randrange(1, 2 ** 8) + (rng.getrandbits(8) if total else 0)
        w.append(nxt)
        total += nxt
    q = total + rng.randrange(1, total)
    while True:
        r = rng.randrange(2, q - 1)
        if egcd(r, q)[0] == 1:
            break
    pub = [r * x % q for x in w]
    return pub, (w, q, r)


def mh_encrypt(pub, bits):
    if len(bits) != len(pub):
        raise ValueError("message must have %d bits" % len(pub))
    if any(b not in (0, 1) for b in bits):
        raise ValueError("message must be 0/1 bits")
    return sum(a for a, b in zip(pub, bits) if b)


def mh_decrypt(priv, s):
    w, q, r = priv
    t = s * modinv(r, q) % q
    bits = [0] * len(w)
    for i in range(len(w) - 1, -1, -1):
        if w[i] <= t:
            bits[i] = 1
            t -= w[i]
    if t:
        raise ValueError("ciphertext is not a valid encryption")
    return bits


def solve_subset_sum(a, s, block=0, delta=Fraction(99, 100), max_nodes=300000):
    """Find bits m with sum m_i a_i == s using the CJLOSS lattice.  Returns bits or None.

    block > 0 additionally runs BKZ-block before searching.  The result is always
    verified exactly; None means 'no solution found' (not 'no solution exists').
    """
    n = len(a)
    if n == 0:
        return [] if s == 0 else None
    if s == 0:
        return [0] * n
    N = math.isqrt(n) + 1
    rows = []
    for i, ai in enumerate(a):
        rows.append([2 if j == i else 0 for j in range(n)] + [2 * N * ai])
    rows.append([1] * n + [2 * N * s])
    R, _, _ = lll(rows, delta, want_transform=False)
    if block:
        R, _ = bkz(R, block, delta)
    def check(v):
        if v[n] != 0 or any(abs(x) != 1 for x in v[:n]):
            return None
        for sign in (1, -1):
            bits = [(1 - sign * x) // 2 for x in v[:n]]
            if sum(ai for ai, b in zip(a, bits) if b) == s:
                return bits
        return None

    for v in R:
        bits = check(v)
        if bits:
            return bits
    # Small-n / mid-density instances often contain *shorter* spurious {-1,0,1}
    # relations, hiding the answer deeper in the lattice.  Enumerate exactly every
    # vector with |v|^2 <= n (the answer's norm) and keep the one that checks out.
    hit = []

    def visit(v):
        bits = check(v)
        if bits:
            hit.append(bits)
            return True
        return False
    try:
        enumerate_ball(R, n, visit, max_nodes)
    except EnumLimit:
        pass
    return hit[0] if hit else None


def mh_attack(pub, s, block=0):
    return solve_subset_sum(pub, s, block)


def meet_in_the_middle(a, s):
    """Independent exact solver (O(2^(n/2))) used as an oracle for small n."""
    n = len(a)
    h = n // 2
    left, right = a[:h], a[h:]
    table = {}
    for mask in range(1 << len(left)):
        tot = sum(left[i] for i in range(len(left)) if mask >> i & 1)
        table.setdefault(tot, mask)
    for mask in range(1 << len(right)):
        tot = sum(right[i] for i in range(len(right)) if mask >> i & 1)
        m = table.get(s - tot)
        if m is not None:
            return [m >> i & 1 for i in range(len(left))] + [mask >> i & 1 for i in range(len(right))]
    return None
