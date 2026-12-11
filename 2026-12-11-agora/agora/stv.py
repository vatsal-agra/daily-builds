"""Multi-winner Single Transferable Vote.

* ``stv_wigm`` — Weighted Inclusive Gregory Method (the transfer rule of
  Scottish local elections) with the Droop quota, in exact rational arithmetic.
  When a candidate is elected with a surplus, *every* ballot they hold moves on
  at value x surplus/total.  Elected candidates (including those whose surplus
  is still pending) receive no further transfers.
* ``stv_meek`` — Meek's method: every elected candidate has a keep factor; a
  ballot gives each preference ``value*keep`` and passes the rest on, so
  surpluses flow to *all* later preferences including through earlier winners
  and excluded candidates are skipped retroactively.  The quota is recomputed
  each iteration from non-exhausted votes.  Iteration uses 40-digit decimals
  and converges to 1e-15 votes.

Ties within a ballot split the parcel equally among the tied continuing
candidates.  Elimination ties look backwards through earlier rounds, then fall
back to the profile's tiebreak order (logged).
"""
from __future__ import annotations

from decimal import Decimal, localcontext
from fractions import Fraction

from .profile import Profile
from .result import Result, Round, TieBreaker
from .single import MethodError


def droop_quota(total: Fraction, seats: int) -> Fraction:
    """floor(total / (seats + 1)) + 1 — the smallest whole number of votes that
    at most `seats` candidates can reach simultaneously."""
    return Fraction(int(Fraction(total) // (seats + 1)) + 1)


class _Parcel:
    __slots__ = ("ranking", "pos", "value", "holder")

    def __init__(self, ranking, pos, value):
        self.ranking, self.pos, self.value, self.holder = ranking, pos, value, None


def _route(parcel: _Parcel, continuing: set[int]) -> list[_Parcel]:
    """Advance a parcel to its next continuing preference; splits on ties.

    Returns the list of resulting parcels (holder None = exhausted)."""
    r = parcel.ranking
    i = parcel.pos
    while i < len(r):
        g = [c for c in r[i] if c in continuing]
        if g:
            if len(g) == 1:
                parcel.pos, parcel.holder = i, g[0]
                return [parcel]
            out = []
            for c in sorted(g):
                q = _Parcel(r, i, parcel.value / len(g))
                q.holder = c
                out.append(q)
            return out
        i += 1
    parcel.pos, parcel.holder = len(r), None
    return [parcel]


def stv_wigm(p: Profile, seats: int | None = None) -> Result:
    seats = seats or p.seats
    n = p.n
    if seats < 1:
        raise MethodError("seats must be at least 1")
    if seats > n:
        raise MethodError(f"{seats} seats but only {n} candidates")
    log: list[str] = []
    tb = TieBreaker(p, log)
    continuing = set(range(n))
    parcels: list[_Parcel] = []
    for b in p.ballots:
        if b.weight:
            parcels += _route(_Parcel(b.ranking, 0, Fraction(b.weight)), continuing)
    total = sum((q.value for q in parcels), Fraction(0))
    quota = droop_quota(total, seats)
    elected: list[int] = []
    pending: list[int] = []           # elected, surplus not yet transferred
    frozen: dict[int, Fraction] = {}  # elected candidates' retained votes
    excluded: list[int] = []
    rounds: list[Round] = []
    history: list[dict] = []

    def tally():
        t = {c: Fraction(0) for c in continuing | set(pending)}
        ex = Fraction(0)
        for q in parcels:
            if q.holder is None:
                ex += q.value
            elif q.holder in t:
                t[q.holder] += q.value
        return t, ex

    guard = 0
    while len(elected) < seats:
        guard += 1
        if guard > 10 * n + 10:
            raise MethodError("STV failed to terminate (internal error)")
        t, ex = tally()
        history.append(t)
        shown = dict(t)
        shown.update(frozen)
        r = Round(f"Count {len(rounds) + 1}", shown, note=f"exhausted {float(ex):g}")
        rounds.append(r)
        # 1. elect everyone continuing who reached the quota, highest first
        newly = tb.sort([c for c in continuing if t[c] >= quota], t.__getitem__)
        newly = newly[: seats - len(elected)]
        for c in newly:
            continuing.discard(c)
            elected.append(c)
            pending.append(c)
        r.elected = newly
        if len(elected) == seats:
            break
        # 2. transfer the largest pending surplus
        if pending:
            pending.sort(key=lambda c: -t[c])
            c = pending.pop(0)
            surplus = t[c] - quota
            frozen[c] = quota if surplus > 0 else t[c]
            held = [q for q in parcels if q.holder == c]
            if surplus > 0:
                factor = surplus / t[c]
                r.note += f"; transfer {p.candidates[c]}'s surplus {float(surplus):g} at value {float(factor):.6g}"
                rest = [q for q in parcels if q.holder != c]
                for q in held:
                    q.value *= factor
                    rest += _route(q, continuing)
                parcels = rest
            else:
                for q in held:
                    q.holder = -1           # stays with the elected candidate, no surplus
            continue
        # 3. if the remaining candidates exactly fill the seats, elect them
        if len(continuing) <= seats - len(elected):
            fill = tb.sort(list(continuing), lambda c: t.get(c, 0))
            r.elected += fill
            r.note += "; remaining candidates fill the remaining seats"
            for c in fill:
                frozen[c] = t.get(c, Fraction(0))
            elected += fill
            continuing.clear()
            break
        # 4. exclude the lowest continuing candidate
        lo = min(t[c] for c in continuing)
        tied = [c for c in continuing if t[c] == lo]
        if len(tied) > 1:
            from .single import _backwards_worst
            loser = _backwards_worst(tied, [{k: v for k, v in h.items()} for h in history], tb,
                                     f"count {len(rounds)} exclusion")
        else:
            loser = tied[0]
        continuing.discard(loser)
        excluded.append(loser)
        r.eliminated = [loser]
        rest = [q for q in parcels if q.holder != loser]
        for q in [q for q in parcels if q.holder == loser]:
            rest += _route(q, continuing)
        parcels = rest
    order = elected + [c for c in sorted(continuing, key=lambda c: tb.rank[c])] + list(reversed(excluded))
    return Result(f"STV (WIGM, {seats} seat{'s' if seats > 1 else ''})", p.candidates, elected,
                  [[c] for c in order], rounds,
                  notes=[f"Droop quota {float(quota):g} of {float(total):g} valid votes"], tiebreaks=log)


def stv_meek(p: Profile, seats: int | None = None, max_iter: int = 2000) -> Result:
    seats = seats or p.seats
    n = p.n
    if seats < 1:
        raise MethodError("seats must be at least 1")
    if seats > n:
        raise MethodError(f"{seats} seats but only {n} candidates")
    log: list[str] = []
    tb = TieBreaker(p, log)
    status = {c: "hopeful" for c in range(n)}
    rounds: list[Round] = []
    history: list[dict] = []
    ballots = [(Decimal(b.weight.numerator) / Decimal(b.weight.denominator) if isinstance(b.weight, Fraction)
                else Decimal(b.weight), b.ranking) for b in p.ballots if b.weight]
    with localcontext() as ctx:
        ctx.prec = 40
        keep = {c: Decimal(1) for c in range(n)}
        tol = Decimal("1e-15")

        def distribute():
            votes = {c: Decimal(0) for c in range(n)}
            excess = Decimal(0)
            for w, rk in ballots:
                v = w
                for g in rk:
                    live = [c for c in g if status[c] != "excluded"]
                    if not live:
                        continue
                    share = v / len(live)
                    passed = Decimal(0)
                    for c in live:
                        votes[c] += share * keep[c]
                        passed += share * (1 - keep[c])
                    v = passed
                    if v <= 0:
                        break
                excess += v
            return votes, excess

        guard = 0
        while True:
            guard += 1
            if guard > 4 * n + 10:
                raise MethodError("Meek STV failed to terminate (internal error)")
            # iterate keep factors to convergence
            for it in range(max_iter):
                votes, excess = distribute()
                total = sum(votes.values())
                quota = total / (seats + 1)
                done = True
                for c in range(n):
                    if status[c] == "elected" and votes[c] > 0:
                        if abs(votes[c] - quota) > tol:
                            done = False
                        keep[c] = min(Decimal(1), keep[c] * quota / votes[c])
                if done:
                    break
            hist = {c: votes[c] for c in range(n) if status[c] != "excluded"}
            history.append(hist)
            r = Round(f"Count {len(rounds) + 1}", {c: votes[c] for c in range(n) if status[c] != "excluded"},
                      note=f"quota {float(quota):.6g}; exhausted {float(excess):.6g}",
                      extra={"keep factors": {p.candidates[c]: float(keep[c]) for c in range(n)
                                              if status[c] == "elected"}})
            rounds.append(r)
            n_elected = sum(1 for s in status.values() if s == "elected")
            hopeful = [c for c in range(n) if status[c] == "hopeful"]
            winners = tb.sort([c for c in hopeful if votes[c] > quota], votes.__getitem__)
            winners = winners[: seats - n_elected]
            if winners:
                for c in winners:
                    status[c] = "elected"
                r.elected = winners
                if n_elected + len(winners) == seats:
                    break
                continue
            if n_elected == seats:
                break
            if len(hopeful) <= seats - n_elected:
                fill = tb.sort(hopeful, votes.__getitem__)
                for c in fill:
                    status[c] = "elected"
                r.elected = fill
                r.note += "; remaining candidates fill the remaining seats"
                break
            lo = min(votes[c] for c in hopeful)
            tied = [c for c in hopeful if votes[c] - lo <= tol]
            if len(tied) > 1:
                from .single import _backwards_worst
                loser = _backwards_worst(tied, history, tb, f"count {len(rounds)} exclusion")
            else:
                loser = tied[0]
            status[loser] = "excluded"
            keep[loser] = Decimal(0)
            r.eliminated = [loser]
    elected_order = []
    for r in rounds:
        elected_order += r.elected
    rest = [c for c in range(n) if c not in elected_order]
    return Result(f"STV (Meek, {seats} seat{'s' if seats > 1 else ''})", p.candidates, elected_order,
                  [[c] for c in elected_order] + ([rest] if rest else []), rounds,
                  notes=["Meek iteration in 40-digit decimals, converged to 1e-15 votes"], tiebreaks=log)
