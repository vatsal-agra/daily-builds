"""Match-file format: parsing and writing.

One match per line.  Teams are separated by ``>`` (left finished ahead) or
``=`` (tie); team members are joined with ``+``.  A leading ``*`` marks the
home side.  Score notation ``alice 3-1 bob`` is also accepted for two sides.

    # comments start with '#'
    @ week 1                 <- starts a new rating period (label optional)
    alice > bob              <- alice beat bob
    carol = dave             <- draw
    *erin > frank            <- erin, at home, beat frank
    ann > bea = cid > dan    <- four-way race, bea and cid tied for 2nd
    ann+bea > cid+dan        <- team game
    alice 1/2-1/2 bob        <- draw in score notation
    alice 2-3 bob            <- bob won

Names may contain letters (any script), digits, ``_ - . '`` and must not start
with ``-`` ``.`` or ``'``; they are case-sensitive.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

NAME_RE = re.compile(r"^[^\W][\w.'\-]*$")
SCORE_RE = re.compile(
    r"^\s*(\*?)(\S+)\s+(\d+(?:\.\d+)?|1/2|½)\s*[-:]\s*(\d+(?:\.\d+)?|1/2|½)\s+(\*?)(\S+)\s*$"
)


class MatchFormatError(ValueError):
    """Raised for malformed match input; message names the line."""


@dataclass
class Match:
    teams: list[tuple[str, ...]]          # in finishing order (best first)
    ranks: list[int]                      # 0 = first; equal values = tie
    period: int = 0                       # rating-period index
    home: int | None = None               # index into teams of the home side
    line: int = 0

    @property
    def players(self) -> list[str]:
        return [p for t in self.teams for p in t]

    def is_head_to_head(self) -> bool:
        return len(self.teams) == 2 and all(len(t) == 1 for t in self.teams)

    def score_for(self, i: int, j: int) -> float:
        """Score of team i against team j: 1 win, 0.5 tie, 0 loss."""
        if self.ranks[i] < self.ranks[j]:
            return 1.0
        if self.ranks[i] > self.ranks[j]:
            return 0.0
        return 0.5

    def to_line(self) -> str:
        out = []
        for idx, team in enumerate(self.teams):
            s = ("*" if self.home == idx else "") + "+".join(team)
            if idx > 0:
                out.append("=" if self.ranks[idx] == self.ranks[idx - 1] else ">")
            out.append(s)
        return " ".join(out)


@dataclass
class MatchLog:
    matches: list[Match] = field(default_factory=list)
    period_labels: list[str] = field(default_factory=list)
    explicit_periods: bool = False

    @property
    def players(self) -> list[str]:
        seen: dict[str, None] = {}
        for m in self.matches:
            for p in m.players:
                seen.setdefault(p, None)
        return list(seen)

    def periods(self) -> list[list[Match]]:
        """Matches grouped by rating period, in order (empty periods kept)."""
        n = max([m.period for m in self.matches], default=-1) + 1
        n = max(n, len(self.period_labels))
        groups: list[list[Match]] = [[] for _ in range(n)]
        for m in self.matches:
            groups[m.period].append(m)
        return groups

    def to_text(self) -> str:
        lines = []
        by_period = self.periods()
        for idx, group in enumerate(by_period):
            if self.explicit_periods:
                label = self.period_labels[idx] if idx < len(self.period_labels) else ""
                lines.append(f"@ {label}".rstrip())
            lines.extend(m.to_line() for m in group)
        return "\n".join(lines) + "\n"


def _check_name(name: str, lineno: int) -> str:
    if not NAME_RE.match(name):
        raise MatchFormatError(f"line {lineno}: invalid player name {name!r}")
    return name


def _parse_score(tok: str) -> float:
    return 0.5 if tok in ("1/2", "½") else float(tok)


def parse_line(text: str, lineno: int = 0, period: int = 0) -> Match:
    m = SCORE_RE.match(text)
    if m and ">" not in text and "=" not in text:
        h1, a, sa, sb, h2, b = m.groups()
        a, b = _check_name(a, lineno), _check_name(b, lineno)
        if a == b:
            raise MatchFormatError(f"line {lineno}: {a!r} cannot play themselves")
        if h1 and h2:
            raise MatchFormatError(f"line {lineno}: only one side can be home")
        x, y = _parse_score(sa), _parse_score(sb)
        home_first = 0 if h1 else (1 if h2 else None)
        if x > y:
            return Match([(a,), (b,)], [0, 1], period, home_first, lineno)
        if y > x:
            home = None if home_first is None else 1 - home_first
            return Match([(b,), (a,)], [0, 1], period, home, lineno)
        return Match([(a,), (b,)], [0, 0], period, home_first, lineno)

    tokens = re.split(r"\s*([>=])\s*", text.strip())
    sides, seps = tokens[0::2], tokens[1::2]
    if len(sides) < 2:
        raise MatchFormatError(
            f"line {lineno}: expected at least two sides separated by '>' or '=', got {text.strip()!r}"
        )
    teams: list[tuple[str, ...]] = []
    home = None
    seen: set[str] = set()
    for idx, side in enumerate(sides):
        side = side.strip()
        if not side:
            raise MatchFormatError(f"line {lineno}: empty side in {text.strip()!r}")
        if side.startswith("*"):
            if home is not None:
                raise MatchFormatError(f"line {lineno}: only one side can be home")
            home = idx
            side = side[1:]
        if any(not p.strip() for p in side.split("+")):
            raise MatchFormatError(f"line {lineno}: empty team member in {side!r}")
        members = tuple(_check_name(p.strip(), lineno) for p in side.split("+"))
        for p in members:
            if p in seen:
                raise MatchFormatError(f"line {lineno}: player {p!r} appears twice")
            seen.add(p)
        teams.append(members)
    ranks = [0]
    for idx, sep in enumerate(seps):
        ranks.append(ranks[-1] if sep == "=" else idx + 1)
    return Match(teams, ranks, period, home, lineno)


def parse(text: str) -> MatchLog:
    log = MatchLog()
    lines = [(n, raw.split("#", 1)[0].strip()) for n, raw in enumerate(text.splitlines(), 1)]
    lines = [(n, l) for n, l in lines if l]
    log.explicit_periods = any(l.startswith("@") for _, l in lines)
    period = -1
    if log.explicit_periods and not lines[0][1].startswith("@"):
        period = 0                      # matches before the first marker
        log.period_labels.append("period 1")
    for lineno, line in lines:
        if line.startswith("@"):
            period += 1
            log.period_labels.append(line[1:].strip() or f"period {period + 1}")
            continue
        if not log.explicit_periods:
            period += 1                 # no markers: every match is its own period
            log.period_labels.append(f"match {period + 1}")
        log.matches.append(parse_line(line, lineno, period))
    return log


def load(path: str) -> MatchLog:
    try:
        with open(path, encoding="utf-8-sig") as fh:
            return parse(fh.read())
    except OSError as e:
        raise MatchFormatError(f"cannot read {path}: {e.strerror}") from None
