"""Bradley–Terry maximum-likelihood ratings (offline, whole history at once).

Model: P(i beats j) = p_i / (p_i + p_j).  Fitted with Hunter's (2004) MM
algorithm, which increases the likelihood monotonically:

    p_i <- W_i / sum_j n_ij / (p_i + p_j)

* A tie counts as half a win for each side.
* N-side matches are decomposed into pairwise results.
* ``prior`` adds that many virtual wins *and* losses against a fixed
  "anchor" player of rating 1500.  This is a weak Bayesian prior that keeps
  undefeated / winless players finite and the comparison graph connected.
* With ``prior=0`` the pure MLE exists only if the comparison graph is
  strongly connected (Ford, 1957: every player beat someone and lost to
  someone *through some chain*).  This is checked and a clear error raised.
* Standard errors come from the inverse Fisher information on the log
  strengths; with ``prior=0`` the sum-to-zero gauge is used via the
  pseudo-inverse (L + J/n)^-1 - J/n.

Output is on the Elo scale: rating = 1500 + 400 log10(p) (anchor p = 1).
"""

from __future__ import annotations

import math

from .base import RatingError, RatingSystem, Row, pairwise
from .matches import Match, MatchLog

ELO = 400.0 / math.log(10.0)


def _strongly_connected(nodes: list[str], beats: dict[str, set[str]]) -> bool:
    if not nodes:
        return True

    def reach(start: str, adj: dict[str, set[str]]) -> set[str]:
        seen = {start}
        stack = [start]
        while stack:
            u = stack.pop()
            for v in adj.get(u, ()):
                if v not in seen:
                    seen.add(v)
                    stack.append(v)
        return seen

    rev: dict[str, set[str]] = {}
    for u, vs in beats.items():
        for v in vs:
            rev.setdefault(v, set()).add(u)
    n = set(nodes)
    return reach(nodes[0], beats) >= n and reach(nodes[0], rev) >= n


def _invert(M: list[list[float]]) -> list[list[float]]:
    n = len(M)
    a = [row[:] + [1.0 if i == j else 0.0 for j in range(n)] for i, row in enumerate(M)]
    for c in range(n):
        piv = max(range(c, n), key=lambda r: abs(a[r][c]))
        if abs(a[piv][c]) < 1e-14:
            raise RatingError("Fisher information is singular (disconnected comparison graph)")
        a[c], a[piv] = a[piv], a[c]
        pv = a[c][c]
        a[c] = [x / pv for x in a[c]]
        for r in range(n):
            if r != c and a[r][c]:
                f = a[r][c]
                a[r] = [x - f * y for x, y in zip(a[r], a[c])]
    return [row[n:] for row in a]


