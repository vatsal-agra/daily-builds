"""First-species (note-against-note) counterpoint after Fux, *Gradus ad Parnassum* (1725).

``generate`` writes a counterpoint above or below a cantus firmus by depth-first
branch-and-bound search over diatonic pitches; ``check_species`` grades any
CF/CP pair against the same rules and reports every violation by position.

Hard rules (both directions): consonant verticals only (P1 P5 P8 m3 M3 m6 M6 and
compounds; the fourth is a dissonance); begin on a perfect consonance (P1/P5/P8
above, P1/P8 below); end on P1/P8 approached by contrary stepwise motion with a
leading tone; no unison except first/last; no parallel or direct (hidden)
perfect intervals; no voice crossing; melodic intervals only m2 M2 m3 M3 P4 P5
ascending m6 and P8; no repeated notes; a leap larger than a fourth is
recovered by a step in the opposite direction; no more than two leaps in a row
in one direction; at most three consecutive parallel imperfect intervals;
range at most a tenth; a single highest note (climax).
"""
from __future__ import annotations

from dataclasses import dataclass

from .notation import Piece
from .theory import Key, Pitch, interval, melodic

CONSONANT = {(0, "P"), (2, "m"), (2, "M"), (4, "P"), (5, "m"), (5, "M")}
SPECIES_RULES = {
    "DISSONANCE": "dissonant vertical interval",
    "BAD_START": "must begin on a perfect consonance",
    "BAD_END": "must end on a unison or octave",
    "BAD_APPROACH": "final must be approached by contrary step with a leading tone",
    "UNISON": "unison in the middle of the exercise",
    "PARALLEL_PERFECT": "parallel perfect intervals",
    "DIRECT_PERFECT": "perfect interval approached by similar motion",
    "CROSSING": "voices cross",
    "BAD_MELODIC": "forbidden melodic interval",
    "REPEATED": "repeated note",
    "UNRECOVERED_LEAP": "leap larger than a fourth not followed by a step back",
    "LEAP_CHAIN": "three leaps in a row in one direction",
    "TOO_MANY_PARALLEL": "more than three parallel thirds or sixths in a row",
    "RANGE": "counterpoint spans more than a tenth",
    "CLIMAX": "highest note is not unique",
}


class CounterpointError(ValueError):
    pass


@dataclass(frozen=True)
class SpeciesViolation:
    rule: str
    index: int
    message: str

    def to_dict(self):
        return {"rule": self.rule, "severity": "error", "index": self.index, "voices": ["CP"],
                "message": self.message}

    @property
    def severity(self):
        return "error"

    @property
    def voices(self):
        return ("CP",)

    def __str__(self):
        return f"[error] note {self.index + 1}: {self.message} ({self.rule})"


def _vert(cp: Pitch, cf: Pitch, above: bool):
    return interval(cf, cp) if above else interval(cp, cf)


def _melodic_ok(a: Pitch, b: Pitch) -> bool:
    d, iv = melodic(a, b)
    if d == 0:
        return False
    name = iv.name()
    if name in ("m2", "M2", "m3", "M3", "P4", "P5", "P8"):
        return True
    return name == "m6" and d > 0


