"""Single-winner voting methods.

Every method takes a Profile and returns a Result with the winner, a social
ranking where the method defines one, a round-by-round log and every tie-break
it needed.  Arithmetic is exact (int / Fraction).

Conventions (documented because real ballots are messy):
* A ballot's first preference among the remaining candidates is its highest
  *listed* group; if several remaining candidates share it, the ballot's weight
  is split equally between them.  A ballot with no listed remaining candidate is
  exhausted.
* Borda-family scores use symmetric completion: a candidate earns 1 point for
  every candidate ranked below it and 1/2 for every candidate tied with it
  (unlisted candidates are tied at the bottom).  Equivalently the Borda score is
  the sum of pairwise wins plus half the pairwise ties.
* Score-family methods (approval, score, STAR, majority judgment) on *ranked*
  ballots use rank-derived scores: the ballot's Borda points rescaled to 0..5;
  approval means "strictly above the midpoint".  Results note this.
"""
from __future__ import annotations

from fractions import Fraction
from typing import Callable

from .profile import Profile, ProfileError, _num
from .result import Result, Round, TieBreaker


class MethodError(ValueError):
    pass


# ---------------------------------------------------------------- helpers

def first_prefs(p: Profile, remaining) -> tuple[dict[int, Fraction], Fraction]:
    rem = set(remaining)
    tally = {c: Fraction(0) for c in rem}
    exhausted = Fraction(0)
    for b in p.ballots:
        if not b.weight:
            continue
        for g in b.ranking:
            top = g & rem
            if top:
                share = Fraction(b.weight) / len(top)
                for c in top:
                    tally[c] += share
                break
        else:
            exhausted += b.weight
    return tally, exhausted


def last_prefs(p: Profile, remaining) -> dict[int, Fraction]:
    """Weight of last-place votes among remaining (split over a tied bottom group).

    Ballots that express no preference among the remaining candidates are ignored.
    """
    rem = set(remaining)
    tally = {c: Fraction(0) for c in rem}
    for b in p.ballots:
        if not b.weight:
            continue
        groups = [g & rem for g in b.ranking]
        groups = [g for g in groups if g]
        listed = set().union(*groups) if groups else set()
        unlisted = rem - listed
        if unlisted:
            groups.append(frozenset(unlisted))
        if len(groups) < 2:
            continue
        bottom = groups[-1]
        share = Fraction(b.weight) / len(bottom)
        for c in bottom:
            tally[c] += share
    return tally


def borda_scores(p: Profile, remaining, d=None) -> dict[int, Fraction]:
    rem = list(remaining)
    d = d or p.pairwise(rem)
    W = Fraction(p.total_weight())
    return {x: sum(((d[x][y] - d[y][x] + W) / 2 for y in rem if y != x), Fraction(0)) for x in rem}


def groups_by(cands, key, tb: TieBreaker, desc=True) -> list[list[int]]:
    """Group candidates into tied levels by key (best first)."""
    order = tb.sort(cands, key, reverse=desc)
    out: list[list[int]] = []
    for c in order:
        if out and key(out[-1][0]) == key(c):
            out[-1].append(c)
        else:
            out.append([c])
    return out


def _top(cands, key, tb: TieBreaker, why: str) -> int:
    best = max(key(c) for c in cands)
    return tb.best([c for c in cands if key(c) == best], why)


def _bottom(cands, key, tb: TieBreaker, why: str) -> int:
    worst = min(key(c) for c in cands)
    return tb.worst([c for c in cands if key(c) == worst], why)


def _require(p: Profile):
    if p.n < 1:
        raise MethodError("no candidates")


def _fr(x) -> Fraction:
    return Fraction(x)


# ================================================================ plurality

