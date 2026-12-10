"""Plain-text input formats.

Melody / SATB file::

    title: Old Hundredth
    key: G major
    meter: 4/4
    tempo: 80
    S: G4:h | G4 F#4 E4 D4 | G4:h A4 B4^ ...      # ^ = fermata (phrase end)
    A: ...                                         # optional (SATB files)
    T: ...
    B: ...
    R: I V6 vi ...                                 # optional Roman numerals ('-' = none)

A file with only an ``S:`` line (or bare note lines) is a melody.  Durations:
``w`` whole, ``dh`` dotted half, ``h`` half, ``dq`` dotted quarter, ``q`` quarter
(default), ``e`` eighth.  ``|`` bar lines are optional but, when present, every
complete bar is checked against the meter.

Figured bass uses ``B:`` with figures in parentheses: ``C3 F3(6) G2(7) C3``.
Cantus firmus files use ``CF:``.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from fractions import Fraction

from .theory import Key, Pitch, TheoryError, parse_key, parse_pitch

DURATIONS = {"w": Fraction(4), "dh": Fraction(3), "h": Fraction(2), "dq": Fraction(3, 2),
             "q": Fraction(1), "e": Fraction(1, 2)}
DURATION_NAMES = {v: k for k, v in DURATIONS.items()}
VOICES = ("S", "A", "T", "B")


class NotationError(ValueError):
    """Input file problem, with a line number when known."""

    def __init__(self, msg: str, line: int | None = None):
        self.line = line
        super().__init__(f"line {line}: {msg}" if line else msg)


@dataclass
class Piece:
    key: Key
    meter: tuple[int, int] = (4, 4)
    title: str = "Untitled"
    tempo: int = 72
    durations: list[Fraction] = field(default_factory=list)   # in quarter notes
    fermatas: list[bool] = field(default_factory=list)
    bar_starts: list[int] = field(default_factory=list)       # event indices that start a bar
    voices: dict[str, list[Pitch]] = field(default_factory=dict)
    romans: list[str | None] | None = None
    figures: list[str] | None = None

    def __len__(self) -> int:
        return len(self.durations)

    @property
    def bar_length(self) -> Fraction:
        num, den = self.meter
        return Fraction(num * 4, den)

    @property
    def offsets(self) -> list[Fraction]:
        out, t = [], Fraction(0)
        for d in self.durations:
            out.append(t)
            t += d
        return out

    @property
    def pickup(self) -> Fraction:
        """Length of the anacrusis (0 if the piece starts on a downbeat)."""
        if len(self.bar_starts) > 1 and self.bar_starts[0] == 0:
            first_bar = sum(self.durations[self.bar_starts[0]:self.bar_starts[1]])
            if first_bar < self.bar_length:
                return first_bar
        return Fraction(0)

    def strength(self, i: int) -> int:
        """Metric weight of event i: 2 downbeat, 1 secondary strong beat, 0 weak."""
        pos = (self.offsets[i] - self.pickup) % self.bar_length
        if pos == 0:
            return 2
        num, den = self.meter
        if num in (4, 6, 12) and pos == self.bar_length / 2:
            return 1
        return 0

    def phrase_ends(self) -> list[int]:
        ends = [i for i, f in enumerate(self.fermatas) if f]
        if len(self) and (not ends or ends[-1] != len(self) - 1):
            ends.append(len(self) - 1)
        return ends

    def measure_of(self) -> list[int]:
        """Measure number (0-based) of every event, using bar lines or the meter."""
        out, bar = [], -1
        starts = set(self.bar_starts)
        if starts:
            for i in range(len(self)):
                if i in starts:
                    bar += 1
                out.append(max(bar, 0))
            return out
        for i, t in enumerate(self.offsets):
            out.append(int((t - self.pickup + self.bar_length) // self.bar_length)
                       - (1 if self.pickup == 0 else 0))
        return out


_TOKEN_RE = re.compile(r"^(?P<pitch>[A-Ga-g](?:#{1,2}|b{1,2}|x)?-?\d)"
                       r"(?:\((?P<fig>[^)]*)\))?(?::(?P<dur>[a-z]+))?(?P<ferm>\^)?$")


def _parse_voice(text: str, lineno: int, allow_figures: bool = False):
    """Parse one voice line -> (pitches, durations-or-None, fermatas, bar_starts, figures)."""
    pitches, durs, ferms, figs, bar_starts = [], [], [], [], []
    explicit = []
    pending_bar = True
    for tok in text.replace("|", " | ").split():
        if tok == "|":
            pending_bar = True
            continue
        m = _TOKEN_RE.match(tok)
        if not m:
            hint = ""
            if tok.lower().startswith("r"):
                hint = " (rests are not supported: chorales are continuous)"
            raise NotationError(f"cannot read note {tok!r}{hint}; expected e.g. G4, F#4:h, B4^, C3(6)", lineno)
        if m.group("fig") is not None and not allow_figures:
            raise NotationError(f"figures like {tok!r} are only allowed in a figured-bass B: line", lineno)
        try:
            p = parse_pitch(m.group("pitch"))
        except TheoryError as e:
            raise NotationError(str(e), lineno) from None
        dcode = m.group("dur")
        if dcode is not None and dcode not in DURATIONS:
            raise NotationError(f"unknown duration {dcode!r} in {tok!r} (use w, dh, h, dq, q, e)", lineno)
        if pending_bar:
            bar_starts.append(len(pitches))
            pending_bar = False
        pitches.append(p)
        durs.append(DURATIONS[dcode or "q"])
        explicit.append(dcode is not None)
        ferms.append(bool(m.group("ferm")))
        figs.append((m.group("fig") or "").replace(" ", ""))
    return pitches, durs, explicit, ferms, bar_starts, figs


def parse(text: str, kind: str = "auto") -> Piece:
    """Parse a melody, SATB, figured-bass ('figured') or cantus firmus ('cf') file."""
    header: dict[str, tuple[str, int]] = {}
    lines: dict[str, list[tuple[str, int]]] = {}
    for lineno, raw in enumerate(text.splitlines(), 1):
        line = re.sub(r"(^|\s)#.*$", "", raw).strip()   # '#' after space = comment (F#4 is a note)
        if not line:
            continue
        m = re.match(r"^([A-Za-z]+)\s*:\s*(.*)$", line)
        if m and m.group(1).lower() in ("title", "key", "meter", "time", "tempo"):
            name = m.group(1).lower()
            header["meter" if name == "time" else name] = (m.group(2).strip(), lineno)
            continue
        if m and m.group(1).upper() in VOICES + ("R", "CF", "CP"):
            lines.setdefault(m.group(1).upper(), []).append((m.group(2), lineno))
            continue
        if m:
            raise NotationError(f"unknown field {m.group(1)!r} (expected title/key/meter/tempo/S/A/T/B/R/CF/CP)", lineno)
        lines.setdefault("S", []).append((line, lineno))   # bare note lines = melody
    if "key" not in header:
        raise NotationError("missing 'key:' line (e.g. 'key: G major')")
    try:
        key = parse_key(header["key"][0])
    except TheoryError as e:
        raise NotationError(str(e), header["key"][1]) from None
    meter = (4, 4)
    if "meter" in header:
        mm = re.match(r"^(\d+)\s*/\s*(\d+)$", header["meter"][0])
        if not mm or int(mm.group(2)) not in (2, 4, 8) or not 1 <= int(mm.group(1)) <= 12:
            raise NotationError(f"bad meter {header['meter'][0]!r} (expected e.g. 4/4, 3/4)", header["meter"][1])
        meter = (int(mm.group(1)), int(mm.group(2)))
    tempo = 72
    if "tempo" in header:
        if not header["tempo"][0].isdigit() or not 20 <= int(header["tempo"][0]) <= 300:
            raise NotationError("tempo must be a number of quarter notes per minute (20-300)", header["tempo"][1])
        tempo = int(header["tempo"][0])
    title = header.get("title", ("Untitled", 0))[0] or "Untitled"
    piece = Piece(key=key, meter=meter, title=title, tempo=tempo)

    if kind == "auto":
        kind = "satb" if any(v in lines for v in "ATB") else "melody"
        if "CF" in lines:
            kind = "cf"
    lead = {"melody": "S", "satb": "S", "figured": "B", "cf": "CF"}[kind]
    if lead not in lines:
        raise NotationError(f"no {lead}: line found" + (" — a melody needs notes" if lead == "S" else ""))

    def joined(v):
        segs = lines[v]
        return " | ".join(s for s, _ in segs) if len(segs) > 1 else segs[0][0], segs[0][1]

    text_lead, ln = joined(lead)
    pitches, durs, _, ferms, bars, figs = _parse_voice(text_lead, ln, allow_figures=(kind == "figured"))
    if not pitches:
        raise NotationError(f"{lead}: line has no notes", ln)
    # bar lines only "count" if the user wrote at least one '|'
    has_bars = "|" in text_lead or len(lines[lead]) > 1
    piece.durations, piece.fermatas = durs, ferms
    piece.bar_starts = bars if has_bars else []
    piece.voices["B" if kind == "figured" else "S"] = pitches
    if kind == "figured":
        piece.figures = figs
    if kind == "cf":
        piece.voices = {"CF": pitches}
        if "CP" in lines:
            t, cl = joined("CP")
            ps, _, _, _, _, _ = _parse_voice(t, cl)
            if len(ps) != len(pitches):
                raise NotationError(f"CP: has {len(ps)} notes but CF: has {len(pitches)}", cl)
            piece.voices["CP"] = ps
    if kind == "satb":
        for v in "ATB":
            if v not in lines:
                raise NotationError(f"SATB file is missing the {v}: line")
            t, vl = joined(v)
            ps, ds, explicit, fs, _, _ = _parse_voice(t, vl)
            if len(ps) != len(pitches):
                raise NotationError(f"{v}: has {len(ps)} notes but S: has {len(pitches)} "
                                    "(Chorale's SATB format is homorhythmic: one note per voice per chord)", vl)
            for i, (d, e) in enumerate(zip(ds, explicit)):
                if e and d != durs[i]:
                    raise NotationError(f"{v}: note {i + 1} lasts {DURATION_NAMES.get(d, d)} but the soprano's lasts "
                                        f"{DURATION_NAMES.get(durs[i], durs[i])}; voices must move together", vl)
            piece.voices[v] = ps
        piece.voices = {v: piece.voices[v] for v in VOICES}
    if "R" in lines:
        t, rl = joined("R")
        toks = [x for x in t.replace("|", " ").split()]
        if len(toks) != len(pitches):
            raise NotationError(f"R: has {len(toks)} numerals but there are {len(pitches)} chords", rl)
        piece.romans = [None if x == "-" else x for x in toks]
    _check_bars(piece, ln)
    return piece


def _check_bars(piece: Piece, lineno: int) -> None:
    if not piece.bar_starts:
        bl = piece.bar_length
        for i, (t, d) in enumerate(zip(piece.offsets, piece.durations)):
            if (t % bl) + d > bl:
                raise NotationError(f"note {i + 1} starts on beat {float(t % bl) + 1:g} and lasts past the bar line "
                                    f"in {piece.meter[0]}/{piece.meter[1]}; Chorale has no ties — add '|' bar "
                                    f"lines (for a pickup) or shorten the note", lineno)
        return
    bl = piece.bar_length
    starts = piece.bar_starts + [len(piece)]
    nbars = len(starts) - 1
    for b in range(nbars):
        total = sum(piece.durations[starts[b]:starts[b + 1]])
        first, last = b == 0, b == nbars - 1
        if total > bl or (total < bl and not (first or last)):
            raise NotationError(f"bar {b + 1} has {_beats(total)} but {piece.meter[0]}/{piece.meter[1]} "
                                f"needs {_beats(bl)}", lineno)


def _beats(q: Fraction) -> str:
    return f"{float(q):g} quarter{'s' if q != 1 else ''}"


def format_voice(pitches, durations, fermatas, bar_starts=()) -> str:
    starts = set(bar_starts)
    out = []
    for i, (p, d, f) in enumerate(zip(pitches, durations, fermatas)):
        if i in starts and i > 0:
            out.append("|")
        tok = p.name()
        if d != 1:
            tok += ":" + DURATION_NAMES[d]
        if f:
            tok += "^"
        out.append(tok)
    return " ".join(out)


def format_piece(piece: Piece) -> str:
    """Serialize a Piece back to the SATB text format (round-trips through parse)."""
    lines = [f"title: {piece.title}", f"key: {piece.key.name()}",
             f"meter: {piece.meter[0]}/{piece.meter[1]}", f"tempo: {piece.tempo}"]
    for v, ps in piece.voices.items():
        if v == "S":
            lines.append(f"S: {format_voice(ps, piece.durations, piece.fermatas, piece.bar_starts)}")
        else:
            lines.append(f"{v}: " + format_voice(ps, [Fraction(1)] * len(ps), [False] * len(ps), piece.bar_starts))
    if piece.romans:
        starts = set(piece.bar_starts)
        toks = []
        for i, r in enumerate(piece.romans):
            if i in starts and i > 0:
                toks.append("|")
            toks.append(r or "-")
        lines.append("R: " + " ".join(toks))
    return "\n".join(lines) + "\n"
