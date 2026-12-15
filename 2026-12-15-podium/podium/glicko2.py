"""Glicko-2 (Mark Glickman, "Example of the Glicko-2 system", 2012).

Each player has a rating r, a rating deviation RD (uncertainty) and a
volatility sigma (how erratic their results are).  All games in one rating
period are processed together against the ratings at the start of the
period; the volatility is found by the Illinois-variant regula falsi of
step 5.1 of the paper.

Period handling:
* With ``@`` period markers in the match file, every player who sits out a
  period has their RD grow: phi' = sqrt(phi^2 + sigma^2) (capped at the
  initial RD).
* Without markers, every match is its own period and idle players are left
  alone (otherwise RD would balloon simply because *other* people played).

N-side matches are decomposed into pairwise games.  Teams are not supported.
"""

from __future__ import annotations

import math

from .base import RatingSystem, Row, pairwise
from .matches import Match, MatchLog

SCALE = 173.7178


def g(phi: float) -> float:
    return 1.0 / math.sqrt(1.0 + 3.0 * phi * phi / (math.pi * math.pi))


def E(mu: float, mu_j: float, phi_j: float) -> float:
    x = max(-700.0, min(700.0, -g(phi_j) * (mu - mu_j)))
    return 1.0 / (1.0 + math.exp(x))


def new_volatility(sigma: float, phi: float, v: float, delta: float, tau: float,
                   eps: float = 1e-6) -> float:
    a = math.log(sigma * sigma)

    def f(x: float) -> float:
        ex = math.exp(x)
        num = ex * (delta * delta - phi * phi - v - ex)
        den = 2.0 * (phi * phi + v + ex) ** 2
        return num / den - (x - a) / (tau * tau)

    A = a
    if delta * delta > phi * phi + v:
        B = math.log(delta * delta - phi * phi - v)
    else:
        k = 1
        while f(a - k * tau) < 0:
            k += 1
        B = a - k * tau
    fA, fB = f(A), f(B)
    for _ in range(200):
        if abs(B - A) <= eps:
            break
        C = A + (A - B) * fA / (fB - fA)
        fC = f(C)
        if fC * fB <= 0:
            A, fA = B, fB
        else:
            fA /= 2.0
        B, fB = C, fC
    return math.exp(A / 2.0)


def rate(r: float, rd: float, sigma: float,
         games: list[tuple[float, float, float]], tau: float = 0.5,
         max_rd: float = 350.0) -> tuple[float, float, float]:
    """One Glicko-2 rating-period update.

    ``games`` holds (opponent rating, opponent RD, score).  Returns the new
    (rating, RD, volatility).
    """
    mu, phi = (r - 1500.0) / SCALE, rd / SCALE
    if not games:
        phi2 = min(math.sqrt(phi * phi + sigma * sigma), max_rd / SCALE)
        return r, phi2 * SCALE, sigma
    v_inv = 0.0
    dsum = 0.0
    for r_j, rd_j, s in games:
        mu_j, phi_j = (r_j - 1500.0) / SCALE, rd_j / SCALE
        gj = g(phi_j)
        e = E(mu, mu_j, phi_j)
        v_inv += gj * gj * e * (1.0 - e)
        dsum += gj * (s - e)
    v = 1.0 / v_inv
    delta = v * dsum
    sigma2 = new_volatility(sigma, phi, v, delta, tau)
    phi_star = math.sqrt(phi * phi + sigma2 * sigma2)
    phi2 = 1.0 / math.sqrt(1.0 / (phi_star * phi_star) + 1.0 / v)
    mu2 = mu + phi2 * phi2 * dsum
    return mu2 * SCALE + 1500.0, min(phi2 * SCALE, max_rd), sigma2


class Glicko2(RatingSystem):
    name = "glicko2"

    def __init__(self, tau: float = 0.5, initial: float = 1500.0, rd: float = 350.0,
                 sigma: float = 0.06, home: float = 0.0) -> None:
        super().__init__()
        if not 1e-3 <= tau <= 10:
            raise ValueError("Glicko-2 tau must be between 0.001 and 10 (Glickman suggests 0.3-1.2)")
        if not (0 < rd <= 1000 and 0 < sigma <= 1):
            raise ValueError("Glicko-2 RD must be in (0, 1000] and volatility in (0, 1]")
        if not math.isfinite(home) or abs(home) > 1000:
            raise ValueError("home advantage must be between -1000 and 1000 rating points")
        self.tau, self.initial, self.rd0, self.sigma0, self.home = tau, initial, rd, sigma, home
        self.state: dict[str, tuple[float, float, float]] = {}
        self.history: dict[str, list[tuple[int, float]]] = {}
        self.decay_idle = False
        self._period = 0

    def get(self, p: str) -> tuple[float, float, float]:
        return self.state.get(p, (self.initial, self.rd0, self.sigma0))

    def fit(self, log: MatchLog) -> "Glicko2":
        self.decay_idle = log.explicit_periods
        return super().fit(log)

    def expected(self, a, b, home=None) -> float:
        ra, rda, _ = self.get(a[0])
        rb, rdb, _ = self.get(b[0])
        if home == 0:
            ra += self.home
        elif home == 1:
            rb += self.home
        phi = math.sqrt(rda * rda + rdb * rdb) / SCALE
        return E((ra - 1500) / SCALE, (rb - 1500) / SCALE, phi)

    def update_period(self, matches: list[Match]) -> None:
        games: dict[str, list[tuple[float, float, float]]] = {}
        for m in matches:
            for i, j, s in pairwise(m):
                a, b = m.teams[i][0], m.teams[j][0]
                ra, rda, _ = self.get(a)
                rb, rdb, _ = self.get(b)
                # home advantage h: each player sees the opponent's rating shifted
                # by the venue, i.e. a's view of b is rb - h if a is home, rb + h
                # if b is home (equivalent to E(ra + h, rb) for the home side)
                shift = self.home if m.home == j else (-self.home if m.home == i else 0.0)
                games.setdefault(a, []).append((rb + shift, rdb, s))
                games.setdefault(b, []).append((ra - shift, rda, 1.0 - s))
        players = set(self.state) | set(games) if self.decay_idle else set(games)
        new = {}
        for p in players:
            r, rd, sig = self.get(p)
            new[p] = rate(r, rd, sig, games.get(p, []), self.tau, self.rd0)
        self.state.update(new)
        self.count(matches)
        for p in games:
            self.history.setdefault(p, []).append((self._period, self.state[p][0]))
        self._period += 1

    def leaderboard(self) -> list[Row]:
        rows = []
        for p in self.games:
            r, rd, sig = self.get(p)
            rows.append(Row(p, r, self.games[p], {"rd": rd, "volatility": sig}))
        return sorted(rows, key=lambda r: (-r.rating, r.name))
