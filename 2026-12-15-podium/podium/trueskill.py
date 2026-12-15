"""TrueSkill (Herbrich, Minka & Graepel, NIPS 2006) via expectation propagation.

Every player's skill is a Gaussian N(mu, sigma^2).  A match builds a factor
graph:

    skill_i --(prior + dynamics tau)--> skill_i --(beta noise)--> perf_i
    perf_i  --(sum over team)-------->  team_t
    team_t - team_{t+1} -------------->  diff_t --(truncation: win / draw)

The truncation factors are not Gaussian; EP approximates each by moment
matching (the v / w functions of the paper).  With more than two teams the
messages along the diff chain are iterated until they stop changing.  All
arithmetic is in natural parameters (precision pi, precision-adjusted mean
tau) so that multiplying / dividing Gaussians is addition / subtraction.
"""

from __future__ import annotations

import math
from statistics import NormalDist

from .base import RatingError, RatingSystem, Row
from .matches import Match

_N = NormalDist()
SQRT2 = math.sqrt(2.0)


def pdf(x: float) -> float:
    return math.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)


def cdf(x: float) -> float:
    return 0.5 * math.erfc(-x / SQRT2)


def ppf(p: float) -> float:
    return _N.inv_cdf(p)


# --- truncated-Gaussian moment corrections ------------------------------------

def v_win(t: float, e: float) -> float:
    x = t - e
    den = cdf(x)
    if den < 1e-300:
        return -x                      # asymptote of pdf(x)/cdf(x) as x -> -inf
    return pdf(x) / den


def w_win(t: float, e: float) -> float:
    v = v_win(t, e)
    w = v * (v + t - e)
    return min(max(w, 0.0), 1.0 - 1e-12)


def v_draw(t: float, e: float) -> float:
    a = abs(t)
    den = cdf(e - a) - cdf(-e - a)
    if den < 1e-300:
        v = -a + e                     # far tail: behaves like a one-sided cut
    else:
        v = (pdf(-e - a) - pdf(e - a)) / den
    return -v if t < 0 else v


def w_draw(t: float, e: float) -> float:
    a = abs(t)
    den = cdf(e - a) - cdf(-e - a)
    if den < 1e-300:
        return 1.0 - 1e-12
    v = v_draw(a, e)
    w = v * v + ((e - a) * pdf(e - a) + (e + a) * pdf(-e - a)) / den
    return min(max(w, 0.0), 1.0 - 1e-12)


# --- Gaussian in natural parameters -------------------------------------------

class Gaussian:
    __slots__ = ("pi", "tau")

    def __init__(self, mu: float | None = None, sigma: float | None = None,
                 pi: float = 0.0, tau: float = 0.0) -> None:
        if mu is not None:
            if sigma is None or sigma <= 0:
                raise ValueError("sigma must be positive")
            pi = sigma ** -2
            tau = pi * mu
        self.pi, self.tau = pi, tau

    @property
    def mu(self) -> float:
        return self.tau / self.pi if self.pi else 0.0

    @property
    def sigma(self) -> float:
        return math.sqrt(1.0 / self.pi) if self.pi else math.inf

    def __mul__(self, o: "Gaussian") -> "Gaussian":
        return Gaussian(pi=self.pi + o.pi, tau=self.tau + o.tau)

    def __truediv__(self, o: "Gaussian") -> "Gaussian":
        return Gaussian(pi=self.pi - o.pi, tau=self.tau - o.tau)

    def delta(self, o: "Gaussian") -> float:
        pi_d = abs(self.pi - o.pi)
        if pi_d == math.inf:
            return 0.0
        return max(abs(self.tau - o.tau), math.sqrt(pi_d))

    def __repr__(self) -> str:
        return f"N(mu={self.mu:.3f}, sigma={self.sigma:.3f})"


