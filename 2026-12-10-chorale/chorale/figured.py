"""Figured-bass realization: bass line + figures -> full SATB.

Figures are read the way a continuo player reads them, relative to the key
signature: ``6`` = a third and a sixth above the bass, ``64``, ``7``, ``65``,
``43``, ``42``/``2``; an accidental before or after a number alters that
interval, a lone accidental (``#``, ``b``, ``n``) alters the third. Commas
separate stacked figures (``7,#``). The realised chord is identified (so the
leading tone and chordal seventh are known) and the upper three voices are
chosen by the same beam search the harmonizer uses, with the bass fixed.
"""
from __future__ import annotations

import re

from .notation import Piece
from .search import NoSolution, beam_search
from .theory import Chord, Key, PC, Pitch, identify
from .voicing import RANGES

FIGURE_SETS = {
    "": (3, 5), "5": (3, 5), "53": (3, 5), "3": (3, 5),
    "6": (3, 6), "63": (3, 6),
    "64": (4, 6),
    "7": (3, 5, 7), "753": (3, 5, 7), "73": (3, 7), "75": (3, 5, 7),
    "65": (3, 5, 6), "653": (3, 5, 6),
    "43": (3, 4, 6), "643": (3, 4, 6),
    "42": (2, 4, 6), "642": (2, 4, 6), "2": (2, 4, 6), "4": None,
}
_ACC = {"#": 1, "b": -1, "n": 0}


class FiguredError(ValueError):
    pass


def parse_figure(fig: str) -> tuple[tuple[int, ...], dict[int, str]]:
    """'6#' -> ((3, 6), {6: '#'});  '#' -> ((3, 5), {3: '#'});  '7,#' -> ((3,5,7), {3:'#'})."""
    raw = fig.replace(" ", "").replace("/", ",")
    nums: list[int] = []
    accs: dict[int, str] = {}
    for part in [p for p in raw.split(",")] if raw else [""]:
        m = re.fullmatch(r"([#bn]?)(\d*)([#bn]?)", part)
        if not m or (m.group(1) and m.group(3)):
            raise FiguredError(f"cannot read figure {fig!r}")
        acc = m.group(1) or m.group(3)
        digits = m.group(2)
        if not digits:
            if acc:
                accs[3] = acc
            continue
        if len(digits) > 1 and acc:
            raise FiguredError(f"figure {fig!r}: write an altered interval on its own, e.g. '6#,4' or '#6'")
        nums.extend(int(d) for d in digits)
        if acc:
            accs[int(digits)] = acc
    key = "".join(str(n) for n in sorted(set(nums), reverse=True))
    if key == "4" or key not in FIGURE_SETS or FIGURE_SETS.get(key) is None:
        if key in ("4", "54", "94", "98", "9"):
            raise FiguredError(f"figure {fig!r} is a suspension; Chorale realizes chords only (use 5, 6, 64, 7, 65, 43, 42)")
        raise FiguredError(f"unknown figure {fig!r} (use 5, 6, 64, 7, 65, 43, 42, with # b n alterations)")
    ivs = FIGURE_SETS[key]
    for a in accs:
        if a not in ivs:
            ivs = tuple(sorted(set(ivs) | {a}))
    return ivs, accs


def figure_pcs(bass: Pitch, fig: str, key: Key) -> set[PC]:
    ivs, accs = parse_figure(fig)
    sig = key.signature()
    out = {bass.pc}
    for n in ivs:
        letter = (bass.letter + n - 1) % 7
        alter = sig.get(letter, 0)
        if n in accs:
            alter = alter + _ACC[accs[n]] if accs[n] != "n" else 0
        out.add(PC(letter, alter))
    return out


def realize(piece: Piece, beam: int = 160) -> Piece:
    """Return an SATB Piece realizing the figured bass in `piece` (B voice + figures)."""
    if "B" not in piece.voices or piece.figures is None:
        raise FiguredError("figured bass needs a B: line (figures in parentheses, e.g. 'A2(6)')")
    key = piece.key
    bass = piece.voices["B"]
    lo, hi = RANGES["B"]
    chords: list[list[Chord]] = []
    for i, (b, fig) in enumerate(zip(bass, piece.figures)):
        if not lo <= b.midi <= hi:
            raise FiguredError(f"bass note {i + 1} ({b.name()}) is outside the bass range E2–C4")
        try:
            pcs = figure_pcs(b, fig, key)
        except FiguredError as e:
            raise FiguredError(f"note {i + 1}: {e}") from None
        ch = identify(pcs, b.pc, key)
        if ch is None or set(ch.tones) != pcs:
            names = " ".join(sorted(p.name() for p in pcs))
            raise FiguredError(f"note {i + 1}: {b.name()}({fig or '5'}) gives {names}, which is not a triad or "
                               f"seventh chord")
        chords.append([ch])
    fixed = [{"B": b} for b in bass]
    final = len(bass) - 1

    def harmonic(i, prev, ch):
        return 0.0

    def shape(a, b):
        # give the free soprano a singable line: avoid repeated notes, prefer steps
        d = abs(b.midi[0] - a.midi[0])
        return 1.6 if d == 0 else 0.0 if d <= 2 else 0.4 if d <= 4 else 0.9

    try:
        path = beam_search(chords, fixed, harmonic, beam=beam, shape=shape)
    except NoSolution:
        try:
            path = beam_search(chords, fixed, harmonic, beam=beam * 4, shape=shape)
        except NoSolution as e:
            raise FiguredError(f"no legal realization: {e}") from None
    out = Piece(key=key, meter=piece.meter, title=piece.title, tempo=piece.tempo,
                durations=list(piece.durations), fermatas=list(piece.fermatas),
                bar_starts=list(piece.bar_starts))
    for vi, v in enumerate("SATB"):
        out.voices[v] = [s.voicing.pitches[vi] for s in path]
    out.romans = [s.chord.numeral for s in path]
    return out
