"""The CHECKER: an independent pass over realised SATB music.

Rules are re-derived here from spelled `Interval` objects (theory.py) rather than
reusing the harmonizer's integer predicates, so the harmonizer can be graded by
code that did not produce it.  Every finding is a `Violation` with the rule id,
severity, the chord index (for transitions: the index of the *second* chord),
the voices involved and a human sentence.
"""
from __future__ import annotations

from dataclasses import dataclass

from .notation import Piece
from .theory import Chord, Interval, Pitch, TheoryError, identify, interval, melodic, parse_roman

VOICES = ("S", "A", "T", "B")
NAMES = {"S": "soprano", "A": "alto", "T": "tenor", "B": "bass"}
RANGES = {"S": ("C4", 60, "A5", 81), "A": ("G3", 55, "D5", 74),
          "T": ("C3", 48, "G4", 67), "B": ("E2", 40, "C4", 60)}

RULES = {
    # id: (severity, short description)
    "RANGE": ("error", "voice outside its range"),
    "CROSSING": ("error", "voices cross"),
    "SPACING": ("error", "more than an octave between adjacent upper voices"),
    "UNIDENTIFIED": ("error", "notes do not form a chord"),
    "WRONG_NOTE": ("error", "note not in the labelled chord"),
    "WRONG_INVERSION": ("error", "bass does not match the labelled inversion"),
    "BAD_NUMERAL": ("error", "unreadable Roman numeral"),
    "MISSING_ROOT": ("error", "chord root missing"),
    "MISSING_THIRD": ("error", "chord third missing"),
    "MISSING_SEVENTH": ("error", "labelled seventh missing"),
    "MISSING_FIFTH": ("warning", "fifth omitted from an inverted chord"),
    "DOUBLED_LT": ("error", "leading tone doubled"),
    "DOUBLED_SEVENTH": ("error", "chordal seventh doubled"),
    "DOUBLED_THIRD": ("warning", "third of a major triad doubled in root position"),
    "SIX_FOUR": ("warning", "6/4 chord that is not cadential, passing or pedal"),
    "PARALLEL_FIFTHS": ("error", "consecutive perfect fifths"),
    "PARALLEL_OCTAVES": ("error", "consecutive octaves or unisons"),
    "HIDDEN_PERFECT": ("error", "direct fifth/octave in outer voices with a leaping soprano"),
    "UNEQUAL_FIFTHS": ("warning", "diminished fifth to perfect fifth against the bass"),
    "OVERLAP": ("error", "voice overlaps the previous note of a neighbouring voice"),
    "LEAP_TOO_LARGE": ("error", "melodic leap larger than an octave"),
    "SEVENTH_LEAP": ("error", "melodic leap of a seventh"),
    "AUGMENTED_LEAP": ("error", "augmented melodic interval"),
    "INNER_LEAP": ("warning", "inner voice leaps more than a fifth"),
    "UNRESOLVED_LT": ("error", "leading tone in an outer voice does not resolve up to the tonic"),
    "FRUSTRATED_LT": ("warning", "leading tone in an inner voice does not resolve"),
    "UNRESOLVED_SEVENTH": ("error", "chordal seventh does not resolve down by step"),
    "CROSS_RELATION": ("warning", "chromatic alteration split between two voices"),
    "RETROGRESSION": ("warning", "dominant moves to a predominant"),
    "SYNCOPATED_HARMONY": ("warning", "same harmony repeated from a weak beat onto the downbeat"),
    "WEAK_ENDING": ("warning", "piece does not end with a perfect authentic or plagal cadence"),
}


@dataclass(frozen=True)
class Violation:
    rule: str
    index: int
    voices: tuple[str, ...]
    message: str

    @property
    def severity(self) -> str:
        return RULES[self.rule][0]

    def to_dict(self) -> dict:
        return {"rule": self.rule, "severity": self.severity, "index": self.index,
                "voices": list(self.voices), "message": self.message}

    def __str__(self) -> str:
        return f"[{self.severity}] chord {self.index + 1}: {self.message} ({self.rule})"


def _perfect_kind(iv: Interval) -> str | None:
    if iv.quality != "P":
        return None
    return {0: "octave", 4: "fifth"}.get(iv.simple)


