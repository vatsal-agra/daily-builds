"""Voicing engine: enumerate legal SATB spacings of a chord and score transitions.

This module is the *search-side* encoding of the voice-leading rules, written for
speed over integer MIDI/step tuples.  The independent *checker* (rules.py) re-derives
every rule from spelled Interval objects; the test-suite makes the harmonizer's
output pass that checker, so the two encodings keep each other honest.
"""
from __future__ import annotations

from functools import lru_cache
from itertools import product

from .theory import Chord, Pitch, pitches_of_pc

VOICES = ("S", "A", "T", "B")
# MIDI ranges (inclusive): S C4–A5, A G3–D5, T C3–G4, B E2–C4
RANGES = {"S": (60, 81), "A": (55, 74), "T": (48, 67), "B": (40, 60)}
CENTER = {v: (lo + hi) / 2 for v, (lo, hi) in RANGES.items()}


class Voicing:
    """Four pitches S, A, T, B plus precomputed integer views and chord roles."""
    __slots__ = ("pitches", "midi", "steps", "roles", "static", "static_parts")

    def __init__(self, pitches: tuple[Pitch, ...], chord: Chord):
        self.pitches = pitches
        self.midi = tuple(p.midi for p in pitches)
        self.steps = tuple(p.step for p in pitches)
        self.roles = tuple(chord.role(p.pc) for p in pitches)
        self.static, self.static_parts = static_cost(self, chord)

    def __repr__(self) -> str:
        return "Voicing(" + " ".join(p.name() for p in self.pitches) + ")"


def _is_perfect(dm: int, ds: int) -> int:
    """0 = not perfect, 5 = perfect fifth (any octave), 8 = unison/octave."""
    if dm % 12 == 7 and ds % 7 == 4:
        return 5
    if dm % 12 == 0 and ds % 7 == 0:
        return 8
    return 0


def vertical_ok(p: tuple[Pitch, ...], chord: Chord) -> bool:
    """Hard vertical constraints: range, no crossing, spacing, completeness, doublings."""
    midi = [x.midi for x in p]
    for v, m in zip(VOICES, midi):
        lo, hi = RANGES[v]
        if not lo <= m <= hi:
            return False
    for i in range(3):
        if midi[i] < midi[i + 1] or (midi[i] == midi[i + 1] and p[i].step < p[i + 1].step):
            return False
    if midi[0] - midi[1] > 12 or midi[1] - midi[2] > 12:
        return False
    pcs = [x.pc for x in p]
    if p[3].pc != chord.bass:
        return False
    if chord.root not in pcs or chord.third not in pcs:
        return False
    if chord.seventh is not None and chord.seventh not in pcs:
        return False
    if chord.leading_tone is not None and pcs.count(chord.leading_tone) > 1:
        return False
    if chord.seventh is not None and pcs.count(chord.seventh) > 1:
        return False
    if chord.inversion > 0 and chord.seventh is None and chord.fifth not in pcs:
        return False   # inverted triads stay complete
    if chord.inversion > 0 and chord.seventh is not None and chord.fifth not in pcs:
        return False   # inverted seventh chords stay complete
    return True


def static_cost(v: Voicing, chord: Chord) -> tuple[float, dict]:
    """Doubling / spacing / tessitura preferences for a single voicing."""
    roles = v.roles
    parts: dict[str, float] = {}
    counts = {r: roles.count(r) for r in ("root", "third", "fifth", "seventh")}
    major = (chord.third.semis - chord.root.semis) % 12 == 4
    dim = (chord.fifth.semis - chord.root.semis) % 12 == 6
    c = 0.0
    if chord.seventh is None:
        doubled = [r for r, k in counts.items() if k >= 2]
        if chord.inversion == 2:
            c += 0.0 if counts["fifth"] >= 2 else 2.0          # 6/4: double the bass
        elif counts["root"] == 3:
            c += 1.4                                           # tripled root, no fifth
        elif doubled:
            d = doubled[0]
            if dim:
                c += {"third": 0.0, "root": 1.0, "fifth": 1.5}.get(d, 0)
            elif d == "root":
                c += 0.0 if chord.inversion == 0 else 0.3
            elif d == "fifth":
                c += 0.7
            elif d == "third":
                c += (2.2 if major else 1.0) if chord.inversion == 0 else (1.2 if major else 0.6)
    else:
        if counts["fifth"] == 0:
            c += 0.5                                           # incomplete V7 (doubled root)
    if c:
        parts["doubling"] = c
    tess = 0.04 * (abs(v.midi[1] - CENTER["A"]) + abs(v.midi[2] - CENTER["T"]))
    gap = v.midi[2] - v.midi[3]
    if gap > 19:
        tess += 0.15 * (gap - 19)                              # tenor floating away from bass
    if v.midi[0] - v.midi[1] > 9 and v.midi[1] - v.midi[2] < 4:
        tess += 0.3                                            # lopsided spacing
    if tess:
        parts["spacing"] = round(tess, 3)
    return c + tess, parts


@lru_cache(maxsize=200_000)
def voicings(chord: Chord, fixed: tuple[tuple[str, Pitch], ...]) -> tuple[Voicing, ...]:
    """All legal voicings of `chord` with the given voices fixed (e.g. (('S', G4),))."""
    fixed_d = dict(fixed)
    choices = []
    for v in VOICES:
        if v in fixed_d:
            p = fixed_d[v]
            if p.pc not in chord.tones or (v == "B" and p.pc != chord.bass):
                return ()
            choices.append([p])
            continue
        lo, hi = RANGES[v]
        pcs = [chord.bass] if v == "B" else list(chord.tones)
        choices.append([p for pc in pcs for p in pitches_of_pc(pc, lo, hi)])
    out = []
    for combo in product(*choices):
        if vertical_ok(combo, chord):
            out.append(Voicing(combo, chord))
    return tuple(out)


