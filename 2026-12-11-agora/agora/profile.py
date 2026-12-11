"""Ballot profiles: the data model, parsers and pairwise analysis.

A *ranked* ballot is a sequence of groups of candidate indices, best first.
Candidates in the same group are tied; candidates the voter did not list are
treated as tied with each other below every listed candidate.

A *score* ballot gives every candidate an integer score in 0..max_score
(approval ballots are score ballots with max_score = 1).  A score ballot also
carries the ranking implied by its scores, so every ranked method can run on
score ballots too.

All weights are exact (int or Fraction).
"""
from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from fractions import Fraction
from typing import Iterable, Sequence

Number = int | Fraction


class ProfileError(ValueError):
    """An input could not be parsed or is internally inconsistent."""

    def __init__(self, msg: str, line: int | None = None):
        self.line = line
        super().__init__(f"line {line}: {msg}" if line is not None else msg)


def _num(x) -> Number:
    """Normalise a weight to int when it is integral."""
    if isinstance(x, Fraction) and x.denominator == 1:
        return x.numerator
    return x


@dataclass(frozen=True)
class Ballot:
    ranking: tuple[frozenset[int], ...]
    weight: Number = 1
    scores: tuple[int, ...] | None = None

    def key(self):
        return (self.ranking, self.scores)

    def with_weight(self, w: Number) -> "Ballot":
        return Ballot(self.ranking, _num(w), self.scores)

    def positions(self, n: int) -> list[int]:
        """Group index of every candidate (unlisted candidates share the last index)."""
        pos = [len(self.ranking)] * n
        for i, g in enumerate(self.ranking):
            for c in g:
                pos[c] = i
        return pos

    def prefers(self, a: int, b: int, n: int) -> bool:
        if self.scores is not None:
            return self.scores[a] > self.scores[b]
        p = self.positions(n)
        return p[a] < p[b]


def ranking_from_scores(scores: Sequence[int]) -> tuple[frozenset[int], ...]:
    """Ranking implied by scores; score-0 candidates are left unranked (tied last)."""
    levels = sorted({s for s in scores if s > 0}, reverse=True)
    return tuple(frozenset(c for c, s in enumerate(scores) if s == lv) for lv in levels)


_NAME_RE = re.compile(r"^[^\s>=,{}:#\"][^>=,{}:#\"]*$")


def _check_name(name: str, line: int | None) -> str:
    name = name.strip()
    if not name:
        raise ProfileError("empty candidate name", line)
    if not _NAME_RE.match(name):
        raise ProfileError(f"invalid candidate name {name!r}", line)
    if re.fullmatch(r"[0-9.]+", name):
        raise ProfileError(f"candidate names cannot be pure numbers: {name!r}", line)
    return name