def analyze_chords(piece: Piece) -> tuple[list[Chord | None], list[Violation]]:
    """Chord for every event: the user's Roman numeral if given, else identification."""
    out: list[Chord | None] = []
    vs: list[Violation] = []
    key = piece.key
    n = len(piece)
    for i in range(n):
        notes = [piece.voices[v][i] for v in VOICES]
        pcs = {p.pc for p in notes}
        bass = notes[3].pc
        label = piece.romans[i] if piece.romans else None
        ch = None
        if label:
            try:
                ch = parse_roman(label, key)
            except TheoryError as e:
                vs.append(Violation("BAD_NUMERAL", i, (), str(e)))
            if ch is not None:
                for v, p in zip(VOICES, notes):
                    if p.pc not in ch.tones:
                        vs.append(Violation("WRONG_NOTE", i, (v,),
                                            f"{NAMES[v]} {p.name()} is not in {label} "
                                            f"({' '.join(t.name() for t in ch.tones)})"))
                if bass != ch.bass and bass in ch.tones:
                    vs.append(Violation("WRONG_INVERSION", i, ("B",),
                                        f"bass {notes[3].name()} but {label} puts {ch.bass.name()} in the bass"))
        if ch is None:
            ch = identify(pcs, bass, key)
            if ch is None:
                vs.append(Violation("UNIDENTIFIED", i, (),
                                    f"{' '.join(p.name() for p in notes)} is not a triad or seventh chord"))
        out.append(ch)
    return out, vs


def check(piece: Piece) -> tuple[list[Violation], list[Chord | None]]:
    """Run every rule. Returns (violations sorted by position, chords)."""
    for v in VOICES:
        if v not in piece.voices:
            raise ValueError("check() needs a four-part (SATB) piece")
    chords, vs = analyze_chords(piece)
    n = len(piece)
    for i in range(n):
        notes = [piece.voices[v][i] for v in VOICES]
        vs += _vertical(i, notes, chords[i], piece, chords)
        if i:
            prev = [piece.voices[v][i - 1] for v in VOICES]
            vs += _horizontal(i, prev, notes, chords[i - 1], chords[i], piece)
    vs += _ending(piece, chords)
    order = list(RULES)
    vs.sort(key=lambda x: (x.index, order.index(x.rule), x.voices))
    return vs, chords


def _vertical(i: int, notes: list[Pitch], ch: Chord | None, piece: Piece, chords) -> list[Violation]:
    out = []
    for v, p in zip(VOICES, notes):
        lo_n, lo, hi_n, hi = RANGES[v]
        if not lo <= p.midi <= hi:
            out.append(Violation("RANGE", i, (v,), f"{NAMES[v]} {p.name()} is outside {lo_n}–{hi_n}"))
    for a, b in zip(range(3), range(1, 4)):
        hi_p, lo_p = notes[a], notes[b]
        if (lo_p.midi, lo_p.step) > (hi_p.midi, hi_p.step):
            out.append(Violation("CROSSING", i, (VOICES[a], VOICES[b]),
                                 f"{NAMES[VOICES[b]]} {lo_p.name()} is above {NAMES[VOICES[a]]} {hi_p.name()}"))
    for a, b in ((0, 1), (1, 2)):
        if notes[a].midi - notes[b].midi > 12:
            out.append(Violation("SPACING", i, (VOICES[a], VOICES[b]),
                                 f"{interval(notes[a], notes[b]).name()} between {NAMES[VOICES[a]]} and "
                                 f"{NAMES[VOICES[b]]} (max an octave)"))
    if ch is None:
        return out
    pcs = [p.pc for p in notes]
    if ch.root not in pcs:
        out.append(Violation("MISSING_ROOT", i, (), f"{ch.numeral} has no root ({ch.root.name()})"))
    if ch.third not in pcs:
        out.append(Violation("MISSING_THIRD", i, (), f"{ch.numeral} has no third ({ch.third.name()})"))
    if ch.seventh is not None and ch.seventh not in pcs:
        out.append(Violation("MISSING_SEVENTH", i, (), f"{ch.numeral} has no seventh ({ch.seventh.name()})"))
    if ch.inversion > 0 and ch.fifth not in pcs and ch.root in pcs and ch.third in pcs:
        out.append(Violation("MISSING_FIFTH", i, (), f"inverted {ch.numeral} omits its fifth ({ch.fifth.name()})"))
    lt = piece.key.leading_tone if ch.function == "D" and not ch.secondary else ch.leading_tone
    if lt is not None and lt in ch.tones and pcs.count(lt) > 1:
        vv = tuple(v for v, p in zip(VOICES, notes) if p.pc == lt)
        out.append(Violation("DOUBLED_LT", i, vv, f"leading tone {lt.name()} doubled in {ch.numeral}"))
    if ch.seventh is not None and pcs.count(ch.seventh) > 1:
        vv = tuple(v for v, p in zip(VOICES, notes) if p.pc == ch.seventh)
        out.append(Violation("DOUBLED_SEVENTH", i, vv, f"seventh {ch.seventh.name()} doubled in {ch.numeral}"))
    major = (ch.third.semis - ch.root.semis) % 12 == 4
    if ch.seventh is None and ch.inversion == 0 and major and pcs.count(ch.third) > 1 and len(set(pcs)) == 3:
        out.append(Violation("DOUBLED_THIRD", i, (), f"third {ch.third.name()} doubled in root-position {ch.numeral}"))
    if ch.seventh is None and ch.inversion == 2:
        n = len(piece)
        bass = notes[3]
        nxt = chords[i + 1] if i + 1 < n else None
        prv = chords[i - 1] if i > 0 else None
        nb = piece.voices["B"][i + 1] if i + 1 < n else None
        pb = piece.voices["B"][i - 1] if i > 0 else None
        cadential = nxt is not None and nb is not None and nb.pc == bass.pc and nxt.root == bass.pc \
            and nxt.inversion == 0
        pedal = pb is not None and nb is not None and pb.midi == bass.midi == nb.midi
        passing = pb is not None and nb is not None and abs(interval(pb, nb).generic) == 2 \
            and interval(pb, bass).generic == 1 and interval(bass, nb).generic == 1 \
            and prv is not None and nxt is not None and prv.base == nxt.base
        if not (cadential or pedal or passing):
            out.append(Violation("SIX_FOUR", i, ("B",), f"{ch.numeral} is not a cadential, passing or pedal 6/4"))
    return out


