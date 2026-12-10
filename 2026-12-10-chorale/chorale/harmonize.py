"""Melody -> four-part chorale.

1. Candidate chords per melody note: every vocabulary chord (diatonic, plus
   secondary dominants with ``chromatic=True``) whose tones contain the melody's
   *spelled* pitch class, in its usable inversions.
2. Harmonic cost: a root-progression table encoding functional harmony
   (T -> S -> D -> T), metric placement (no harmony syncopated across the bar),
   cadence formulas at fermatas and at the end, cadential 6/4 handling.
3. Joint beam search with the voicing engine (hard voice-leading rules +
   soft melodic/doubling costs).
4. ``k`` alternatives via diversity penalties on chords already used.
"""
from __future__ import annotations

from dataclasses import dataclass

from .notation import Piece
from .search import NoSolution, State, beam_search
from .theory import Chord, Key, chord_with_inversion, vocabulary

# root-progression costs by scale degree (rows: from, cols: to)  I ii iii IV V vi vii
TRANS = [
    [0.9, 1.0, 2.0, 0.6, 0.6, 0.8, 1.2],   # I
    [3.5, 0.9, 4.0, 2.5, 0.4, 4.0, 0.8],   # ii
    [2.5, 2.0, 0.9, 0.8, 2.5, 0.6, 3.0],   # iii
    [1.0, 0.8, 3.5, 0.9, 0.5, 2.5, 1.0],   # IV
    [0.3, 4.5, 2.5, 4.0, 0.9, 1.2, 2.0],   # V
    [2.0, 0.5, 2.5, 0.6, 1.2, 0.9, 2.5],   # vi
    [0.4, 4.0, 3.0, 4.0, 1.5, 2.5, 0.9],   # vii
]
EXTRA = {"vii/o7": 1.2, "ii7": 0.3, "ii/o7": 0.3, "iii": 0.8, "III": 0.3, "VII": 0.6}
# melodic-minor chords (raised 6th) in minor keys cost a little extra
EXTRA_MINOR = {"IV": 0.8, "ii": 0.8}
INVERSION_COST = {(0, False): 0.0, (1, False): 0.25, (2, False): 0.0,
                  (0, True): 0.2, (1, True): 0.45, (2, True): 0.45, (3, True): 0.55}
DOMINANTS = {"V", "V7", "viio", "viio7", "vii/o7"}


class HarmonizeError(ValueError):
    pass


@dataclass
class Result:
    piece: Piece                 # SATB piece with Roman numerals filled in
    path: list[State]
    cost: float

    def explain(self) -> list[dict]:
        rows = []
        prev = 0.0
        for i, s in enumerate(self.path):
            rows.append({"index": i, "chord": s.chord.numeral,
                         "notes": [p.name() for p in s.voicing.pitches],
                         "step_cost": round(s.cost - prev, 3),
                         "parts": {k: round(v, 3) for k, v in s.parts.items() if v}})
            prev = s.cost
        return rows


def _inversions(ch: Chord, key: Key) -> list[Chord]:
    base = ch.numeral
    if ch.seventh is not None:
        if base in ("V7", "viio7", "vii/o7") or base.startswith(("V7/", "viio7/")):
            invs = (0, 1, 2, 3)
        elif base in ("ii7", "ii/o7", "iv7", "IV7"):
            invs = (0, 1)
        else:
            invs = (0,)
    elif base in ("I", "i"):
        invs = (0, 1, 2)     # 2 = cadential 6/4 only (enforced in the cost)
    elif base.startswith("viio"):
        invs = (1,)          # diminished triad: first inversion only
    elif base in ("iio",):
        invs = (1,)
    else:
        invs = (0, 1)
    return [chord_with_inversion(ch, inv, key) for inv in invs]


def candidates_for(piece: Piece, chromatic: bool) -> list[list[Chord]]:
    key = piece.key
    vocab = [c for ch in vocabulary(key, chromatic) for c in _inversions(ch, key)]
    out = []
    for i, p in enumerate(piece.voices["S"]):
        cands = [c for c in vocab if p.pc in c.tones]
        if not cands:
            hint = "" if chromatic else " — try --chromatic (secondary dominants)"
            raise HarmonizeError(f"note {i + 1} ({p.name()}) is not in any chord Chorale knows in "
                                 f"{key.name()}{hint}")
        out.append(cands)
    return out