class BradleyTerry(RatingSystem):
    name = "bt"

    def __init__(self, prior: float = 1.0, tol: float = 1e-10, max_iter: int = 100000) -> None:
        super().__init__()
        if prior < 0:
            raise ValueError("prior must be non-negative")
        self.prior, self.tol, self.max_iter = prior, tol, max_iter
        self.wins: dict[str, float] = {}
        self.n: dict[tuple[str, str], float] = {}     # unordered pair -> comparisons
        self.beats: dict[str, set[str]] = {}
        self.score: dict[tuple[str, str], float] = {}  # ordered (a, b) -> a's points vs b
        self.p: dict[str, float] = {}
        self.se: dict[str, float] = {}
        self.iterations = 0
        self._dirty = False
        self.history: dict[str, list[tuple[int, float]]] = {}
        self._period = 0

    @staticmethod
    def _key(a: str, b: str) -> tuple[str, str]:
        return (a, b) if a < b else (b, a)

    def update_period(self, matches: list[Match]) -> None:
        for m in matches:
            for i, j, s in pairwise(m):
                a, b = m.teams[i][0], m.teams[j][0]
                self.wins[a] = self.wins.get(a, 0.0) + s
                self.wins[b] = self.wins.get(b, 0.0) + (1.0 - s)
                k = self._key(a, b)
                self.n[k] = self.n.get(k, 0.0) + 1.0
                self.score[(a, b)] = self.score.get((a, b), 0.0) + s
                self.score[(b, a)] = self.score.get((b, a), 0.0) + (1.0 - s)
                if s > 0:
                    self.beats.setdefault(a, set()).add(b)
                if s < 1:
                    self.beats.setdefault(b, set()).add(a)
        self.count(matches)
        self._dirty = True
        self._period += 1

    def fit(self, log: MatchLog) -> "BradleyTerry":
        super().fit(log)
        self.solve()
        return self

    # -- the MM iteration ---------------------------------------------------------
    def solve(self) -> None:
        players = sorted(self.games)
        if not players:
            self._dirty = False
            return
        if self.prior == 0 and not _strongly_connected(players, self.beats):
            raise RatingError(
                "pure maximum likelihood does not exist: some player (or group) never "
                "lost / never won against the rest, so their strength is infinite. "
                "Use --prior > 0 (default 1) to regularise."
            )
        nbrs: dict[str, list[tuple[str, float]]] = {p: [] for p in players}
        for (a, b), c in self.n.items():
            nbrs[a].append((b, c))
            nbrs[b].append((a, c))
        p = {q: self.p.get(q, 1.0) for q in players}     # warm start
        W = {q: self.wins.get(q, 0.0) + self.prior for q in players}
        it = 0
        for it in range(1, self.max_iter + 1):
            change = 0.0
            new = {}
            for q in players:
                den = sum(c / (p[q] + p[o]) for o, c in nbrs[q])
                if self.prior:
                    den += 2.0 * self.prior / (p[q] + 1.0)
                new[q] = W[q] / den
            if self.prior == 0:                       # fix the gauge: geometric mean 1
                g = math.exp(sum(math.log(v) for v in new.values()) / len(new))
                new = {q: v / g for q, v in new.items()}
            for q in players:
                change = max(change, abs(math.log(new[q]) - math.log(p[q])))
            p = new
            if change < self.tol:
                break
        self.iterations = it
        self.p = p
        self._standard_errors(players, nbrs)
        self._dirty = False
        for q in players:
            self.history.setdefault(q, []).append((self._period - 1, self.rating(q)))

    def _standard_errors(self, players: list[str], nbrs) -> None:
        idx = {q: i for i, q in enumerate(players)}
        n = len(players)
        I = [[0.0] * n for _ in range(n)]
        for q in players:
            i = idx[q]
            for o, c in nbrs[q]:
                w = c * self.p[q] * self.p[o] / (self.p[q] + self.p[o]) ** 2
                I[i][i] += w
                I[i][idx[o]] -= w
            if self.prior:
                I[i][i] += 2.0 * self.prior * self.p[q] / (self.p[q] + 1.0) ** 2
        try:
            if self.prior:
                cov = _invert(I)
            else:
                J = 1.0 / n
                cov = _invert([[x + J for x in row] for row in I])
                cov = [[x - J for x in row] for row in cov]
        except RatingError:
            self.se = {q: math.inf for q in players}
            return
        self.se = {q: ELO * math.sqrt(max(cov[idx[q]][idx[q]], 0.0)) for q in players}

    # -- queries ---------------------------------------------------------------
    def _ensure(self) -> None:
        if self._dirty:
            self.solve()

    def rating(self, q: str) -> float:
        self._ensure()
        return 1500.0 + ELO * math.log(self.p.get(q, 1.0))

    def expected(self, a, b, home=None) -> float:
        self._ensure()
        pa, pb = self.p.get(a[0], 1.0), self.p.get(b[0], 1.0)
        return pa / (pa + pb)

    def log_likelihood(self) -> float:
        """Log-likelihood of the real (non-virtual) comparisons at the fit."""
        self._ensure()
        return sum(w * math.log(self.p[a] / (self.p[a] + self.p[b]))
                   for (a, b), w in self.score.items() if w)

    def gradient(self) -> dict[str, float]:
        """d(penalised log-likelihood)/d(log p_i); ~0 at the MM fixed point."""
        self._ensure()
        grad = {q: self.wins.get(q, 0.0) + self.prior for q in self.p}
        for (a, b), c in self.n.items():
            grad[a] -= c * self.p[a] / (self.p[a] + self.p[b])
            grad[b] -= c * self.p[b] / (self.p[a] + self.p[b])
        if self.prior:
            for q in grad:
                grad[q] -= 2.0 * self.prior * self.p[q] / (self.p[q] + 1.0)
        return grad

    def leaderboard(self) -> list[Row]:
        self._ensure()
        rows = [Row(q, self.rating(q), self.games[q],
                    {"se": self.se.get(q, math.inf), "wins": self.wins.get(q, 0.0)})
                for q in self.games]
        return sorted(rows, key=lambda r: (-r.rating, r.name))