# soft cost of a melodic move by |semitones| for inner voices / soprano, and for the bass
INNER_MOVE = [0.0, 0.25, 0.3, 0.9, 1.0, 1.6, 9.0, 2.4, 3.2, 3.6, 9.0, 9.0, 3.0]
BASS_MOVE = [0.1, 0.25, 0.25, 0.4, 0.4, 0.5, 9.0, 0.5, 1.0, 1.2, 9.0, 9.0, 0.7]


def _augmented(dm: int, ds: int) -> bool:
    """Is a melodic move (dm semitones, ds diatonic steps, both >= 0) augmented?"""
    if ds == 0:
        return False          # chromatic inflection in one voice (G -> G#) is good practice
    simple_steps = ds % 7
    size = dm - 12 * (ds // 7)
    base = (0, 2, 4, 5, 7, 9, 11)[simple_steps]
    return size > base


def transition(a: Voicing, ca: Chord, b: Voicing, cb: Chord, free=(1, 2, 3)) -> tuple[float, dict] | None:
    """Cost of moving from voicing a (chord ca) to voicing b (chord cb), or None if the
    move breaks a hard rule.  `free` lists voice indices chosen by the search (their
    melodic quality is scored); fixed voices are only checked against the others."""
    am, bm, ast, bst = a.midi, b.midi, a.steps, b.steps
    # --- parallel / consecutive perfect intervals, any pair of voices
    for i in range(3):
        for j in range(i + 1, 4):
            pa = _is_perfect(am[i] - am[j], ast[i] - ast[j])
            if pa and pa == _is_perfect(bm[i] - bm[j], bst[i] - bst[j]):
                if am[i] != bm[i] or am[j] != bm[j]:
                    return None
    # --- unequal fifths (d5 -> P5) against the bass: legal but weak
    for i in range(3):
        if (am[i] - am[3]) % 12 == 6 and (ast[i] - ast[3]) % 7 == 4 and \
                _is_perfect(bm[i] - bm[3], bst[i] - bst[3]) == 5:
            unequal = True
            break
    else:
        unequal = False
    # --- overlap between adjacent voices
    for i in range(3):
        if bm[i + 1] > am[i] or bm[i] < am[i + 1]:
            return None
    # --- hidden fifths/octaves in the outer voices (allowed only if soprano steps)
    ds_, db_ = bm[0] - am[0], bm[3] - am[3]
    if ds_ and db_ and (ds_ > 0) == (db_ > 0) and abs(bst[0] - ast[0]) > 1:
        if _is_perfect(bm[0] - bm[3], bst[0] - bst[3]):
            return None
    # --- melodic intervals
    cost = 0.0
    parts: dict[str, float] = {}
    moves = [bm[k] - am[k] for k in range(4)]
    for k in range(4):
        dm = abs(moves[k])
        dsteps = abs(bst[k] - ast[k])
        if k not in free:
            continue          # a fixed voice's own melody is the user's business (the checker grades it)
        if dm > 12 or dsteps > 7 or dsteps == 6 or dm in (10, 11) or (dm and _augmented(dm, dsteps)):
            return None   # > octave, any seventh (incl. diminished), augmented intervals
        if True:
            table = BASS_MOVE if k == 3 else INNER_MOVE
            mc = table[dm]
            if dm == 6:   # diminished fifth (augmented already rejected)
                mc = 2.5 if k == 3 else 3.0
            cost += mc
    if cost:
        parts["motion"] = round(cost, 3)
    if unequal:
        cost += 1.2
        parts["unequal fifths"] = 1.2
    # --- leading-tone resolution & chordal-seventh resolution
    if ca.leading_tone is not None and ca.root != cb.root:
        target = ca.leading_tone.transpose(1, 1)
        if target in cb.tones:
            for k in range(4):
                if a.pitches[k].pc == ca.leading_tone and not (moves[k] == 1 and b.pitches[k].pc == target):
                    if k in (0, 3):
                        return None
                    if ca.leading_tone in cb.tones and moves[k] == 0:
                        continue
                    cost += 2.5
                    parts["frustrated LT"] = parts.get("frustrated LT", 0) + 2.5
    if ca.seventh is not None and ca.root != cb.root:
        for k in range(4):
            if a.roles[k] == "seventh" and (moves[k] not in (-1, -2) or bst[k] - ast[k] != -1):
                return None   # a seventh falls by a diatonic step (not, e.g., a diminished third)
            if a.roles[k] == "seventh" and b.roles[k] is None:
                return None
    # --- cross relation: a letter altered in one voice while another voice had the other spelling
    pa_, pb_ = a.pitches, b.pitches
    for k in range(4):
        y = pb_[k]
        for j in range(4):
            if j != k and pa_[j].letter == y.letter and pa_[j].alter != y.alter and pb_[j].pc != y.pc \
                    and all(pa_[q].pc != y.pc for q in range(4)) and pa_[k].pc != pa_[j].pc:
                cost += 2.0
                parts["cross relation"] = parts.get("cross relation", 0) + 2.0
    # --- general shape
    nz = [m for m in moves if m]
    if not nz:
        cost += 1.0
        parts["static repeat"] = 1.0       # identical chord struck again: dull
    if len(nz) == 4 and (all(m > 0 for m in nz) or all(m < 0 for m in nz)):
        cost += 1.0
        parts["all voices same direction"] = 1.0
    if ds_ and db_ and (ds_ > 0) != (db_ > 0):
        cost -= 0.3
        parts["contrary outer voices"] = -0.3
    return cost, parts
