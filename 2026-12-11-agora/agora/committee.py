"""Approval-based committee elections and proportionality axioms.

Rules: AV (top-k approvals), SAV (each voter splits one vote over their
approvals), PAV (maximise sum of harmonic numbers of each voter's satisfaction;
exact by enumeration when feasible, otherwise sequential), seq-PAV, and
sequential Phragmén (load balancing, exact rationals).

Axioms, checked exactly (n = number of voters, k = committee size):
* JR  — no group of >= n/k voters sharing an approved candidate is left with
        no approved winner.
* PJR — every group of >= l*n/k voters who share l approved candidates
        collectively approves >= l winners.
* EJR — in every such group some voter approves >= l winners.
PJR is checked via: for each l, each l-set T of candidates and each (l-1)-subset
X of the committee, the voters who approve all of T and whose approved winners
lie inside X must weigh less than l*n/k.

Ballots: approval/score profiles use "approved = scored above the midpoint";
ranked profiles approve candidates ranked strictly above the ballot's middle
(the same rule as the single-winner Approval method).
"""
from __future__ import annotations

import itertools
from fractions import Fraction
from math import comb

from .profile import Profile
from .result import Result, Round, TieBreaker
from .single import MethodError, score_table

EXACT_PAV_LIMIT = 50000      # committees enumerated at most
AXIOM_LIMIT = 200000         # (T, X) pairs examined at most


def approval_sets(p: Profile) -> list[tuple[Fraction, frozenset[int]]]:
    table, mx, _ = score_table(p)
    out: dict[frozenset, Fraction] = {}
    for w, sc in table:
        A = frozenset(c for c, s in enumerate(sc) if s * 2 > mx)
        out[A] = out.get(A, Fraction(0)) + w
    return [(w, A) for A, w in out.items()]


def _harm(j: int) -> Fraction:
    return sum((Fraction(1, i) for i in range(1, j + 1)), Fraction(0))


def _pav_score(ballots, W: frozenset) -> Fraction:
    return sum((w * _harm(len(A & W)) for w, A in ballots), Fraction(0))


def _check_k(p: Profile, k: int):
    if k < 1:
        raise MethodError("committee size must be at least 1")
    if k > p.n:
        raise MethodError(f"committee size {k} exceeds the {p.n} candidates")


def committee(p: Profile, k: int | None = None, rule: str = "pav") -> Result:
    k = k or p.seats
    _check_k(p, k)
    rule = rule.lower()
    log: list[str] = []
    tb = TieBreaker(p, log)
    ballots = approval_sets(p)
    n = p.n
    notes = []
    if p.kind != "score" or p.max_score != 1:
        notes.append("approvals derived from the ballots (above the midpoint / upper half of the ranking)")
    rounds: list[Round] = []
    if rule in ("av", "sav"):
        tally = {c: Fraction(0) for c in range(n)}
        for w, A in ballots:
            for c in A:
                tally[c] += w if rule == "av" else w / len(A)
        order = tb.sort(range(n), tally.__getitem__)
        W = order[:k]
        if k < n and tally[order[k - 1]] == tally[order[k]]:
            tied = [c for c in range(n) if tally[c] == tally[order[k - 1]]]
            log.append(f"last seat: {', '.join(p.candidates[c] for c in tied)} tied; tiebreak order used")
        rounds.append(Round("Approval score" if rule == "av" else "Satisfaction-approval score", tally, list(W)))
        label = "AV (approval voting)" if rule == "av" else "SAV (satisfaction approval)"
    elif rule == "pav":
        total = comb(n, k)
        if total <= EXACT_PAV_LIMIT:
            best, bestW, count = None, None, 0
            order = tb.order
            for combo in itertools.combinations(sorted(range(n), key=tb.rank.__getitem__), k):
                s = _pav_score(ballots, frozenset(combo))
                if best is None or s > best:
                    best, bestW, count = s, list(combo), 1
                elif s == best:
                    count += 1
            if count > 1:
                log.append(f"{count} committees share the optimal PAV score; the first in tiebreak order is reported")
            W = bestW
            rounds.append(Round(f"Exact PAV over all {total} committees", {c: Fraction(1) for c in W}, list(W),
                                extra={"pav score": float(best)}))
            label = "PAV (proportional approval, exact)"
        else:
            notes.append(f"{total} committees is too many to enumerate; sequential PAV used instead")
            return _seq_pav(p, k, ballots, tb, log, notes)
    elif rule == "seq-pav":
        return _seq_pav(p, k, ballots, tb, log, notes)
    elif rule == "phragmen":
        load = [Fraction(0)] * len(ballots)
        W: list[int] = []
        for step in range(k):
            times = {}
            for c in range(n):
                if c in W:
                    continue
                sup = [i for i, (w, A) in enumerate(ballots) if c in A]
                support = sum((ballots[i][0] for i in sup), Fraction(0))
                if support == 0:
                    continue
                times[c] = (1 + sum((ballots[i][0] * load[i] for i in sup), Fraction(0))) / support
            if times:
                tmin = min(times.values())
                c = tb.best([x for x in times if times[x] == tmin], f"Phragmén seat {step + 1}")
                for i, (w, A) in enumerate(ballots):
                    if c in A:
                        load[i] = tmin
                rounds.append(Round(f"Seat {step + 1}: time when each candidate is affordable", times, [c]))
            else:          # nobody left has any support: fill by tiebreak order
                c = tb.best([x for x in range(n) if x not in W], f"Phragmén seat {step + 1} (no support left)")
                rounds.append(Round(f"Seat {step + 1}: no remaining candidate is approved", {}, [c]))
            W.append(c)
        label = "Sequential Phragmén"
    else:
        raise MethodError(f"unknown committee rule {rule!r}; choose av, sav, pav, seq-pav, phragmen")
    r = Result(f"{label}, k={k}", p.candidates, list(W), None, rounds, notes, log)
    return r