@dataclass
class Profile:
    candidates: list[str]
    ballots: list[Ballot] = field(default_factory=list)
    kind: str = "ranked"            # "ranked" or "score"
    max_score: int = 5
    seats: int = 1
    title: str = ""
    tiebreak: list[int] | None = None   # candidate indices, most favoured first

    # ------------------------------------------------------------------ basics
    @property
    def n(self) -> int:
        return len(self.candidates)

    def total_weight(self) -> Number:
        return _num(sum((b.weight for b in self.ballots), 0))

    def index(self, name: str) -> int:
        try:
            return self.candidates.index(name)
        except ValueError:
            raise ProfileError(f"unknown candidate {name!r}") from None

    def tiebreak_order(self) -> list[int]:
        return list(self.tiebreak) if self.tiebreak else list(range(self.n))

    def copy(self, ballots: list[Ballot] | None = None) -> "Profile":
        return Profile(list(self.candidates), list(self.ballots if ballots is None else ballots),
                       self.kind, self.max_score, self.seats, self.title,
                       list(self.tiebreak) if self.tiebreak else None)

    def compressed(self) -> "Profile":
        """Merge identical ballots (summing weights), keeping first-seen order."""
        acc: dict = {}
        for b in self.ballots:
            if b.weight == 0:
                continue
            k = b.key()
            if k in acc:
                acc[k] = acc[k].with_weight(acc[k].weight + b.weight)
            else:
                acc[k] = b
        return self.copy(list(acc.values()))

    def validate(self) -> None:
        if self.n < 1:
            raise ProfileError("profile has no candidates")
        if len(set(self.candidates)) != self.n:
            raise ProfileError("duplicate candidate names")
        if self.seats < 1:
            raise ProfileError("seats must be at least 1")
        if self.tiebreak is not None and sorted(self.tiebreak) != list(range(self.n)):
            raise ProfileError("tiebreak must list every candidate exactly once")
        for b in self.ballots:
            if b.weight < 0:
                raise ProfileError("negative ballot weight")
            seen: set[int] = set()
            for g in b.ranking:
                if not g or g & seen:
                    raise ProfileError("malformed ranking (empty group or repeated candidate)")
                if any(c < 0 or c >= self.n for c in g):
                    raise ProfileError("ranking references an unknown candidate")
                seen |= g
            if b.scores is not None:
                if len(b.scores) != self.n or any(s < 0 or s > self.max_score for s in b.scores):
                    raise ProfileError("score out of range")

    # ---------------------------------------------------------------- pairwise
    def pairwise(self, remaining: Iterable[int] | None = None) -> list[list[Number]]:
        """d[x][y] = total weight of ballots strictly preferring x to y."""
        n = self.n
        d = [[0] * n for _ in range(n)]
        rem = sorted(remaining) if remaining is not None else list(range(n))
        for b in self.ballots:
            if b.weight == 0:
                continue
            if b.scores is not None:
                key = b.scores
                for x in rem:
                    for y in rem:
                        if key[x] > key[y]:
                            d[x][y] += b.weight
            else:
                pos = b.positions(n)
                for x in rem:
                    px = pos[x]
                    for y in rem:
                        if px < pos[y]:
                            d[x][y] += b.weight
        return [[_num(v) for v in row] for row in d]

    def condorcet_winner(self, remaining=None) -> int | None:
        rem = list(remaining) if remaining is not None else list(range(self.n))
        d = self.pairwise(rem)
        for x in rem:
            if all(d[x][y] > d[y][x] for y in rem if y != x):
                return x
        return None

    def condorcet_loser(self, remaining=None) -> int | None:
        rem = list(remaining) if remaining is not None else list(range(self.n))
        if len(rem) < 2:
            return None
        d = self.pairwise(rem)
        for x in rem:
            if all(d[x][y] < d[y][x] for y in rem if y != x):
                return x
        return None

    def smith_set(self, remaining=None) -> list[int]:
        """Smallest non-empty set whose members all beat every outsider."""
        rem = list(remaining) if remaining is not None else list(range(self.n))
        d = self.pairwise(rem)
        reach = {x: {y for y in rem if y != x and d[x][y] >= d[y][x]} for x in rem}
        _closure(reach, rem)
        return sorted(x for x in rem if all(y in reach[x] for y in rem if y != x))

    def schwartz_set(self, remaining=None) -> list[int]:
        """Union of minimal undominated sets under the strict 'beats' relation."""
        rem = list(remaining) if remaining is not None else list(range(self.n))
        d = self.pairwise(rem)
        reach = {x: {y for y in rem if y != x and d[x][y] > d[y][x]} for x in rem}
        _closure(reach, rem)
        # x is in the Schwartz set iff everyone who can (transitively) beat x
        # is also (transitively) beaten by x.
        return sorted(x for x in rem
                      if not any(x in reach[y] and y not in reach[x] for y in rem if y != x))

    # ------------------------------------------------------------- transforms
    def without(self, removed: Iterable[int]) -> "Profile":
        """Delete candidates entirely (re-indexing the rest)."""
        removed = set(removed)
        keep = [c for c in range(self.n) if c not in removed]
        remap = {c: i for i, c in enumerate(keep)}
        out = []
        for b in self.ballots:
            if b.scores is not None:
                sc = tuple(b.scores[c] for c in keep)
                out.append(Ballot(ranking_from_scores(sc), b.weight, sc))
            else:
                rk = tuple(frozenset(remap[c] for c in g if c in remap) for g in b.ranking)
                out.append(Ballot(tuple(g for g in rk if g), b.weight))
        p = Profile([self.candidates[c] for c in keep], out, self.kind, self.max_score,
                    min(self.seats, max(1, len(keep))), self.title,
                    [remap[c] for c in self.tiebreak if c in remap] if self.tiebreak else None)
        return p

    # ---------------------------------------------------------- serialisation
    def ballot_text(self, b: Ballot) -> str:
        if b.scores is not None:
            if self.max_score == 1:
                body = "{" + ", ".join(self.candidates[c] for c in range(self.n) if b.scores[c]) + "}"
            else:
                body = ", ".join(f"{self.candidates[c]}={b.scores[c]}" for c in range(self.n))
        else:
            if not b.ranking:
                body = "-"
            else:
                body = " > ".join(" = ".join(self.candidates[c] for c in sorted(g)) for g in b.ranking)
        return f"{b.weight}: {body}"

    def to_text(self) -> str:
        lines = []
        if self.title:
            lines.append(f"title: {self.title}")
        lines.append("candidates: " + ", ".join(self.candidates))
        if self.seats != 1:
            lines.append(f"seats: {self.seats}")
        if self.kind == "score" and self.max_score != 1:
            lines.append(f"max-score: {self.max_score}")
        if self.tiebreak:
            lines.append("tiebreak: " + ", ".join(self.candidates[c] for c in self.tiebreak))
        for b in self.ballots:
            if b.weight:
                lines.append(self.ballot_text(b))
        return "\n".join(lines) + "\n"

    def summary(self) -> dict:
        return {"title": self.title, "candidates": self.candidates, "kind": self.kind,
                "max_score": self.max_score if self.kind == "score" else None,
                "seats": self.seats, "ballots": len(self.ballots),
                "voters": str(self.total_weight())}