def _horizontal(i: int, prev: list[Pitch], cur: list[Pitch], pc: Chord | None, cc: Chord | None,
                piece: Piece) -> list[Violation]:
    out = []
    for a in range(4):
        for b in range(a + 1, 4):
            k1 = _perfect_kind(interval(prev[a], prev[b]))
            k2 = _perfect_kind(interval(cur[a], cur[b]))
            moved = prev[a] != cur[a] or prev[b] != cur[b]
            if k1 and k1 == k2 and moved:
                da, _ = melodic(prev[a], cur[a])
                db, _ = melodic(prev[b], cur[b])
                how = "by contrary motion" if da and db and da != db else "in parallel"
                rule = "PARALLEL_FIFTHS" if k1 == "fifth" else "PARALLEL_OCTAVES"
                out.append(Violation(rule, i, (VOICES[a], VOICES[b]),
                                     f"{k1}s {how} between {NAMES[VOICES[a]]} and {NAMES[VOICES[b]]} "
                                     f"({prev[a].name()}/{prev[b].name()} → {cur[a].name()}/{cur[b].name()})"))
            if b == 3 and k2 == "fifth":
                i1 = interval(prev[a], prev[b])
                if i1.simple == 4 and i1.quality == "d" and moved:
                    out.append(Violation("UNEQUAL_FIFTHS", i, (VOICES[a], "B"),
                                         f"d5 → P5 between {NAMES[VOICES[a]]} and bass"))
    # direct (hidden) perfect intervals in the outer voices
    ds, si = melodic(prev[0], cur[0])
    db, _ = melodic(prev[3], cur[3])
    k = _perfect_kind(interval(cur[0], cur[3]))
    if k and ds and db and ds == db and si.generic > 1:
        out.append(Violation("HIDDEN_PERFECT", i, ("S", "B"),
                             f"direct {k} between soprano and bass with the soprano leaping "
                             f"({prev[0].name()} → {cur[0].name()})"))
    for a in range(3):
        b = a + 1
        if cur[b].midi > prev[a].midi:
            out.append(Violation("OVERLAP", i, (VOICES[b], VOICES[a]),
                                 f"{NAMES[VOICES[b]]} {cur[b].name()} rises above the previous "
                                 f"{NAMES[VOICES[a]]} note {prev[a].name()}"))
        if cur[a].midi < prev[b].midi:
            out.append(Violation("OVERLAP", i, (VOICES[a], VOICES[b]),
                                 f"{NAMES[VOICES[a]]} {cur[a].name()} drops below the previous "
                                 f"{NAMES[VOICES[b]]} note {prev[b].name()}"))
    for vi, v in enumerate(VOICES):
        d, iv = melodic(prev[vi], cur[vi])
        if not d:
            continue
        if iv.semis > 12 or iv.generic > 7:
            out.append(Violation("LEAP_TOO_LARGE", i, (v,), f"{NAMES[v]} leaps {iv.name()} "
                                 f"({prev[vi].name()} → {cur[vi].name()})"))
        elif iv.simple == 6 and iv.generic == 6:
            out.append(Violation("SEVENTH_LEAP", i, (v,), f"{NAMES[v]} leaps a seventh "
                                 f"({prev[vi].name()} → {cur[vi].name()})"))
        elif iv.quality.startswith("A") and iv.generic > 0:   # A1 = chromatic inflection, allowed
            out.append(Violation("AUGMENTED_LEAP", i, (v,), f"{NAMES[v]} moves by {iv.name()} "
                                 f"({prev[vi].name()} → {cur[vi].name()})"))
        elif v in ("A", "T") and iv.semis > 7:
            out.append(Violation("INNER_LEAP", i, (v,), f"{NAMES[v]} leaps {iv.name()} "
                                 f"({prev[vi].name()} → {cur[vi].name()})"))
    for a in range(4):
        for b in range(4):
            if a == b:
                continue
            x, y = prev[a], cur[b]
            if x.letter == y.letter and x.alter != y.alter and cur[a].pc != y.pc and \
                    not any(prev[k].pc == y.pc for k in range(4)) and prev[b].pc != x.pc:
                out.append(Violation("CROSS_RELATION", i, (VOICES[a], VOICES[b]),
                                     f"{x.name()} in the {NAMES[VOICES[a]]} against {y.name()} in the "
                                     f"{NAMES[VOICES[b]]}"))
    if pc is None or cc is None:
        return out
    # leading tone
    if pc.leading_tone is not None and pc.root != cc.root:
        lt = pc.leading_tone
        target = lt.transpose(1, 1)
        if target in cc.tones:
            for vi, v in enumerate(VOICES):
                if prev[vi].pc != lt:
                    continue
                d, iv = melodic(prev[vi], cur[vi])
                if d == 1 and iv.name() == "m2" and cur[vi].pc == target:
                    continue
                if v in ("S", "B"):
                    out.append(Violation("UNRESOLVED_LT", i, (v,),
                                         f"leading tone {prev[vi].name()} in the {NAMES[v]} goes to {cur[vi].name()} "
                                         f"instead of {target.name()}"))
                elif not (d == 0 and lt in cc.tones):
                    out.append(Violation("FRUSTRATED_LT", i, (v,),
                                         f"leading tone {prev[vi].name()} in the {NAMES[v]} goes to {cur[vi].name()}"))
    # chordal seventh
    if pc.seventh is not None and pc.root != cc.root:
        for vi, v in enumerate(VOICES):
            if prev[vi].pc != pc.seventh:
                continue
            d, iv = melodic(prev[vi], cur[vi])
            if not (d == -1 and iv.generic == 1 and cur[vi].pc in cc.tones):
                out.append(Violation("UNRESOLVED_SEVENTH", i, (v,),
                                     f"seventh {prev[vi].name()} of {pc.numeral} in the {NAMES[v]} goes to "
                                     f"{cur[vi].name()} (must fall by step)"))
    # harmonic syntax
    if pc.function == "D" and not pc.secondary and cc.function == "S" and not cc.secondary \
            and not piece.fermatas[i - 1]:
        out.append(Violation("RETROGRESSION", i, (), f"{pc.numeral} → {cc.numeral}"))
    if pc.base == cc.base and pc.inversion == cc.inversion and piece.strength(i) == 2 \
            and piece.strength(i - 1) < 2 and not piece.fermatas[i - 1]:
        out.append(Violation("SYNCOPATED_HARMONY", i, (), f"{cc.numeral} repeated across the bar line"))
    return out