def _seq_pav(p, k, ballots, tb, log, notes) -> Result:
    W: list[int] = []
    rounds = []
    for step in range(k):
        gain = {}
        for c in range(p.n):
            if c in W:
                continue
            gain[c] = sum((w / (len(A & frozenset(W)) + 1) for w, A in ballots if c in A), Fraction(0))
        g = max(gain.values())
        c = tb.best([x for x in gain if gain[x] == g], f"seq-PAV seat {step + 1}")
        rounds.append(Round(f"Seat {step + 1}: marginal PAV gain", gain, [c]))
        W.append(c)
    return Result(f"Sequential PAV, k={k}", p.candidates, W, None, rounds, notes, log)


# ------------------------------------------------------------------ axioms

def check_axioms(p: Profile, W, k: int | None = None) -> dict:
    """Return {'JR': (ok, witness), 'PJR': ..., 'EJR': ...}; witness describes a violation."""
    k = k or len(W)
    ballots = approval_sets(p)
    Wset = frozenset(W)
    total = sum((w for w, _ in ballots), Fraction(0))
    C = p.candidates
    out: dict = {}
    if total == 0:
        return {"JR": (True, None), "PJR": (True, None), "EJR": (True, None)}
    work = 0
    ejr, pjr = (True, None), (True, None)
    jr = (True, None)
    for l in range(1, k + 1):
        need = Fraction(l) * total / k
        for T in itertools.combinations(range(p.n), l):
            Tset = frozenset(T)
            group = [(w, A) for w, A in ballots if Tset <= A]
            gw = sum((w for w, _ in group), Fraction(0))
            if gw < need:
                continue
            # EJR: voters in the group with fewer than l approved winners
            poor = sum((w for w, A in group if len(A & Wset) < l), Fraction(0))
            if poor >= need and ejr[0]:
                ejr = (False, f"{float(poor):g} voters all approve {{{', '.join(C[c] for c in T)}}} "
                              f"(>= {float(need):g} needed for {l} seat(s)) but each approves fewer than {l} winner(s)")
                if l == 1:
                    jr = (False, f"{float(poor):g} voters all approve {C[T[0]]} (>= n/k = {float(need):g}) "
                                 f"but none of them approves any winner")
            # PJR
            if pjr[0]:
                for X in itertools.combinations(sorted(Wset), l - 1):
                    work += 1
                    if work > AXIOM_LIMIT:
                        out["note"] = "PJR check truncated (instance too large)"
                        break
                    Xs = frozenset(X)
                    cov = sum((w for w, A in group if (A & Wset) <= Xs), Fraction(0))
                    if cov >= need:
                        pjr = (False, f"{float(cov):g} voters approve all of {{{', '.join(C[c] for c in T)}}} "
                                      f"yet together approve at most {l - 1} winner(s)")
                        break
    out.update({"JR": jr, "PJR": pjr, "EJR": ejr})
    return out


RULES = ["av", "sav", "pav", "seq-pav", "phragmen"]
THEORY = {"pav": {"JR", "PJR", "EJR"}, "phragmen": {"JR", "PJR"}, "seq-pav": set(), "av": set(), "sav": set()}