def check_species(cf: list[Pitch], cp: list[Pitch], key: Key, above: bool = True) -> list[SpeciesViolation]:
    if len(cf) != len(cp):
        raise CounterpointError(f"cantus firmus has {len(cf)} notes but the counterpoint has {len(cp)}")
    n = len(cf)
    out: list[SpeciesViolation] = []
    ivs = [_vert(p, c, above) for p, c in zip(cp, cf)]
    for i, (p, c, iv) in enumerate(zip(cp, cf, ivs)):
        if (above and p.midi < c.midi) or (not above and p.midi > c.midi):
            out.append(SpeciesViolation("CROSSING", i, f"{p.name()} crosses the cantus {c.name()}"))
        if (iv.simple, iv.quality) not in CONSONANT:
            out.append(SpeciesViolation("DISSONANCE", i, f"{iv.name()} between {p.name()} and {c.name()}"))
        if 0 < i < n - 1 and iv.generic == 0:
            out.append(SpeciesViolation("UNISON", i, f"unison on {p.name()}"))
    first, last = ivs[0], ivs[-1]
    starts = ((0, "P"), (4, "P")) if above else ((0, "P"),)
    if (first.simple, first.quality) not in starts:
        out.append(SpeciesViolation("BAD_START", 0, f"begins on {first.name()}"))
    if (last.simple, last.quality) != (0, "P"):
        out.append(SpeciesViolation("BAD_END", n - 1, f"ends on {last.name()}"))
    if n >= 2:
        dcp, icp = melodic(cp[-2], cp[-1])
        dcf, icf = melodic(cf[-2], cf[-1])
        lt = key.leading_tone
        if not (icp.generic == 1 and icf.generic == 1 and dcp == -dcf and dcp != 0
                and (cp[-2].pc == lt or cf[-2].pc == lt) and cp[-1].pc == key.tonic):
            out.append(SpeciesViolation("BAD_APPROACH", n - 1,
                                        f"{cp[-2].name()}→{cp[-1].name()} against {cf[-2].name()}→{cf[-1].name()}"))
    run = 0
    for i in range(1, n):
        a, b = ivs[i - 1], ivs[i]
        d1, _ = melodic(cp[i - 1], cp[i])
        d2, _ = melodic(cf[i - 1], cf[i])
        if b.is_perfect_consonance:
            if a.is_perfect_consonance and a.simple == b.simple and (d1 or d2):
                out.append(SpeciesViolation("PARALLEL_PERFECT", i, f"{a.name()} → {b.name()}"))
            elif d1 and d2 and d1 == d2:
                out.append(SpeciesViolation("DIRECT_PERFECT", i, f"{b.name()} approached in similar motion"))
        if not _melodic_ok(cp[i - 1], cp[i]):
            d, iv = melodic(cp[i - 1], cp[i])
            rule = "REPEATED" if d == 0 else "BAD_MELODIC"
            out.append(SpeciesViolation(rule, i, f"{cp[i - 1].name()} → {cp[i].name()} ({iv.name()})"))
        if (a.simple in (2, 5) and b.simple == a.simple and d1 and d1 == d2):
            run += 1
            if run == 3:
                out.append(SpeciesViolation("TOO_MANY_PARALLEL", i, f"four {b.name()[-1]}ths/3rds in a row"))
        else:
            run = 0
    for i in range(1, n - 1):
        d1, i1 = melodic(cp[i - 1], cp[i])
        d2, i2 = melodic(cp[i], cp[i + 1])
        if i1.generic > 3 and not (i2.generic == 1 and d2 == -d1):
            out.append(SpeciesViolation("UNRECOVERED_LEAP", i + 1, f"leap {i1.name()} into {cp[i].name()} "
                                        f"not answered by a step back"))
        if i >= 2:
            d0, i0 = melodic(cp[i - 2], cp[i - 1])
            if min(i0.generic, i1.generic, i2.generic) >= 2 and d0 == d1 == d2:
                out.append(SpeciesViolation("LEAP_CHAIN", i + 1, "three leaps in one direction"))
    span = interval(min(cp, key=lambda p: p.midi), max(cp, key=lambda p: p.midi))
    if span.generic > 9:
        out.append(SpeciesViolation("RANGE", 0, f"range {span.name()}"))
    top = max(p.midi for p in cp) if above else min(p.midi for p in cp)
    if sum(1 for p in cp if p.midi == top) > 1:
        out.append(SpeciesViolation("CLIMAX", 0, "the " + ("highest" if above else "lowest") + " note occurs more than once"))
    out.sort(key=lambda v: v.index)
    return out


def _candidates(key: Key, c: Pitch, above: bool, lo: int, hi: int, penult: bool) -> list[Pitch]:
    out = []
    scale = key.scale()
    if penult and key.mode == "minor":
        scale = scale[:6] + [key.leading_tone]
    for st in range(c.step - 11, c.step + 12):
        letter = st % 7
        pc = next(p for p in scale if p.letter == letter)
        p = Pitch(st, pc.alter)
        if not lo <= p.midi <= hi:
            continue
        if (above and p.midi < c.midi) or (not above and p.midi > c.midi):
            continue
        iv = _vert(p, c, above)
        if (iv.simple, iv.quality) in CONSONANT and iv.generic <= 16:
            out.append(p)
    return out