class Variable(Gaussian):
    __slots__ = ("messages",)

    def __init__(self) -> None:
        super().__init__()
        self.messages: dict[int, Gaussian] = {}

    def msg(self, f: "Factor") -> Gaussian:
        return self.messages.get(id(f), Gaussian())

    def _set(self, val: Gaussian) -> float:
        d = self.delta(val)
        self.pi, self.tau = val.pi, val.tau
        return d

    def update_message(self, f: "Factor", message: Gaussian) -> float:
        old = self.msg(f)
        self.messages[id(f)] = message
        return self._set(self / old * message)

    def update_value(self, f: "Factor", value: Gaussian) -> float:
        old = self.msg(f)
        self.messages[id(f)] = value * old / self
        return self._set(value)


class Factor:
    pass


class PriorFactor(Factor):
    def __init__(self, var: Variable, mu: float, sigma: float, dynamic: float) -> None:
        self.var, self.mu, self.sigma, self.dynamic = var, mu, sigma, dynamic

    def down(self) -> float:
        s = math.sqrt(self.sigma ** 2 + self.dynamic ** 2)
        return self.var.update_value(self, Gaussian(self.mu, s))


class LikelihoodFactor(Factor):
    def __init__(self, mean: Variable, value: Variable, variance: float) -> None:
        self.mean, self.value, self.variance = mean, value, variance

    def _pass(self, src: Variable, dst: Variable) -> float:
        m = src / src.msg(self)
        a = 1.0 / (1.0 + self.variance * m.pi)
        return dst.update_message(self, Gaussian(pi=a * m.pi, tau=a * m.tau))

    def down(self) -> float:
        return self._pass(self.mean, self.value)

    def up(self) -> float:
        return self._pass(self.value, self.mean)


class SumFactor(Factor):
    def __init__(self, total: Variable, terms: list[Variable], coeffs: list[float]) -> None:
        self.total, self.terms, self.coeffs = total, terms, coeffs

    def _update(self, var: Variable, vals: list[Variable], coeffs: list[float]) -> float:
        pi_inv = 0.0
        mu = 0.0
        for val, c in zip(vals, coeffs):
            div = val / val.msg(self)
            mu += c * div.mu
            if pi_inv == math.inf:
                continue
            pi_inv = math.inf if div.pi == 0 else pi_inv + c * c / div.pi
        pi = 1.0 / pi_inv
        return var.update_message(self, Gaussian(pi=pi, tau=pi * mu))

    def down(self) -> float:
        return self._update(self.total, self.terms, self.coeffs)

    def up(self, index: int) -> float:
        coeff = self.coeffs[index]
        coeffs = [(1.0 / coeff) if x == index else (-c / coeff) for x, c in enumerate(self.coeffs)]
        vals = list(self.terms)
        vals[index] = self.total
        return self._update(self.terms[index], vals, coeffs)


class TruncateFactor(Factor):
    def __init__(self, var: Variable, draw: bool, margin: float) -> None:
        self.var, self.draw, self.margin = var, draw, margin

    def up(self) -> float:
        div = self.var / self.var.msg(self)
        sp = math.sqrt(div.pi)
        t, e = div.tau / sp, self.margin * sp
        v = v_draw(t, e) if self.draw else v_win(t, e)
        w = w_draw(t, e) if self.draw else w_win(t, e)
        den = 1.0 - w
        return self.var.update_value(self, Gaussian(pi=div.pi / den, tau=(div.tau + sp * v) / den))


# --- matrix helpers for match quality ------------------------------------------

def _matmul(A, B):
    return [[sum(A[i][k] * B[k][j] for k in range(len(B))) for j in range(len(B[0]))]
            for i in range(len(A))]


def _transpose(A):
    return [list(r) for r in zip(*A)]


def _det_inv(M):
    n = len(M)
    a = [row[:] + [1.0 if i == j else 0.0 for j in range(n)] for i, row in enumerate(M)]
    det = 1.0
    for c in range(n):
        piv = max(range(c, n), key=lambda r: abs(a[r][c]))
        if abs(a[piv][c]) < 1e-300:
            raise ZeroDivisionError("singular matrix")
        if piv != c:
            a[c], a[piv] = a[piv], a[c]
            det = -det
        det *= a[c][c]
        pv = a[c][c]
        a[c] = [x / pv for x in a[c]]
        for r in range(n):
            if r != c and a[r][c]:
                f = a[r][c]
                a[r] = [x - f * y for x, y in zip(a[r], a[c])]
    return det, [row[n:] for row in a]