def _deg(ch: Chord) -> int:
    return ch.degree


def make_harmonic(piece: Piece):
    n = len(piece)
    ends = set(piece.phrase_ends())
    final = n - 1
    strength = [piece.strength(i) for i in range(n)]
    sop = piece.voices["S"]
    repeated_final = n >= 2 and sop[-1].pc == sop[-2].pc == piece.key.tonic

    def base(ch: Chord) -> str:
        return ch.base.replace("ø", "/o")

    def harmonic(i: int, prev: Chord | None, ch: Chord) -> float | None:
        name = base(ch)
        c = EXTRA.get(name, 0.0) + (EXTRA_MINOR.get(name, 0.0) if piece.key.mode == "minor" else 0.0)
        root_pos = ch.inversion == 0
        c += INVERSION_COST[(ch.inversion, ch.seventh is not None)]
        if ch.secondary:
            c += 0.6
        if name.startswith("viio") and ch.seventh is None and ch.inversion == 0:
            c += 1.5
        # ---- cadential 6/4: only the tonic, and it must sit on a stronger beat than its V
        if ch.inversion == 2 and ch.seventh is None:
            if i == final or i + 1 >= n:
                return None
            c += 0.4 if strength[i] >= 1 else 2.5
        if prev is not None and prev.inversion == 2 and prev.seventh is None:
            if not (base(ch) in ("V", "V7") and ch.inversion == 0):
                return None
            if strength[i] > strength[i - 1]:
                c += 2.0
        # ---- start of piece / phrase
        if prev is None:
            if ch.degree == 0 and root_pos:
                pass
            elif ch.degree == 0:
                c += 1.0
            elif name in ("V", "V7") and root_pos:
                c += 1.5
            else:
                c += 4.0
        else:
            c += _progression(prev, ch)
            same = prev.numeral == ch.numeral
            if base(prev) == base(ch) and strength[i] > strength[i - 1] and strength[i] == 2 \
                    and not piece.fermatas[i - 1]:
                c += 2.0      # harmony syncopated across the bar line
            if same:
                c += 0.6
            if (i - 1) in ends and i - 1 != final:
                c = min(c, 1.0)  # new phrase: progression across the breath is free-er
        # ---- cadences
        if i == final:
            if not (ch.degree == 0 and root_pos and ch.seventh is None):
                return None
            if prev is not None:
                if base(prev) in ("V", "V7") and prev.inversion == 0:
                    pass                  # authentic cadence
                elif base(prev) in ("IV", "iv") and prev.inversion == 0:
                    c += 2.5              # plagal
                elif prev.degree == 0 and prev.inversion == 0 and repeated_final:
                    c += 0.5              # tonic re-struck after a cadence on the penultimate note
                else:
                    c += 8.0              # weak / inverted cadence
        elif i in ends:
            if ch.seventh is not None:
                c += 3.0
            if not root_pos:
                c += 3.0
            if ch.degree == 0:
                c += 0.0 if prev is not None and base(prev) in DOMINANTS else 1.5
            elif name == "V":
                c += 0.4                  # half cadence
            elif ch.degree == 5 and prev is not None and base(prev) in ("V", "V7"):
                c += 1.0                  # deceptive
            else:
                c += 4.0
        if repeated_final and i == final - 1 and prev is not None:
            if ch.degree == 0 and root_pos and ch.seventh is None:
                if not (base(prev) in ("V", "V7") and prev.inversion == 0):
                    c += 8.0
        if strength[i] == 2 and ch.inversion == 0:
            c -= 0.1                      # root position on the downbeat
        return c

    return harmonic


# numeral-specific progression overrides (from, to) -> cost, applied before the degree table
OVERRIDE = {("VII", "III"): 0.3, ("VII", "i"): 2.0, ("VII", "VI"): 1.5, ("VII", "iv"): 2.5,
            ("III", "VII"): 2.5, ("i", "VII"): 1.2, ("VI", "VII"): 1.5,
            ("IV", "V"): 0.6, ("ii", "V"): 0.6}   # melodic-minor IV/ii in minor


