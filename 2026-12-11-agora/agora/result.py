"""Result objects and deterministic, logged tie-breaking."""
from __future__ import annotations

from dataclasses import dataclass, field
from fractions import Fraction
from typing import Any

from .profile import Profile


def fmt_num(x) -> str:
    """Human formatting of exact numbers: ints stay ints, fractions get 4 decimals."""
    if isinstance(x, bool):
        return str(x)
    if isinstance(x, int):
        return str(x)
    if isinstance(x, Fraction):
        if x.denominator == 1:
            return str(x.numerator)
        return f"{float(x):.4f}".rstrip("0").rstrip(".")
    if isinstance(x, float):
        return f"{x:.4f}".rstrip("0").rstrip(".")
    from decimal import Decimal
    if isinstance(x, Decimal):
        return fmt_num(float(x))
    return str(x)


def jsonable(x: Any) -> Any:
    if isinstance(x, Fraction):
        return x.numerator if x.denominator == 1 else float(x)
    if isinstance(x, dict):
        return {str(k): jsonable(v) for k, v in x.items()}
    if isinstance(x, (list, tuple, set, frozenset)):
        return [jsonable(v) for v in x]
    try:
        from decimal import Decimal
        if isinstance(x, Decimal):
            return float(x)
    except ImportError:  # pragma: no cover
        pass
    return x


@dataclass
class Round:
    title: str
    tally: dict[int, Any] = field(default_factory=dict)     # candidate -> value
    elected: list[int] = field(default_factory=list)
    eliminated: list[int] = field(default_factory=list)
    note: str = ""
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class Result:
    method: str
    candidates: list[str]
    winners: list[int]
    ranking: list[list[int]] | None = None       # social order, groups of tied candidates
    rounds: list[Round] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    tiebreaks: list[str] = field(default_factory=list)
    scores: dict[int, Any] | None = None           # final headline tally if meaningful

    @property
    def winner(self) -> int:
        return self.winners[0]

    def names(self, cs) -> list[str]:
        return [self.candidates[c] for c in cs]

    def to_dict(self) -> dict:
        C = self.candidates
        return {
            "method": self.method,
            "winners": [C[c] for c in self.winners],
            "ranking": [[C[c] for c in g] for g in self.ranking] if self.ranking else None,
            "scores": {C[c]: jsonable(v) for c, v in self.scores.items()} if self.scores else None,
            "rounds": [{
                "title": r.title,
                "tally": {C[c]: jsonable(v) for c, v in r.tally.items()},
                "elected": [C[c] for c in r.elected],
                "eliminated": [C[c] for c in r.eliminated],
                "note": r.note,
                **({"extra": jsonable(r.extra)} if r.extra else {}),
            } for r in self.rounds],
            "notes": self.notes,
            "tiebreaks": self.tiebreaks,
        }

    def explain(self) -> str:
        C = self.candidates
        out = [f"== {self.method} =="]
        for i, r in enumerate(self.rounds, 1):
            line = f"  [{i}] {r.title}"
            if r.tally:
                items = sorted(r.tally.items(), key=lambda kv: (-_sortkey(kv[1]), kv[0]))
                line += ": " + ", ".join(f"{C[c]} {fmt_num(v)}" for c, v in items)
            out.append(line)
            if r.elected:
                out.append(f"      elected: {', '.join(C[c] for c in r.elected)}")
            if r.eliminated:
                out.append(f"      eliminated: {', '.join(C[c] for c in r.eliminated)}")
            if r.note:
                out.append(f"      {r.note}")
            for step in r.extra.get("steps", []):
                out.append(f"      {step}")
        for t in self.tiebreaks:
            out.append(f"  tie-break: {t}")
        for n in self.notes:
            out.append(f"  note: {n}")
        label = "Winners" if len(self.winners) > 1 else "Winner"
        out.append(f"  {label}: {', '.join(C[c] for c in self.winners)}")
        if self.ranking and len(self.winners) == 1:
            out.append("  Ranking: " + " > ".join(" = ".join(C[c] for c in g) for g in self.ranking))
        return "\n".join(out)


def _sortkey(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


class TieBreaker:
    """Resolves ties by the profile's declared tiebreak order (default: listing order).

    Every resolution is recorded so results can say exactly where luck mattered.
    """

    def __init__(self, profile: Profile, log: list[str]):
        self.order = profile.tiebreak_order()
        self.rank = {c: i for i, c in enumerate(self.order)}
        self.names = profile.candidates
        self.log = log

    def best(self, tied, why: str) -> int:
        tied = sorted(set(tied), key=self.rank.__getitem__)
        if len(tied) > 1:
            self.log.append(f"{why}: {', '.join(self.names[c] for c in tied)} tied; "
                            f"{self.names[tied[0]]} chosen by tiebreak order")
        return tied[0]

    def worst(self, tied, why: str) -> int:
        tied = sorted(set(tied), key=self.rank.__getitem__)
        if len(tied) > 1:
            self.log.append(f"{why}: {', '.join(self.names[c] for c in tied)} tied; "
                            f"{self.names[tied[-1]]} chosen by tiebreak order")
        return tied[-1]

    def sort(self, cands, key, reverse=True) -> list[int]:
        """Sort by key (descending by default), ties by tiebreak order (no logging)."""
        by_rank = sorted(cands, key=self.rank.__getitem__)
        return sorted(by_rank, key=key, reverse=reverse)   # stable: ties keep tiebreak order