def _closure(reach: dict, nodes: list) -> None:
    for k in nodes:
        for i in nodes:
            if k in reach[i]:
                reach[i] |= reach[k] - {i}


# =========================================================================
# Parsers
# =========================================================================

def _parse_weight(s: str, line: int) -> Number:
    s = s.strip()
    try:
        if "/" in s:
            w = Fraction(s)
        elif "." in s:
            w = Fraction(s)
        else:
            w = int(s)
    except (ValueError, ZeroDivisionError):
        raise ProfileError(f"invalid weight {s!r}", line) from None
    if w < 0:
        raise ProfileError("weight must be non-negative", line)
    return _num(Fraction(w))


_SCORE_ITEM = re.compile(r"^(.+?)\s*=\s*(-?\d+)$")


def parse_text(text: str) -> Profile:
    """Parse the Agora text format.

    Directives (optional, before or between ballots)::

        title: My election
        candidates: Alice, Bob, Carol
        seats: 2
        max-score: 5
        tiebreak: Bob, Alice, Carol

    Ballot lines (weight optional, default 1)::

        12: Alice > Bob = Carol      ranked, with a tie
        Bob                          truncated ballot, weight 1
        3: Alice=5, Bob=2, Carol=0   score ballot
        4: {Alice, Carol}            approval ballot
    """
    candidates: list[str] = []
    declared = False
    title, seats, max_score, tiebreak_names = "", 1, None, None
    raw: list[tuple[int, Number, str, object]] = []   # (line, weight, kind, payload)
    kinds: set[str] = set()

    def cand(name: str, line: int) -> int:
        name = _check_name(name, line)
        if name not in candidates:
            if declared:
                raise ProfileError(f"candidate {name!r} is not in the declared candidate list", line)
            candidates.append(name)
        return candidates.index(name)

    for ln, rawline in enumerate(text.splitlines(), 1):
        line = rawline.split("#", 1)[0].strip()
        if not line:
            continue
        m = re.match(r"^(title|candidates|seats|max-score|tiebreak)\s*:(.*)$", line, re.I)
        if m:
            key, val = m.group(1).lower(), m.group(2).strip()
            if key == "title":
                title = val
            elif key == "candidates":
                if raw:
                    raise ProfileError("candidates: must come before the first ballot", ln)
                names = [_check_name(x, ln) for x in val.split(",") if x.strip()]
                if len(set(names)) != len(names):
                    raise ProfileError("duplicate name in candidates list", ln)
                if not names:
                    raise ProfileError("empty candidates list", ln)
                candidates, declared = names, True
            elif key == "seats":
                if not val.isdigit() or int(val) < 1:
                    raise ProfileError("seats must be a positive integer", ln)
                seats = int(val)
            elif key == "max-score":
                if not val.isdigit() or int(val) < 1:
                    raise ProfileError("max-score must be a positive integer", ln)
                max_score = int(val)
            else:
                tiebreak_names = (ln, [x.strip() for x in val.split(",") if x.strip()])
            continue
        weight: Number = 1
        m = re.match(r"^([^:>={}]+?)\s*:(.*)$", line)   # names cannot contain ':', so this is a weight
        if m:
            weight = _parse_weight(m.group(1), ln)
            line = m.group(2).strip()
        if not line:
            raise ProfileError("ballot has a weight but no preferences", ln)
        if line == "-":                      # explicit blank ballot
            raw.append((ln, weight, "ranked", []))
            kinds.add("ranked")
            continue
        if line.startswith("{"):
            if not line.endswith("}"):
                raise ProfileError("approval ballot must end with '}'", ln)
            names = [x for x in line[1:-1].split(",") if x.strip()]
            idx = [cand(x, ln) for x in names]
            if len(set(idx)) != len(idx):
                raise ProfileError("candidate listed twice", ln)
            raw.append((ln, weight, "approval", idx))
            kinds.add("score")
            continue
        items = [x.strip() for x in line.split(",")]
        if ">" not in line and all(_SCORE_ITEM.match(x) for x in items):
            sc = {}
            for it in items:
                mm = _SCORE_ITEM.match(it)
                c = cand(mm.group(1), ln)
                if c in sc:
                    raise ProfileError("candidate scored twice", ln)
                v = int(mm.group(2))
                if v < 0:
                    raise ProfileError("scores must be non-negative", ln)
                sc[c] = v
            raw.append((ln, weight, "score", sc))
            kinds.add("score")
            continue
        if "," in line:
            raise ProfileError("unexpected ',' in ranked ballot (use '>' and '=')", ln)
        groups = []
        seen: set[int] = set()
        for part in line.split(">"):
            names = [x for x in part.split("=")]
            if any(not x.strip() for x in names):
                raise ProfileError("empty name in ranking", ln)
            g = set()
            for x in names:
                c = cand(x, ln)
                if c in seen or c in g:
                    raise ProfileError(f"candidate {candidates[c]!r} ranked twice", ln)
                g.add(c)
            seen |= g
            groups.append(frozenset(g))
        raw.append((ln, weight, "ranked", groups))
        kinds.add("ranked")

    if not candidates:
        raise ProfileError("no candidates found")
    if len(kinds) > 1:
        raise ProfileError("cannot mix ranked ballots with score/approval ballots in one profile")
    kind = kinds.pop() if kinds else "ranked"
    n = len(candidates)
    ballots = []
    if kind == "score":
        if max_score is None:
            max_score = max([max(p.values(), default=0) for _, _, k, p in raw if k == "score"] + [1])
        for ln, w, k, p in raw:
            if k == "approval":
                if max_score != 1:
                    raise ProfileError("approval ballots require max-score 1 (do not mix with score ballots)", ln)
                sc = tuple(1 if c in p else 0 for c in range(n))
            else:
                if any(v > max_score for v in p.values()):
                    raise ProfileError(f"score above max-score {max_score}", ln)
                sc = tuple(p.get(c, 0) for c in range(n))
            ballots.append(Ballot(ranking_from_scores(sc), w, sc))
    else:
        for ln, w, k, p in raw:
            ballots.append(Ballot(tuple(p), w))
    tb = None
    if tiebreak_names:
        ln, names = tiebreak_names
        try:
            tb = [candidates.index(_check_name(x, ln)) for x in names]
        except ValueError:
            raise ProfileError("tiebreak names an unknown candidate", ln) from None
        if sorted(tb) != list(range(n)):
            raise ProfileError("tiebreak must list every candidate exactly once", ln)
    p = Profile(candidates, ballots, kind, max_score or 5, seats, title, tb)
    p.validate()
    return p


