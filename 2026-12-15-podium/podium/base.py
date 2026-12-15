"""Shared interface for rating systems."""

from __future__ import annotations

from dataclasses import dataclass, field

from .matches import Match, MatchLog


class RatingError(ValueError):
    """A match the chosen system cannot rate (e.g. teams in Glicko-2)."""


@dataclass
class Row:
    name: str
    rating: float          # value used for ranking
    games: int
    extra: dict = field(default_factory=dict)


class RatingSystem:
    name = "base"
    #: whether team matches (more than one player per side) are supported
    supports_teams = False

    def __init__(self) -> None:
        self.games: dict[str, int] = {}

    # -- to implement -----------------------------------------------------
    def update_period(self, matches: list[Match]) -> None:
        raise NotImplementedError

    def expected(self, a: tuple[str, ...], b: tuple[str, ...], home: int | None = None) -> float:
        """Expected score of side ``a`` vs side ``b`` (P(win) + P(draw)/2).

        ``home`` is 0 if ``a`` is at home, 1 if ``b`` is, else None.
        """
        raise NotImplementedError

    def leaderboard(self) -> list[Row]:
        raise NotImplementedError

    # -- shared -------------------------------------------------------------
    def check(self, match: Match) -> None:
        if not self.supports_teams and any(len(t) > 1 for t in match.teams):
            raise RatingError(
                f"line {match.line}: {self.name} rates individuals only; "
                f"team matches need TrueSkill (--system trueskill)"
            )

    def count(self, matches: list[Match]) -> None:
        for m in matches:
            for p in m.players:
                self.games[p] = self.games.get(p, 0) + 1

    def fit(self, log: MatchLog) -> "RatingSystem":
        for group in log.periods():
            for m in group:
                self.check(m)
        for group in log.periods():
            self.update_period(group)
        return self

    def known(self, player: str) -> bool:
        return player in self.games


def pairwise(match: Match):
    """Decompose an N-side match into (i, j, score_i) for every pair i<j."""
    n = len(match.teams)
    for i in range(n):
        for j in range(i + 1, n):
            yield i, j, match.score_for(i, j)