def _ending(piece: Piece, chords) -> list[Violation]:
    n = len(piece)
    if n < 2 or chords[-1] is None or chords[-2] is None:
        return []
    tonic = piece.key.tonic
    j = n - 1
    while j >= 2 and chords[j - 1] is not None and chords[j - 1].root == tonic and chords[j - 1].inversion == 0 \
            and chords[j].root == tonic and piece.voices["S"][j - 1].pc == tonic:
        j -= 1            # a re-struck final tonic: the cadence is the one before it
    last, pen = chords[j], chords[j - 1]
    if pen is None:
        return []
    ok_last = last.root == tonic and last.inversion == 0 and not last.secondary
    ok_pen = (pen.base in ("V", "IV", "iv") and pen.inversion == 0 and not pen.secondary)
    if not (ok_last and ok_pen and piece.voices["S"][-1].pc == tonic):
        return [Violation("WEAK_ENDING", n - 1, (),
                          f"ends {pen.numeral} → {last.numeral} with {piece.voices['S'][-1].name()} on top")]
    return []


def summary(vs: list[Violation]) -> dict:
    errors = sum(1 for v in vs if v.severity == "error")
    warnings = len(vs) - errors
    score = max(0, 100 - 8 * errors - 2 * warnings)
    return {"errors": errors, "warnings": warnings, "score": score}
