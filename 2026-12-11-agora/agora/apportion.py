"""Seat apportionment: divisor and largest-remainder methods, with paradox scanners.

Everything is exact.  Huntington–Hill's geometric-mean divisor is handled by
comparing *squared* priorities v^2 / (s(s+1)), which orders parties identically
without ever taking a square root.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from fractions import Fraction


class ApportionError(ValueError):
    pass


DIVISOR = {
    "dhondt": "D'Hondt / Jefferson (divisors 1, 2, 3, ...)",
    "sainte-lague": "Sainte-Laguë / Webster (divisors 1, 3, 5, ...)",
    "modified-sainte-lague": "Modified Sainte-Laguë (first divisor 1.4)",
    "adams": "Adams (divisors 0, 1, 2, ...: every party gets one seat first)",
    "dean": "Dean (harmonic-mean divisors)",
    "huntington-hill": "Huntington–Hill (geometric-mean divisors; US House)",
}
LARGEST_REMAINDER = {
    "hamilton": "Hamilton / Hare largest remainder (quota V/h)",
    "droop-lr": "Droop largest remainder (quota floor(V/(h+1))+1)",
}
METHODS = {**DIVISOR, **LARGEST_REMAINDER}
ALIASES = {"jefferson": "dhondt", "d'hondt": "dhondt", "webster": "sainte-lague", "hare": "hamilton",
           "hh": "huntington-hill", "sl": "sainte-lague", "hare-niemeyer": "hamilton",
           "largest-remainder": "hamilton"}


def _key(method: str) -> str:
    k = method.lower().replace("_", "-").replace(" ", "-")
    k = ALIASES.get(k, k)
    if k not in METHODS:
        raise ApportionError(f"unknown apportionment method {method!r}; choose from: {', '.join(METHODS)}")
    return k


def _divisor(method: str, s: int) -> Fraction | None:
    """The divisor applied to a party currently holding s seats (None = infinite priority)."""
    if method == "dhondt":
        return Fraction(s + 1)
    if method == "sainte-lague":
        return Fraction(2 * s + 1, 2)
    if method == "modified-sainte-lague":
        return Fraction(7, 5) if s == 0 else Fraction(2 * s + 1, 2)
    if method == "adams":
        return None if s == 0 else Fraction(s)
    if method == "dean":
        return None if s == 0 else Fraction(2 * s * (s + 1), 2 * s + 1)
    if method == "huntington-hill":
        return None if s == 0 else Fraction(s * (s + 1))   # squared divisor
    raise ApportionError(method)


def _priority(method: str, v: int, s: int):
    d = _divisor(method, s)
    if d is None:
        return (1, Fraction(v))           # infinite priority; bigger party first among them
    if method == "huntington-hill":
        return (0, Fraction(v * v) / d)
    return (0, Fraction(v) / d)


@dataclass
class Apportionment:
    method: str
    label: str
    house: int
    parties: list[str]
    votes: list[int]
    seats: list[int]
    quotas: list[Fraction]
    eligible: list[bool]
    log: list[str] = field(default_factory=list)
    divisor_range: tuple[float, float] | None = None
    steps: list[str] = field(default_factory=list)

    def quota_violations(self) -> list[str]:
        out = []
        for i, name in enumerate(self.parties):
            if not self.eligible[i]:
                continue
            q = self.quotas[i]
            lo, hi = math.floor(q), math.ceil(q)
            if self.seats[i] < lo:
                out.append(f"{name} gets {self.seats[i]} seats, below its lower quota {lo} (quota {float(q):.3f})")
            elif self.seats[i] > hi:
                out.append(f"{name} gets {self.seats[i]} seats, above its upper quota {hi} (quota {float(q):.3f})")
        return out

    def to_dict(self) -> dict:
        return {"method": self.method, "label": self.label, "house": self.house,
                "rows": [{"party": p, "votes": v, "quota": float(q), "seats": s, "eligible": e}
                         for p, v, q, s, e in zip(self.parties, self.votes, self.quotas, self.seats, self.eligible)],
                "quota_violations": self.quota_violations(),
                "divisor_range": list(self.divisor_range) if self.divisor_range else None,
                "tiebreaks": self.log}

    def table(self) -> str:
        w = max([5] + [len(p) for p in self.parties])
        lines = [f"{self.label}, {self.house} seats"]
        lines.append(f"  {'party':<{w}}  {'votes':>10}  {'quota':>9}  seats")
        for p, v, q, s, e in zip(self.parties, self.votes, self.quotas, self.seats, self.eligible):
            lines.append(f"  {p:<{w}}  {v:>10}  {float(q):>9.3f}  {s:>5}" + ("" if e else "  (below threshold)"))
        if self.divisor_range:
            lo, hi = self.divisor_range
            lines.append(f"  any divisor in [{lo:.4f}, {hi:.4f}] reproduces this allocation")
        for v in self.quota_violations():
            lines.append(f"  QUOTA VIOLATION: {v}")
        for t in self.log:
            lines.append(f"  tie-break: {t}")
        return "\n".join(lines)


def apportion(parties: list[str], votes: list[int], house: int, method: str = "dhondt",
              threshold: Fraction | float = 0) -> Apportionment:
    m = _key(method)
    if len(parties) != len(votes) or not parties:
        raise ApportionError("need one vote count per party")
    if len(set(parties)) != len(parties):
        raise ApportionError("duplicate party names")
    if any((not isinstance(v, int)) or v < 0 for v in votes):
        raise ApportionError("votes must be non-negative integers")
    if not isinstance(house, int) or house < 0:
        raise ApportionError("house size must be a non-negative integer")
    threshold = Fraction(threshold).limit_denominator(10 ** 6)
    if not 0 <= threshold < 1:
        raise ApportionError("threshold must be in [0, 1)")
    total_all = sum(votes)
    if total_all == 0:
        raise ApportionError("total votes are zero")
    eligible = [v > 0 and Fraction(v, total_all) >= threshold for v in votes]
    if not any(eligible):
        raise ApportionError("no party passes the threshold")
    V = sum(v for v, e in zip(votes, eligible) if e)
    idx = [i for i, e in enumerate(eligible) if e]
    quotas = [Fraction(v * house, V) if e else Fraction(0) for v, e in zip(votes, eligible)]
    seats = [0] * len(parties)
    log: list[str] = []
    steps: list[str] = []
    label = METHODS[m]

    if m in DIVISOR:
        if m in ("adams", "dean", "huntington-hill") and house < len(idx):
            raise ApportionError(f"{label.split(' (')[0]} gives every party a first seat; "
                                 f"{house} seats < {len(idx)} parties")
        for k in range(house):
            pr = {i: _priority(m, votes[i], seats[i]) for i in idx}
            best = max(pr.values())
            tied = [i for i in idx if pr[i] == best]
            if len(tied) > 1 and len(tied) > house - k:
                log.append(f"seat {k + 1}: {', '.join(parties[i] for i in tied)} tied for the last "
                           f"{house - k} seat(s); awarded in listing order")
            win = tied[0]
            seats[win] += 1
            if house <= 60:
                steps.append(f"seat {k + 1} -> {parties[win]}")
        # witness divisor interval: max v/d(a+1) <= D <= min v/d(a)
        lo, hi = 0.0, math.inf
        for i in idx:
            d_next = _divisor(m, seats[i])
            d_cur = _divisor(m, seats[i] - 1) if seats[i] > 0 else None
            sq = m == "huntington-hill"
            if d_next is not None:
                val = votes[i] / (math.sqrt(d_next) if sq else float(d_next))
                lo = max(lo, val)
            if seats[i] > 0 and d_cur is not None:
                val = votes[i] / (math.sqrt(d_cur) if sq else float(d_cur))
                hi = min(hi, val)
        div_range = (lo, hi) if house > 0 else None
    else:
        if m == "hamilton":
            q = Fraction(V, house) if house else None
        else:
            q = Fraction(V // (house + 1) + 1)
        if q is None:
            div_range = None
        else:
            rem = {}
            for i in idx:
                seats[i] = int(Fraction(votes[i]) // q)
                rem[i] = Fraction(votes[i]) / q - seats[i]
            left = house - sum(seats)
            if left < 0:
                raise ApportionError("quota too small: more automatic seats than the house size")
            order = sorted(idx, key=lambda i: -rem[i])
            if left and left < len(order) and rem[order[left - 1]] == rem[order[left]]:
                tied = [i for i in idx if rem[i] == rem[order[left - 1]]]
                log.append(f"{', '.join(parties[i] for i in tied)} have equal remainders for the last "
                           f"seat(s); awarded in listing order")
            for i in order[:left]:
                seats[i] += 1
            steps.append(f"quota {float(q):.4f}; {house - left} seats by whole quotas, {left} by largest remainders")
            div_range = None
    return Apportionment(m, label, house, list(parties), list(votes), seats, quotas, eligible, log,
                         div_range, steps)


# ------------------------------------------------------------------ paradoxes

def alabama_scan(parties, votes, method, h_from: int, h_to: int, threshold=0) -> list[dict]:
    """Find house sizes h where moving to h+1 seats costs some party a seat."""
    out = []
    prev = apportion(parties, votes, h_from, method, threshold)
    for h in range(h_from, h_to):
        cur = apportion(parties, votes, h + 1, method, threshold)
        for i, p in enumerate(parties):
            if cur.seats[i] < prev.seats[i]:
                out.append({"party": p, "house": h, "seats": prev.seats[i], "house_plus_1": h + 1,
                            "seats_after": cur.seats[i]})
        prev = cur
    return out


def population_paradox(parties, old_votes, new_votes, house, method, threshold=0) -> list[dict]:
    """Pairs (A, B) where A grew faster than B (relative growth) yet A lost a seat to B."""
    a0 = apportion(parties, old_votes, house, method, threshold)
    a1 = apportion(parties, new_votes, house, method, threshold)
    out = []
    for i, A in enumerate(parties):
        for j, B in enumerate(parties):
            if i == j or not old_votes[i] or not old_votes[j]:
                continue
            gi = Fraction(new_votes[i], old_votes[i])
            gj = Fraction(new_votes[j], old_votes[j])
            if gi > gj and a1.seats[i] < a0.seats[i] and a1.seats[j] > a0.seats[j]:
                out.append({"loser": A, "growth_loser": float(gi), "gainer": B, "growth_gainer": float(gj),
                            "loser_seats": [a0.seats[i], a1.seats[i]], "gainer_seats": [a0.seats[j], a1.seats[j]]})
    return out


def new_states_paradox(parties, votes, house, method, new_party: str, new_votes: int) -> dict | None:
    """Add a party together with the seats it is entitled to (its rounded quota);
    report if the incumbents' allocation changes even though the house grew by exactly that."""
    base = apportion(parties, votes, house, method)
    V = sum(votes)
    extra = round(Fraction(new_votes * house, V))
    if extra < 1:
        return None
    after = apportion(parties + [new_party], votes + [new_votes], house + extra, method)
    if after.seats[-1] != extra:
        return None      # the newcomer won more/fewer seats than were added: not the paradox
    changed = [(p, base.seats[i], after.seats[i]) for i, p in enumerate(parties) if base.seats[i] != after.seats[i]]
    if not changed:
        return None
    return {"new_party": new_party, "added_seats": extra, "new_party_seats": after.seats[-1],
            "changes": [{"party": p, "before": b, "after": a} for p, b, a in changed]}


def parse_votes(text: str) -> tuple[list[str], list[int]]:
    """Lines of ``Party: votes`` (or ``Party,votes``); '#' comments allowed."""
    names, votes = [], []
    for ln, line in enumerate(text.splitlines(), 1):
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        sep = ":" if ":" in line else ("," if "," in line else None)
        if sep is None:
            raise ApportionError(f"line {ln}: expected 'Party: votes'")
        name, _, val = line.rpartition(sep)
        name, val = name.strip(), val.strip().replace("_", "")
        if sep == ":":
            val = val.replace(",", "")          # allow thousands separators: "Red: 1,204,500"
        if not name:
            raise ApportionError(f"line {ln}: missing party name")
        if not val.isdigit():
            raise ApportionError(f"line {ln}: votes must be a non-negative integer, got {val!r}")
        names.append(name)
        votes.append(int(val))
    if not names:
        raise ApportionError("no parties given")
    return names, votes