def parse_blt(text: str) -> Profile:
    """Parse the BLT format used by STV counting software.

    ``n seats`` / optional ``-c`` withdrawn lines / ``weight p1 p2 ... 0`` lines
    (``=`` joins tied preferences, optional ``(id)`` prefix) / ``0`` /
    n quoted names / quoted title.
    """
    tokens: list[tuple[int, str]] = []
    for ln, line in enumerate(text.splitlines(), 1):
        for tok in re.findall(r'"[^"]*"|\S+', line.split("#", 1)[0] if not line.lstrip().startswith('"') else line):
            tokens.append((ln, tok))
    pos = 0

    def nxt(what: str) -> tuple[int, str]:
        nonlocal pos
        if pos >= len(tokens):
            raise ProfileError(f"BLT ended early (expected {what})")
        pos += 1
        return tokens[pos - 1]

    ln, t = nxt("candidate count")
    if not t.isdigit() or int(t) < 1:
        raise ProfileError("first number must be the candidate count", ln)
    n = int(t)
    ln, t = nxt("seat count")
    if not t.isdigit() or int(t) < 1:
        raise ProfileError("second number must be the seat count", ln)
    seats = int(t)
    withdrawn: set[int] = set()
    while pos < len(tokens) and tokens[pos][1].startswith("-"):
        ln, t = nxt("withdrawn")
        try:
            c = -int(t)
        except ValueError:
            raise ProfileError(f"bad withdrawn candidate {t!r}", ln) from None
        if not 1 <= c <= n:
            raise ProfileError("withdrawn candidate out of range", ln)
        withdrawn.add(c - 1)
    raw = []
    while True:
        ln, t = nxt("ballot or 0")
        if t.startswith("("):
            ln, t = nxt("ballot weight")
        if t == "0":
            break
        w = _parse_weight(t, ln)
        groups = []
        seen: set[int] = set()
        while True:
            ln2, t2 = nxt("preference or 0")
            if t2 == "0":
                break
            if t2 == "-":       # skipped preference
                continue
            g = set()
            for part in t2.split("="):
                if not part.isdigit() or not 1 <= int(part) <= n:
                    raise ProfileError(f"bad preference {t2!r}", ln2)
                c = int(part) - 1
                if c in seen or c in g:
                    raise ProfileError("candidate ranked twice on a ballot", ln2)
                g.add(c)
            seen |= g
            groups.append(frozenset(g))
        raw.append((w, groups))
    names = []
    for i in range(n):
        ln, t = nxt("candidate name")
        if not (t.startswith('"') and t.endswith('"')):
            raise ProfileError("candidate names must be quoted", ln)
        names.append(_check_name(t[1:-1], ln))
    title = ""
    if pos < len(tokens):
        ln, t = nxt("title")
        title = t.strip('"')
    if len(set(names)) != n:
        raise ProfileError("duplicate candidate names in BLT")
    p = Profile(names, [Ballot(tuple(g), w) for w, g in raw], "ranked", 5, seats, title)
    p.validate()
    if withdrawn:
        p = p.without(withdrawn)
        p.seats = seats
    return p


