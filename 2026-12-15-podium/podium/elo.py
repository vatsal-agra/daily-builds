"""Elo rating: online stochastic-gradient fit of a logistic paired-comparison model.

E_A = 1 / (1 + 10^((R_B - R_A) / 400));  R_A' = R_A + K (S_A - E_A)

* Draws score 0.5.
* ``home`` advantage (rating points) is added to the home side's rating when
  computing expectations.
* Team ratings are the mean of member ratings; every member receives the
  team's delta.
* An N-side match is decomposed into all N(N-1)/2 pairings, each with
  K / (N - 1) so a player's total stake per match stays K.
* Updates inside a match are simultaneous (computed from pre-match ratings).
"""

from __future__ import annotations

import math

from .base import RatingSystem, Row, pairwise
from .matches import Match


class Elo(RatingSystem):
    name = "elo"
    supports_teams = True

    def __init__(self, k: float = 24.0, initial: float = 1500.0, home: float = 0.0,
                 scale: float = 400.0) -> None:
        super().__init__()
        if k <= 0:
            raise ValueError("Elo K-factor must be positive")
        if scale <= 0:
            raise ValueError("Elo scale must be positive")
        if not math.isfinite(home) or abs(home) > 1000:
            raise ValueError("home advantage must be between -1000 and 1000 rating points")
        self.k, self.initial, self.home, self.scale = k, initial, home, scale
        self.ratings: dict[str, float] = {}
        self.history: dict[str, list[tuple[int, float]]] = {}
        self._period = 0

    def r(self, p: str) -> float:
        return self.ratings.get(p, self.initial)

    def team_rating(self, team: tuple[str, ...]) -> float:
        return sum(self.r(p) for p in team) / len(team)

    def _expect(self, ra: float, rb: float) -> float:
        x = max(-300.0, min(300.0, (rb - ra) / self.scale))   # no overflow
        return 1.0 / (1.0 + 10.0 ** x)

    def expected(self, a, b, home=None) -> float:
        ra, rb = self.team_rating(a), self.team_rating(b)
        if home == 0:
            ra += self.home
        elif home == 1:
            rb += self.home
        return self._expect(ra, rb)

    def update_match(self, m: Match) -> None:
        n = len(m.teams)
        k = self.k / (n - 1)
        delta = [0.0] * n
        for i, j, s in pairwise(m):
            h = None if m.home is None else (0 if m.home == i else (1 if m.home == j else None))
            e = self.expected(m.teams[i], m.teams[j], h)
            delta[i] += k * (s - e)
            delta[j] -= k * (s - e)
        for t, team in enumerate(m.teams):
            for p in team:
                self.ratings[p] = self.r(p) + delta[t]

    def update_period(self, matches: list[Match]) -> None:
        for m in matches:
            self.update_match(m)
        self.count(matches)
        for p in {p for m in matches for p in m.players}:
            self.history.setdefault(p, []).append((self._period, self.ratings[p]))
        self._period += 1

    def leaderboard(self) -> list[Row]:
        rows = [Row(p, self.r(p), self.games[p]) for p in self.games]
        return sorted(rows, key=lambda r: (-r.rating, r.name))