class TrueSkill(RatingSystem):
    name = "trueskill"
    supports_teams = True

    def __init__(self, mu: float = 25.0, sigma: float = 25.0 / 3, beta: float | None = None,
                 tau: float | None = None, draw_probability: float = 0.10) -> None:
        super().__init__()
        if sigma <= 0:
            raise ValueError("TrueSkill sigma must be positive")
        if not 0.0 <= draw_probability < 1.0:
            raise ValueError("draw probability must be in [0, 1)")
        self.mu0, self.sigma0 = mu, sigma
        self.beta = sigma / 2 if beta is None else beta
        self.tau = sigma / 100 if tau is None else tau
        if not (0 < self.beta <= 1e6 and 0 <= self.tau <= 1e6 and sigma <= 1e6
                and math.isfinite(mu) and abs(mu) <= 1e9):
            raise ValueError("TrueSkill beta must be in (0, 1e6], dynamics in [0, 1e6], "
                             "sigma <= 1e6 and mu finite")
        self.draw_probability = draw_probability
        self.ratings: dict[str, Gaussian] = {}
        self.history: dict[str, list[tuple[int, float]]] = {}
        self._period = 0

    def get(self, p: str) -> Gaussian:
        return self.ratings.get(p) or Gaussian(self.mu0, self.sigma0)

    def draw_margin(self, n_players: int) -> float:
        if self.draw_probability == 0:
            return 0.0
        return ppf((self.draw_probability + 1) / 2) * math.sqrt(n_players) * self.beta

    # -- core: rate one match -------------------------------------------------
    def rate(self, teams: list[list[Gaussian]], ranks: list[int],
             min_delta: float = 1e-4, max_iter: int = 50) -> list[list[Gaussian]]:
        """Posterior skills for every player of every team (input order kept)."""
        if len(teams) < 2:
            raise ValueError("need at least two teams")
        if len(teams) != len(ranks):
            raise ValueError("one rank per team required")
        if any(len(t) == 0 for t in teams):
            raise ValueError("empty team")
        order = sorted(range(len(teams)), key=lambda i: ranks[i])
        steams = [teams[i] for i in order]
        sranks = [ranks[i] for i in order]
        flat = [g for t in steams for g in t]
        skill = [Variable() for _ in flat]
        perf = [Variable() for _ in flat]
        team = [Variable() for _ in steams]
        diff = [Variable() for _ in steams[:-1]]

        priors = [PriorFactor(v, g.mu, g.sigma, self.tau) for v, g in zip(skill, flat)]
        likes = [LikelihoodFactor(s, p, self.beta ** 2) for s, p in zip(skill, perf)]
        sums = []
        k = 0
        for t, members in enumerate(steams):
            sums.append(SumFactor(team[t], perf[k:k + len(members)], [1.0] * len(members)))
            k += len(members)
        diffs = [SumFactor(diff[t], [team[t], team[t + 1]], [1.0, -1.0]) for t in range(len(diff))]
        truncs = []
        for t in range(len(diff)):
            size = len(steams[t]) + len(steams[t + 1])
            if sranks[t] == sranks[t + 1] and self.draw_probability == 0:
                raise RatingError("a tie cannot be rated with draw probability 0 "
                                  "(the model says ties never happen); use --draw > 0")
            truncs.append(TruncateFactor(diff[t], sranks[t] == sranks[t + 1], self.draw_margin(size)))

        for f in priors:
            f.down()
        for f in likes:
            f.down()
        for f in sums:
            f.down()
        n = len(diffs)
        if n == 1:
            diffs[0].down()
            truncs[0].up()
        else:
            for _ in range(max_iter):
                delta = 0.0
                for x in range(n - 1):
                    diffs[x].down()
                    delta = max(delta, truncs[x].up())
                    diffs[x].up(1)
                for x in range(n - 1, 0, -1):
                    diffs[x].down()
                    delta = max(delta, truncs[x].up())
                    diffs[x].up(0)
                if delta <= min_delta:
                    break
        diffs[0].up(0)
        diffs[n - 1].up(1)
        for f in sums:
            for x in range(len(f.terms)):
                f.up(x)
        for f in likes:
            f.up()

        post_sorted = []
        k = 0
        for members in steams:
            post_sorted.append([Gaussian(pi=skill[k + i].pi, tau=skill[k + i].tau)
                                for i in range(len(members))])
            k += len(members)
        out: list[list[Gaussian]] = [None] * len(teams)  # type: ignore
        for pos, i in enumerate(order):
            out[i] = post_sorted[pos]
        return out

    # -- predictions -------------------------------------------------------------
    def win_draw_probs(self, a, b) -> tuple[float, float, float]:
        """(P(a wins), P(draw), P(b wins)) under the TrueSkill model."""
        ga = [self.get(p) for p in a]
        gb = [self.get(p) for p in b]
        n = len(ga) + len(gb)
        dmu = sum(g.mu for g in ga) - sum(g.mu for g in gb)
        c = math.sqrt(n * self.beta ** 2 + sum(g.sigma ** 2 for g in ga + gb))
        eps = self.draw_margin(n)
        p_win = cdf((dmu - eps) / c)
        p_loss = cdf((-dmu - eps) / c)
        return p_win, max(0.0, 1.0 - p_win - p_loss), p_loss

    def expected(self, a, b, home=None) -> float:
        w, d, _ = self.win_draw_probs(a, b)
        return w + 0.5 * d

    def quality(self, teams: list[tuple[str, ...]]) -> float:
        """Match quality: relative draw probability (Herbrich et al., eq. 4.1)."""
        flat = [self.get(p) for t in teams for p in t]
        nplayers = len(flat)
        nt = len(teams)
        if nt < 2:
            raise ValueError("quality needs at least two teams")
        A = [[0.0] * (nt - 1) for _ in range(nplayers)]
        k = 0
        for t, members in enumerate(teams):
            for _ in members:
                if t < nt - 1:
                    A[k][t] = 1.0
                if t > 0:
                    A[k][t - 1] = -1.0
                k += 1
        At = _transpose(A)
        mu = [[g.mu] for g in flat]
        sig = [[(g.sigma ** 2 if i == j else 0.0) for j, _ in enumerate(flat)] for i, g in enumerate(flat)]
        b2 = self.beta ** 2
        AtA = [[b2 * x for x in row] for row in _matmul(At, A)]
        middle = [[x + y for x, y in zip(r1, r2)] for r1, r2 in zip(AtA, _matmul(_matmul(At, sig), A))]
        det_mid, inv_mid = _det_inv(middle)
        det_ata, _ = _det_inv(AtA)
        atmu = _matmul(At, mu)
        e = -0.5 * _matmul(_matmul(_transpose(atmu), inv_mid), atmu)[0][0]
        return math.exp(e) * math.sqrt(det_ata / det_mid)

    # -- RatingSystem interface ---------------------------------------------------
    def update_period(self, matches: list[Match]) -> None:
        for m in matches:
            teams = [[self.get(p) for p in t] for t in m.teams]
            post = self.rate(teams, m.ranks)
            for t, members in enumerate(m.teams):
                for p, g in zip(members, post[t]):
                    self.ratings[p] = g
        self.count(matches)
        for p in {p for m in matches for p in m.players}:
            self.history.setdefault(p, []).append((self._period, self.ratings[p].mu))
        self._period += 1

    def leaderboard(self) -> list[Row]:
        rows = []
        for p in self.games:
            g = self.get(p)
            rows.append(Row(p, g.mu - 3 * g.sigma, self.games[p], {"mu": g.mu, "sigma": g.sigma}))
        return sorted(rows, key=lambda r: (-r.rating, r.name))