def parse_csv(text: str, kind: str = "rank") -> Profile:
    """CSV: header of candidate names (an optional 'count'/'weight' column).

    kind='rank': cells are rank numbers (1 = best, equal numbers = tie, blank = unranked).
    kind='score': cells are integer scores (blank = 0).
    """
    rows = list(csv.reader(io.StringIO(text)))
    rows = [r for r in rows if any(c.strip() for c in r)]
    if not rows:
        raise ProfileError("empty CSV")
    header = [h.strip() for h in rows[0]]
    wcol = None
    for i, h in enumerate(header):
        if h.lower() in ("count", "weight", "votes"):
            wcol = i
    names = [_check_name(h, 1) for i, h in enumerate(header) if i != wcol]
    if len(set(names)) != len(names):
        raise ProfileError("duplicate candidate in CSV header", 1)
    cols = [i for i in range(len(header)) if i != wcol]
    ballots = []
    max_seen = 1
    for ln, r in enumerate(rows[1:], 2):
        r = r + [""] * (len(header) - len(r))
        if len(r) > len(header):
            raise ProfileError("row has more cells than the header", ln)
        w = _parse_weight(r[wcol], ln) if wcol is not None and r[wcol].strip() else 1
        vals = []
        for ci in cols:
            cell = r[ci].strip()
            if cell == "":
                vals.append(None)
            elif re.fullmatch(r"\d+", cell):
                vals.append(int(cell))
            else:
                raise ProfileError(f"non-integer cell {cell!r}", ln)
        if kind == "rank":
            levels = sorted({v for v in vals if v is not None})
            if any(v == 0 for v in levels):
                raise ProfileError("ranks start at 1", ln)
            groups = tuple(frozenset(c for c, v in enumerate(vals) if v == lv) for lv in levels)
            ballots.append(Ballot(groups, w))
        elif kind == "score":
            sc = tuple(v or 0 for v in vals)
            max_seen = max(max_seen, max(sc, default=0))
            ballots.append(Ballot(ranking_from_scores(sc), w, sc))
        else:
            raise ProfileError("csv kind must be 'rank' or 'score'")
    p = Profile(names, ballots, "ranked" if kind == "rank" else "score", max_seen, 1, "")
    p.validate()
    return p


def load(path: str, fmt: str | None = None) -> Profile:
    with open(path, encoding="utf-8") as f:
        text = f.read()
    return parse(text, fmt or guess_format(path, text))


def guess_format(path: str, text: str) -> str:
    low = path.lower()
    if low.endswith(".blt"):
        return "blt"
    if low.endswith(".csv"):
        return "csv"
    return "text"


def parse(text: str, fmt: str = "text") -> Profile:
    if fmt == "text":
        return parse_text(text)
    if fmt == "blt":
        return parse_blt(text)
    if fmt == "csv":
        return parse_csv(text, "rank")
    if fmt == "csv-score":
        return parse_csv(text, "score")
    raise ProfileError(f"unknown format {fmt!r}")