def generate(cf: list[Pitch], key: Key, above: bool = True, node_limit: int = 400_000) -> list[Pitch]:
    """Best-scoring legal counterpoint found by branch and bound (deterministic)."""
    n = len(cf)
    if n < 3:
        raise CounterpointError("a cantus firmus needs at least 3 notes")
    if cf[-1].pc != key.tonic:
        raise CounterpointError(f"the cantus firmus must end on the tonic ({key.tonic.name()})")
    for a, b in zip(cf, cf[1:]):
        if a == b:
            raise CounterpointError("the cantus firmus repeats a note; Fux's cantus moves every bar")
    # counterpoint voice range: an octave-and-a-bit around the cantus
    mid = sum(p.midi for p in cf) / n
    lo, hi = (int(mid) - 2, int(mid) + 21) if above else (int(mid) - 21, int(mid) + 2)
    cands = [_candidates(key, c, above, lo, hi, i == n - 2) for i, c in enumerate(cf)]
    best: list = [None, float("inf")]
    nodes = [0]
    cur: list[Pitch] = []

    def local_cost(i: int) -> float | None:
        p, c = cur[i], cf[i]
        iv = _vert(p, c, above)
        cost = 0.0
        if i == 0:
            ok = ((0, "P"), (4, "P")) if above else ((0, "P"),)
            if (iv.simple, iv.quality) not in ok:
                return None
            return {7: 0.0, 4: 0.1, 0: 0.4, 11: 0.6}.get(iv.generic, 0.8)
        if i == n - 1 and (iv.simple, iv.quality) != (0, "P"):
            return None
        if 0 < i < n - 1 and iv.generic == 0:
            return None
        a, b = cur[i - 1], p
        if not _melodic_ok(a, b):
            return None
        d1, m1 = melodic(a, b)
        d2, _ = melodic(cf[i - 1], c)
        prev_iv = _vert(a, cf[i - 1], above)
        if iv.is_perfect_consonance:
            if prev_iv.is_perfect_consonance and prev_iv.simple == iv.simple:
                return None
            if d1 == d2:
                return None
        if i == n - 1:
            if not (m1.generic == 1 and d1 == -d2 and (a.pc == key.leading_tone or cf[i - 1].pc == key.leading_tone)
                    and b.pc == key.tonic):
                return None
        if i >= 2:
            d0, m0 = melodic(cur[i - 2], a)
            if m0.generic > 3 and not (m1.generic == 1 and d1 == -d0):
                return None
            if i >= 3:
                dd, mm = melodic(cur[i - 3], cur[i - 2])
                if min(mm.generic, m0.generic, m1.generic) >= 2 and dd == d0 == d1:
                    return None
            if prev_iv.simple in (2, 5) and iv.simple == prev_iv.simple and d1 == d2:
                k, run = i - 1, 1
                while k >= 1 and _vert(cur[k - 1], cf[k - 1], above).simple == iv.simple \
                        and melodic(cur[k - 1], cur[k])[0] == melodic(cf[k - 1], cf[k])[0]:
                    run += 1
                    k -= 1
                if run >= 3:
                    return None
        span_lo = min(x.midi for x in cur)
        span_hi = max(x.midi for x in cur)
        if span_hi - span_lo > 16:
            return None
        # soft preferences: steps, imperfect consonances, contrary motion
        cost += {1: 0.0, 2: 0.6, 3: 1.0, 4: 1.4, 5: 1.8, 7: 2.0}.get(m1.generic, 3.0)
        cost += 0.0 if iv.simple in (2, 5) else 0.8
        cost += 0.4 if iv.generic > 9 else 0.0            # keep the voices within a tenth
        cost += -0.3 if d1 and d2 and d1 != d2 else 0.3 if d1 == d2 else 0.0
        return cost

    def dfs(i: int, acc: float):
        nodes[0] += 1
        if nodes[0] > node_limit:
            return
        if i == n:
            top = (max if above else min)(x.midi for x in cur)
            if sum(1 for x in cur if x.midi == top) != 1:
                return
            if acc < best[1]:
                best[0], best[1] = list(cur), acc
            return
        opts = []
        for p in cands[i]:
            cur.append(p)
            c = local_cost(i)
            cur.pop()
            if c is not None:
                opts.append((c, p))
        opts.sort(key=lambda t: (t[0], abs(t[1].midi - (cur[-1].midi if cur else t[1].midi))))
        for c, p in opts:
            if acc + c - 0.3 * (n - i - 1) >= best[1]:
                continue      # lower bound: every remaining step can earn at most the -0.3 bonus
            cur.append(p)
            dfs(i + 1, acc + c)
            cur.pop()

    dfs(0, 0.0)
    if best[0] is None:
        raise CounterpointError("no first-species counterpoint satisfies every rule for this cantus firmus"
                                + (" (search limit reached)" if nodes[0] > node_limit else ""))
    return best[0]


def solve_piece(piece: Piece, above: bool = True) -> Piece:
    cf = piece.voices.get("CF")
    if not cf:
        raise CounterpointError("counterpoint needs a CF: line (the cantus firmus, e.g. 'CF: D4:w F4:w ...')")
    cp = generate(cf, piece.key, above)
    out = Piece(key=piece.key, meter=piece.meter, title=piece.title, tempo=piece.tempo,
                durations=list(piece.durations), fermatas=list(piece.fermatas), bar_starts=list(piece.bar_starts))
    out.voices = {"CP": cp, "CF": cf} if above else {"CF": cf, "CP": cp}
    return out