def _progression(a: Chord, b: Chord) -> float:
    if b.secondary:
        if a.secondary and a.base == b.base:
            return 0.9                          # re-voicing / inversion change of the same applied chord
        return 0.8
    if a.secondary:
        # an applied dominant must move to its target
        tgt = _target_degree(a.numeral.split("/")[1])
        return 0.2 if b.degree == tgt else 5.0
    if a.degree < 0 or b.degree < 0:
        return 3.0
    key = (a.base, b.base)
    if key in OVERRIDE:
        return OVERRIDE[key]
    return TRANS[a.degree][b.degree]


def _target_degree(sec: str) -> int:
    return ["I", "II", "III", "IV", "V", "VI", "VII"].index(sec.upper())


def validate_melody(piece: Piece) -> None:
    """Reject melodies no four-part setting can satisfy, with a precise reason."""
    from .voicing import RANGES
    lo, hi = RANGES["S"]
    sop = piece.voices["S"]
    for i, p in enumerate(sop):
        if not lo <= p.midi <= hi:
            raise HarmonizeError(f"note {i + 1} ({p.name()}) is outside the soprano range C4–A5; "
                                 f"transpose the melody")
    for i in range(1, len(sop)):
        a, b = sop[i - 1], sop[i]
        if abs(b.midi - a.midi) > 12 or abs(b.step - a.step) > 7:
            raise HarmonizeError(f"the melody leaps more than an octave between notes {i} and {i + 1} "
                                 f"({a.name()} → {b.name()}): with the alto kept within an octave of the "
                                 f"soprano and no voice overlap, no alto note can follow")
    short = [i for i, d in enumerate(piece.durations) if d < 1]
    if short:
        raise HarmonizeError(f"note {short[0] + 1} is shorter than a quarter: Chorale puts one chord "
                             "on every melody note, so melodies must move in quarters or longer")


MELODY_RULES = ("AUGMENTED_LEAP", "SEVENTH_LEAP", "LEAP_TOO_LARGE")


def melody_issues(violations) -> list:
    """Checker findings that concern only the given soprano line (not the harmonizer's work)."""
    return [v for v in violations if v.voices == ("S",) and v.rule in MELODY_RULES]


def harmonize(piece: Piece, chromatic: bool = False, beam: int = 120, k: int = 1) -> list[Result]:
    """Harmonize the soprano of `piece`; returns up to k distinct results, best first."""
    if "S" not in piece.voices or not piece.voices["S"]:
        raise HarmonizeError("the piece has no melody")
    validate_melody(piece)
    cands = candidates_for(piece, chromatic)
    fixed = [{"S": p} for p in piece.voices["S"]]
    harmonic = make_harmonic(piece)
    results: list[Result] = []
    used: list[dict[int, str]] = []

    weight = [0.8]

    def penalty(i: int, ch: Chord) -> float:
        return sum(weight[0] for u in used if u.get(i) == ch.base)

    attempts = 0
    while len(results) < k and attempts < 3 * k + 2:
        attempts += 1
        path = None
        err = None
        for b in (beam, beam * 4):
            try:
                path = beam_search(cands, fixed, harmonic, beam=b, penalty=penalty if used else None)
                break
            except NoSolution as e:
                err = e
        if path is None:
            if results:
                break
            raise HarmonizeError(str(err)) from None
        prog = {i: s.chord.base for i, s in enumerate(path)}
        if any(prog == u for u in used):
            weight[0] *= 2.0          # same progression again: push harder away from used chords
            continue
        used.append(prog)
        out = Piece(key=piece.key, meter=piece.meter, title=piece.title, tempo=piece.tempo,
                    durations=list(piece.durations), fermatas=list(piece.fermatas),
                    bar_starts=list(piece.bar_starts))
        for vi, v in enumerate("SATB"):
            out.voices[v] = [s.voicing.pitches[vi] for s in path]
        out.romans = [s.chord.numeral for s in path]
        true_cost = path[-1].cost - sum(s.parts.get("diversity", 0) for s in path)
        results.append(Result(out, path, round(true_cost, 3)))
    results.sort(key=lambda r: r.cost)
    return results