def plurality(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = range(p.n)
    t, ex = first_prefs(p, rem)
    w = _top(rem, t.__getitem__, tb, "plurality winner")
    r = Result("Plurality", p.candidates, [w], groups_by(rem, t.__getitem__, tb),
               [Round("First preferences", dict(t), [w], note=f"exhausted/blank: {_num(ex)}" if ex else "")],
               tiebreaks=log, scores=dict(t))
    return r


def antiplurality(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = list(range(p.n))
    vetoes = last_prefs(p, rem)
    W = Fraction(p.total_weight())
    score = {c: W - vetoes[c] for c in rem}
    w = _top(rem, score.__getitem__, tb, "anti-plurality winner")
    return Result("Anti-plurality", p.candidates, [w], groups_by(rem, score.__getitem__, tb),
                  [Round("Voters not placing candidate last", score, [w])], tiebreaks=log, scores=score)


def two_round(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = list(range(p.n))
    t, ex = first_prefs(p, rem)
    active = sum(t.values())
    rounds = [Round("Round 1: first preferences", dict(t))]
    leader = _top(rem, t.__getitem__, tb, "round-1 leader")
    if p.n == 1 or t[leader] * 2 > active:
        rounds[0].elected = [leader]
        rounds[0].note = "outright majority" if p.n > 1 else "only candidate"
        return Result("Two-round runoff", p.candidates, [leader], None, rounds, tiebreaks=log, scores=dict(t))
    rest = [c for c in rem if c != leader]
    second = _top(rest, t.__getitem__, tb, "second place for the runoff")
    rounds[0].note = f"no majority; runoff between {p.candidates[leader]} and {p.candidates[second]}"
    d = p.pairwise([leader, second])
    t2 = {leader: _fr(d[leader][second]), second: _fr(d[second][leader])}
    w = _top([leader, second], t2.__getitem__, tb, "runoff")
    loser = second if w == leader else leader
    rounds.append(Round("Round 2: runoff", t2, [w]))
    return Result("Two-round runoff", p.candidates, [w], [[w], [loser]] +
                  [[c] for c in tb.sort([c for c in rem if c not in (w, loser)], t.__getitem__)],
                  rounds, tiebreaks=log, scores=t2)


def _backwards_worst(cands, history, tb: TieBreaker, why: str) -> int:
    """IRV/STV tie-break: eliminate whoever was lowest at the most recent earlier
    round where the tied candidates differed; fall back to the tiebreak order."""
    cands = list(cands)
    if len(cands) == 1:
        return cands[0]
    for past in reversed(history[:-1]):
        vals = {c: past.get(c, 0) for c in cands}
        lo = min(vals.values())
        narrowed = [c for c in cands if vals[c] == lo]
        if len(narrowed) < len(cands):
            if len(narrowed) == 1:
                tb.log.append(f"{why}: {', '.join(tb.names[c] for c in cands)} tied; "
                              f"{tb.names[narrowed[0]]} had fewer votes in an earlier round")
                return narrowed[0]
            cands = narrowed
    return tb.worst(cands, why)


def irv(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = list(range(p.n))
    rounds: list[Round] = []
    history: list[dict] = []
    eliminated_order: list[int] = []
    while True:
        t, ex = first_prefs(p, rem)
        history.append(t)
        active = sum(t.values())
        r = Round(f"Round {len(rounds) + 1}", dict(t), note=f"exhausted: {_num(ex)}" if ex else "")
        rounds.append(r)
        if len(rem) == 1:
            r.elected = [rem[0]]
            break
        if active == 0:
            w = tb.best(rem, "no active ballots remain")
            r.elected = [w]
            r.note = "no ballots rank any remaining candidate"
            tied_rest = [c for c in rem if c != w]
            ranking = [[w]] + ([tied_rest] if tied_rest else []) + [[c] for c in reversed(eliminated_order)]
            return Result("Instant-runoff (IRV)", p.candidates, [w], ranking, rounds, tiebreaks=log)
        lead = max(t.values())
        if lead * 2 > active:
            w = tb.best([c for c in rem if t[c] == lead], "majority leader")
            r.elected = [w]
            r.note = (r.note + "; " if r.note else "") + "majority of continuing ballots"
            others = [c for c in rem if c != w]
            eliminated_order.extend(reversed(tb.sort(others, t.__getitem__)))
            rem = [w]
            break
        lo = min(t.values())
        loser = _backwards_worst([c for c in rem if t[c] == lo], history, tb, f"round {len(rounds)} elimination")
        r.eliminated = [loser]
        rem.remove(loser)
        eliminated_order.append(loser)
    w = rem[0]
    ranking = [[w]] + [[c] for c in reversed(eliminated_order)]
    return Result("Instant-runoff (IRV)", p.candidates, [w], ranking, rounds, tiebreaks=log)


def coombs(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = list(range(p.n))
    rounds: list[Round] = []
    order: list[int] = []
    while True:
        t, ex = first_prefs(p, rem)
        active = sum(t.values())
        r = Round(f"Round {len(rounds) + 1}: first preferences", dict(t))
        rounds.append(r)
        if len(rem) == 1:
            r.elected = [rem[0]]
            break
        lead = max(t.values())
        if active and lead * 2 > active:
            w = tb.best([c for c in rem if t[c] == lead], "majority leader")
            r.elected = [w]
            order.extend(reversed(tb.sort([c for c in rem if c != w], t.__getitem__)))
            rem = [w]
            break
        last = last_prefs(p, rem)
        r.extra = {"last-place votes": {p.candidates[c]: last[c] for c in rem}}
        if not any(last.values()):
            w = _top(rem, t.__getitem__, tb, "no remaining preferences; leader")
            r.elected = [w]
            order.extend(reversed(tb.sort([c for c in rem if c != w], t.__getitem__)))
            rem = [w]
            break
        most = max(last.values())
        loser = tb.worst([c for c in rem if last[c] == most], f"round {len(rounds)} most last places")
        r.eliminated = [loser]
        r.note = f"{p.candidates[loser]} has the most last-place votes ({float(most):g})"
        rem.remove(loser)
        order.append(loser)
    w = rem[0]
    return Result("Coombs", p.candidates, [w], [[w]] + [[c] for c in reversed(order)], rounds, tiebreaks=log)


def bucklin(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    n = p.n
    W = Fraction(p.total_weight())
    # rank position of each listed candidate = 1 + number strictly above it
    pos_lists = []
    for b in p.ballots:
        if not b.weight:
            continue
        pos, above = {}, 0
        for g in b.ranking:
            for c in g:
                pos[c] = above + 1
            above += len(g)
        pos_lists.append((b.weight, pos))
    rounds: list[Round] = []
    count = {c: Fraction(0) for c in range(n)}
    for k in range(1, n + 1):
        count = {c: Fraction(0) for c in range(n)}
        for w, pos in pos_lists:
            for c, ps in pos.items():
                if ps <= k:
                    count[c] += w
        r = Round(f"Round {k}: ranked in top {k}", dict(count))
        rounds.append(r)
        if max(count.values()) * 2 > W:
            win = _top(range(n), count.__getitem__, tb, f"Bucklin round {k}")
            r.elected = [win]
            r.note = "majority reached"
            return Result("Bucklin", p.candidates, [win], groups_by(range(n), count.__getitem__, tb),
                          rounds, tiebreaks=log, scores=count)
    win = _top(range(n), count.__getitem__, tb, "Bucklin (no majority at any depth)")
    rounds[-1].elected = [win]
    rounds[-1].note = "no candidate reached a majority; highest total wins"
    return Result("Bucklin", p.candidates, [win], groups_by(range(n), count.__getitem__, tb),
                  rounds, tiebreaks=log, scores=count)


# ============================================================ Borda family

def borda(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = list(range(p.n))
    s = borda_scores(p, rem)
    w = _top(rem, s.__getitem__, tb, "Borda winner")
    return Result("Borda count", p.candidates, [w], groups_by(rem, s.__getitem__, tb),
                  [Round("Borda points", s, [w])], tiebreaks=log, scores=s)


def baldwin(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = list(range(p.n))
    rounds, order = [], []
    while len(rem) > 1:
        s = borda_scores(p, rem)
        loser = _bottom(rem, s.__getitem__, tb, f"Baldwin round {len(rounds) + 1}")
        rounds.append(Round(f"Round {len(rounds) + 1}: Borda points", s, eliminated=[loser]))
        rem.remove(loser)
        order.append(loser)
    rounds.append(Round("Final", {rem[0]: Fraction(0)}, [rem[0]]))
    return Result("Baldwin", p.candidates, rem, [rem] + [[c] for c in reversed(order)], rounds, tiebreaks=log)


def nanson(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = list(range(p.n))
    rounds, order = [], []
    while len(rem) > 1:
        s = borda_scores(p, rem)
        avg = sum(s.values()) / len(rem)
        out = [c for c in rem if s[c] <= avg]
        r = Round(f"Round {len(rounds) + 1}: Borda points (average {float(avg):g})", s)
        rounds.append(r)
        if len(out) == len(rem):   # everyone exactly average: a genuine tie
            w = tb.best(rem, "Nanson: all remaining candidates have equal Borda scores")
            r.elected = [w]
            order.append([c for c in rem if c != w])
            rem = [w]
            break
        r.eliminated = out
        order.append(out)
        rem = [c for c in rem if c not in out]
    if not rounds or not rounds[-1].elected:
        rounds.append(Round("Final", {rem[0]: Fraction(0)}, [rem[0]]))
    return Result("Nanson", p.candidates, rem, [rem] + [g for g in reversed(order) if g], rounds, tiebreaks=log)


def black(p: Profile) -> Result:
    cw = p.condorcet_winner()
    if cw is not None:
        d = p.pairwise()
        return Result("Black", p.candidates, [cw], None,
                      [Round("Condorcet winner exists", {c: _fr(d[cw][c]) for c in range(p.n) if c != cw}, [cw],
                             note="votes for the winner in each head-to-head")],
                      notes=["Condorcet winner elected"])
    r = borda(p)
    r.method = "Black"
    r.notes.insert(0, "no Condorcet winner; fell back to Borda")
    return r


# ======================================================= Condorcet family

def copeland(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = list(range(p.n))
    d = p.pairwise()
    s = {x: sum((Fraction(1) if d[x][y] > d[y][x] else Fraction(1, 2) if d[x][y] == d[y][x] else Fraction(0))
                for y in rem if y != x) for x in rem}
    w = _top(rem, s.__getitem__, tb, "Copeland winner")
    return Result("Copeland", p.candidates, [w], groups_by(rem, s.__getitem__, tb),
                  [Round("Pairwise wins (+1/2 per tie)", s, [w])], tiebreaks=log, scores=s)


def minimax(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    rem = list(range(p.n))
    d = p.pairwise()
    worst = {x: max([_fr(d[y][x] - d[x][y]) for y in rem if y != x] or [Fraction(0)]) for x in rem}
    neg = {x: -worst[x] for x in rem}
    w = _top(rem, neg.__getitem__, tb, "minimax winner")
    return Result("Minimax (margins)", p.candidates, [w], groups_by(rem, neg.__getitem__, tb),
                  [Round("Largest pairwise defeat margin (smaller is better)", worst, [w])],
                  tiebreaks=log, scores=worst)


def schulze(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    n = p.n
    d = p.pairwise()
    P = [[(d[i][j] if d[i][j] > d[j][i] else 0) if i != j else 0 for j in range(n)] for i in range(n)]
    for k in range(n):
        for i in range(n):
            if i == k:
                continue
            for j in range(n):
                if j != i and j != k:
                    v = min(P[i][k], P[k][j])
                    if v > P[i][j]:
                        P[i][j] = v
    beats = {x: sum(1 for y in range(n) if y != x and P[x][y] > P[y][x]) for x in range(n)}
    # The Schulze relation (x over y iff P[x][y] > P[y][x]) is a strict partial order;
    # rank by peeling off layers of candidates unbeaten among those remaining.
    layers, left = [], set(range(n))
    while left:
        top = [x for x in left if not any(P[y][x] > P[x][y] for y in left if y != x)]
        layers.append(tb.sort(top, lambda c: 0))
        left -= set(top)
    w = tb.best(layers[0], "Schulze potential winners")
    r = Result("Schulze", p.candidates, [w], layers,
               [Round("Candidates beaten by strongest paths", {x: beats[x] for x in range(n)}, [w],
                      extra={"strongest paths": [[_num(v) for v in row] for row in P]})],
               tiebreaks=log, scores=beats)
    return r


def ranked_pairs(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    n = p.n
    d = p.pairwise()
    base = [(x, y) for x in range(n) for y in range(n) if d[x][y] > d[y][x]]

    def lock_all(sign: int):
        pairs = sorted(base, key=lambda e: (-d[e[0]][e[1]], d[e[1]][e[0]],
                                            sign * tb.rank[e[0]], -sign * tb.rank[e[1]]))
        locked: dict[int, set[int]] = {c: set() for c in range(n)}

        def reaches(a, b) -> bool:
            stack, seen = [a], {a}
            while stack:
                u = stack.pop()
                if u == b:
                    return True
                for v in locked[u]:
                    if v not in seen:
                        seen.add(v)
                        stack.append(v)
            return False

        steps = []
        for x, y in pairs:
            tag = f"{p.candidates[x]}>{p.candidates[y]} ({_num(d[x][y])}:{_num(d[y][x])})"
            if reaches(y, x):
                steps.append(f"skip {tag}: would create a cycle")
            else:
                locked[x].add(y)
                steps.append(f"lock {tag}")
        return locked, steps

    locked, steps = lock_all(1)
    alt, _ = lock_all(-1)
    if alt != locked:
        log.append("majorities of equal strength were locked in tiebreak order (TBRC); "
                   "a different order would lock a different graph")
    # topological order, ties by tiebreak
    indeg = {c: 0 for c in range(n)}
    for x in range(n):
        for y in locked[x]:
            indeg[y] += 1
    ranking: list[list[int]] = []
    left = set(range(n))
    while left:
        src = [c for c in left if indeg[c] == 0]
        ranking.append(tb.sort(src, lambda c: 0))
        for c in src:
            left.discard(c)
            for y in locked[c]:
                indeg[y] -= 1
    w = tb.best(ranking[0], "ranked pairs sources (unbeaten in the locked graph)")
    return Result("Ranked pairs", p.candidates, [w], ranking,
                  [Round("Locking majorities, strongest first", {}, [w], extra={"steps": steps})],
                  tiebreaks=log)


KEMENY_MAX = 12


def kemeny_young(p: Profile) -> Result:
    _require(p)
    n = p.n
    if n > KEMENY_MAX:
        raise MethodError(f"Kemeny-Young is NP-hard; exact search is limited to {KEMENY_MAX} candidates")
    log: list[str] = []
    tb = TieBreaker(p, log)
    d = p.pairwise()
    full = (1 << n) - 1
    # g[S] = best agreement score ordering S internally; cnt[S] = number of optimal orders
    g = [Fraction(0)] * (1 << n)
    cnt = [0] * (1 << n)
    cnt[0] = 1
    for S in range(1, 1 << n):
        best, c_best = None, 0
        for x in range(n):
            if S >> x & 1:
                R = S & ~(1 << x)
                gain = sum((d[x][y] for y in range(n) if R >> y & 1), 0)
                v = g[R] + gain
                if best is None or v > best:
                    best, c_best = v, cnt[R]
                elif v == best:
                    c_best += cnt[R]
        g[S], cnt[S] = best, c_best
    order, S = [], full
    while S:
        cands = []
        for x in range(n):
            if S >> x & 1:
                R = S & ~(1 << x)
                if g[R] + sum((d[x][y] for y in range(n) if R >> y & 1), 0) == g[S]:
                    cands.append(x)
        x = tb.sort(cands, lambda c: 0)[0]
        order.append(x)
        S &= ~(1 << x)
    if cnt[full] > 1:
        log.append(f"{cnt[full]} rankings share the optimal Kemeny score; "
                   f"the one earliest in tiebreak order is reported")
    total_pairs = Fraction(p.total_weight()) * n * (n - 1) / 2
    return Result("Kemeny-Young", p.candidates, [order[0]], [[c] for c in order],
                  [Round("Optimal consensus ranking (exact subset DP)", {}, [order[0]],
                         extra={"agreement score": _num(g[full]), "optimal rankings": cnt[full],
                                "max possible": _num(total_pairs)})],
                  tiebreaks=log)


# ============================================================ score family

def score_table(p: Profile) -> tuple[list[tuple[Fraction, list]], Fraction, list[str]]:
    """Per-ballot score vectors (weight, scores) on a common 0..max scale."""
    notes = []
    out = []
    if p.kind == "score":
        mx = Fraction(p.max_score)
        for b in p.ballots:
            if b.weight:
                out.append((Fraction(b.weight), [Fraction(s) for s in b.scores]))
    else:
        mx = Fraction(5)
        n = p.n
        notes.append("ranked ballots: scores derived from ranks (Borda points rescaled to 0-5)")
        for b in p.ballots:
            if not b.weight:
                continue
            pos = b.positions(n)
            if n == 1:
                out.append((Fraction(b.weight), [mx]))
                continue
            sc = []
            for c in range(n):
                below = sum(1 for y in range(n) if pos[y] > pos[c])
                tied = sum(1 for y in range(n) if y != c and pos[y] == pos[c])
                sc.append(mx * (below + Fraction(tied, 2)) / (n - 1))
            out.append((Fraction(b.weight), sc))
    return out, mx, notes


def approval(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    table, mx, notes = score_table(p)
    if p.kind == "score" and p.max_score > 1:
        notes.append("score ballots: a candidate is approved if scored above the midpoint")
    if p.kind != "score":
        notes = ["ranked ballots: a voter approves candidates ranked strictly above the middle"]
    tally = {c: Fraction(0) for c in range(p.n)}
    for w, sc in table:
        for c, s in enumerate(sc):
            if s * 2 > mx:
                tally[c] += w
    rem = range(p.n)
    win = _top(rem, tally.__getitem__, tb, "approval winner")
    return Result("Approval", p.candidates, [win], groups_by(rem, tally.__getitem__, tb),
                  [Round("Approvals", tally, [win])], notes=notes, tiebreaks=log, scores=tally)


def score_voting(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    table, mx, notes = score_table(p)
    tally = {c: Fraction(0) for c in range(p.n)}
    for w, sc in table:
        for c, s in enumerate(sc):
            tally[c] += w * s
    rem = range(p.n)
    win = _top(rem, tally.__getitem__, tb, "score winner")
    return Result("Score (range)", p.candidates, [win], groups_by(rem, tally.__getitem__, tb),
                  [Round(f"Total score (0-{_num(mx)})", tally, [win])], notes=notes, tiebreaks=log, scores=tally)


def star(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    table, mx, notes = score_table(p)
    tally = {c: Fraction(0) for c in range(p.n)}
    for w, sc in table:
        for c, s in enumerate(sc):
            tally[c] += w * s
    rem = list(range(p.n))
    rounds = [Round("Scoring round", dict(tally))]
    if p.n == 1:
        rounds[0].elected = [0]
        return Result("STAR", p.candidates, [0], [[0]], rounds, notes=notes, tiebreaks=log, scores=tally)
    a = _top(rem, tally.__getitem__, tb, "STAR finalist 1")
    b = _top([c for c in rem if c != a], tally.__getitem__, tb, "STAR finalist 2")
    pa = sum((w for w, sc in table if sc[a] > sc[b]), Fraction(0))
    pb = sum((w for w, sc in table if sc[b] > sc[a]), Fraction(0))
    rounds[0].note = f"finalists: {p.candidates[a]}, {p.candidates[b]}"
    run = {a: pa, b: pb}
    if pa != pb:
        win = a if pa > pb else b
        note = ""
    elif tally[a] != tally[b]:
        win = a if tally[a] > tally[b] else b
        note = "runoff tied; higher total score wins"
    else:
        win = tb.best([a, b], "STAR runoff and scores tied")
        note = "runoff and scores tied"
    rounds.append(Round("Automatic runoff (voters preferring each finalist)", run, [win], note=note))
    lose = b if win == a else a
    rest = [c for c in rem if c not in (a, b)]
    return Result("STAR", p.candidates, [win], [[win], [lose]] + groups_by(rest, tally.__getitem__, tb) if rest else [[win], [lose]],
                  rounds, notes=notes, tiebreaks=log, scores=tally)


def majority_judgment(p: Profile) -> Result:
    _require(p)
    log: list[str] = []
    tb = TieBreaker(p, log)
    table, mx, notes = score_table(p)
    W = sum((w for w, _ in table), Fraction(0))
    gauge = {}
    medians = {}
    for c in range(p.n):
        grades: dict[Fraction, Fraction] = {}
        for w, sc in table:
            grades[sc[c]] = grades.get(sc[c], Fraction(0)) + w
        levels = sorted(grades, reverse=True)
        alpha, acc = Fraction(0), Fraction(0)
        for g in levels:                      # highest g with weight(>= g) > W/2
            acc += grades[g]
            if acc * 2 > W:
                alpha = g
                break
        above = sum((v for g, v in grades.items() if g > alpha), Fraction(0))
        below = sum((v for g, v in grades.items() if g < alpha), Fraction(0))
        medians[c] = alpha
        gauge[c] = (alpha, 1, above) if above > below else (alpha, 0, -below)
    rem = range(p.n)
    best = max(gauge.values())
    win = tb.best([c for c in rem if gauge[c] == best], "majority-judgment gauge")
    return Result("Majority judgment", p.candidates, [win], groups_by(rem, gauge.__getitem__, tb),
                  [Round("Majority grade (lower median)", medians, [win],
                         note="ties between equal medians broken by the majority gauge (share above vs below the median)")],
                  notes=notes, tiebreaks=log, scores=medians)


# ================================================================ registry

METHODS: dict[str, tuple[Callable[[Profile], Result], str, str]] = {
    "plurality": (plurality, "Plurality", "positional"),
    "antiplurality": (antiplurality, "Anti-plurality", "positional"),
    "two-round": (two_round, "Two-round runoff", "runoff"),
    "irv": (irv, "Instant-runoff (IRV)", "runoff"),
    "coombs": (coombs, "Coombs", "runoff"),
    "bucklin": (bucklin, "Bucklin", "positional"),
    "borda": (borda, "Borda count", "positional"),
    "nanson": (nanson, "Nanson", "Borda elimination"),
    "baldwin": (baldwin, "Baldwin", "Borda elimination"),
    "black": (black, "Black", "Condorcet"),
    "copeland": (copeland, "Copeland", "Condorcet"),
    "minimax": (minimax, "Minimax (margins)", "Condorcet"),
    "schulze": (schulze, "Schulze", "Condorcet"),
    "ranked-pairs": (ranked_pairs, "Ranked pairs", "Condorcet"),
    "kemeny": (kemeny_young, "Kemeny-Young", "Condorcet"),
    "approval": (approval, "Approval", "cardinal"),
    "score": (score_voting, "Score (range)", "cardinal"),
    "star": (star, "STAR", "cardinal"),
    "majority-judgment": (majority_judgment, "Majority judgment", "cardinal"),
}


def canonical(name: str) -> str:
    key = name.lower().strip().replace("_", "-")
    aliases = {"rp": "ranked-pairs", "tideman": "ranked-pairs", "mj": "majority-judgment",
               "range": "score", "kemeny-young": "kemeny", "hare": "irv", "rcv": "irv",
               "runoff": "two-round", "veto": "antiplurality", "fptp": "plurality"}
    key = aliases.get(key, key)
    if key not in METHODS:
        raise MethodError(f"unknown method {name!r}; choose from: {', '.join(METHODS)}")
    return key


def get_method(name: str) -> Callable[[Profile], Result]:
    return METHODS[canonical(name)][0]


def run_all(p: Profile, names=None) -> dict[str, Result | str]:
    out: dict[str, Result | str] = {}
    for k in (names or METHODS):
        try:
            out[k] = get_method(k)(p)
        except (MethodError, ProfileError) as e:
            out[k] = str(e)
    return out
