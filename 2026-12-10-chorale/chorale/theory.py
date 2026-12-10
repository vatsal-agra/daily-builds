"""Music-theory core: spelled pitches, intervals, keys, Roman numerals, chords.

Everything is *spelled*: C# and Db are different pitch classes here, because
voice-leading rules (augmented seconds, leading tones, chordal sevenths) depend
on spelling, not just on the sounding semitone.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

LETTERS = "CDEFGAB"
NATURAL_SEMIS = [0, 2, 4, 5, 7, 9, 11]
# semitone size of the "perfect or major" version of each simple generic interval
BASE_SIZE = [0, 2, 4, 5, 7, 9, 11]
PERFECT_CLASS = {0, 3, 4}  # unison, fourth, fifth


class TheoryError(ValueError):
    """Raised for malformed pitches, keys, Roman numerals or figures."""


# --------------------------------------------------------------------------- pitch classes
@dataclass(frozen=True, order=True)
class PC:
    """Spelled pitch class: letter index 0..6 (C..B) plus alteration in semitones."""
    letter: int
    alter: int = 0

    @property
    def semis(self) -> int:
        return (NATURAL_SEMIS[self.letter] + self.alter) % 12

    def name(self) -> str:
        acc = "#" * self.alter if self.alter > 0 else "b" * (-self.alter)
        return LETTERS[self.letter] + acc

    def __str__(self) -> str:
        return self.name()

    def transpose(self, generic: int, semis: int) -> "PC":
        """Move up by a diatonic step count and an exact semitone count."""
        letter = (self.letter + generic) % 7
        natural = NATURAL_SEMIS[letter]
        target = (self.semis + semis) % 12
        alter = (target - natural + 6) % 12 - 6
        return PC(letter, alter)


_PC_RE = re.compile(r"^([A-Ga-g])(#{1,2}|b{1,2}|x)?$")


def parse_pc(text: str) -> PC:
    m = _PC_RE.match(text.strip())
    if not m:
        raise TheoryError(f"bad pitch class {text!r} (expected e.g. C, F#, Bb)")
    acc = m.group(2) or ""
    alter = 2 if acc == "x" else acc.count("#") - acc.count("b")
    return PC(LETTERS.index(m.group(1).upper()), alter)


# --------------------------------------------------------------------------- pitches
@dataclass(frozen=True, order=True)
class Pitch:
    """A spelled pitch with octave (scientific pitch notation, C4 = middle C)."""
    step: int          # diatonic step number: octave*7 + letter  (sort key)
    alter: int = 0

    @staticmethod
    def make(letter: int, alter: int, octave: int) -> "Pitch":
        return Pitch(octave * 7 + letter, alter)

    @property
    def letter(self) -> int:
        return self.step % 7

    @property
    def octave(self) -> int:
        return self.step // 7

    @property
    def pc(self) -> PC:
        return PC(self.letter, self.alter)

    @property
    def midi(self) -> int:
        return 12 * (self.octave + 1) + NATURAL_SEMIS[self.letter] + self.alter

    def name(self) -> str:
        return self.pc.name() + str(self.octave)

    def __str__(self) -> str:
        return self.name()

    def __repr__(self) -> str:
        return f"Pitch({self.name()})"


_PITCH_RE = re.compile(r"^([A-Ga-g])(#{1,2}|b{1,2}|x)?(-?\d)$")


def parse_pitch(text: str) -> Pitch:
    m = _PITCH_RE.match(text.strip())
    if not m:
        raise TheoryError(f"bad pitch {text!r} (expected e.g. C4, F#3, Bb5)")
    acc = m.group(2) or ""
    alter = 2 if acc == "x" else acc.count("#") - acc.count("b")
    octave = int(m.group(3))
    if not 0 <= octave <= 8:
        raise TheoryError(f"octave out of range in {text!r}")
    return Pitch.make(LETTERS.index(m.group(1).upper()), alter, octave)


def pitches_of_pc(pc: PC, lo: int, hi: int) -> list[Pitch]:
    """All pitches with spelled class `pc` whose MIDI number lies in [lo, hi]."""
    out = []
    for octave in range(0, 9):
        p = Pitch.make(pc.letter, pc.alter, octave)
        if lo <= p.midi <= hi:
            out.append(p)
    return out


# --------------------------------------------------------------------------- intervals
@dataclass(frozen=True)
class Interval:
    generic: int   # diatonic steps (0 = unison, 7 = octave); always >= 0 here
    semis: int     # exact semitones

    @property
    def simple(self) -> int:
        return self.generic % 7

    @property
    def quality(self) -> str:
        """'P', 'M', 'm', 'A', 'd', 'AA', 'dd' ..."""
        octaves = self.generic // 7
        size = self.semis - 12 * octaves
        base = BASE_SIZE[self.simple]
        diff = size - base
        if self.simple in PERFECT_CLASS:
            if diff == 0:
                return "P"
            return "A" * diff if diff > 0 else "d" * (-diff)
        if diff == 0:
            return "M"
        if diff == -1:
            return "m"
        return "A" * diff if diff > 0 else "d" * (-diff - 1)

    def name(self) -> str:
        return f"{self.quality}{self.generic + 1}"

    def __str__(self) -> str:
        return self.name()

    @property
    def is_perfect_consonance(self) -> bool:
        return self.simple in (0, 4) and self.quality == "P"

    @property
    def is_consonant(self) -> bool:
        """Consonance in two-voice counterpoint (P4 counts as a dissonance)."""
        q = self.quality
        if self.simple in (0, 4):
            return q == "P"
        if self.simple in (2, 5):
            return q in ("M", "m")
        return False


def interval(a: Pitch, b: Pitch) -> Interval:
    """Interval between two pitches, measured from the lower one (always ascending)."""
    lo, hi = (a, b) if (a.step, a.midi) <= (b.step, b.midi) else (b, a)
    return Interval(hi.step - lo.step, hi.midi - lo.midi)


def melodic(a: Pitch, b: Pitch) -> tuple[int, Interval]:
    """Direction (-1, 0, +1 by MIDI) and size of a melodic move a -> b."""
    d = (b.midi > a.midi) - (b.midi < a.midi)
    if d == 0 and b.step != a.step:
        d = 1 if b.step > a.step else -1
    return d, interval(a, b)


# --------------------------------------------------------------------------- keys
MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11]
MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10]   # natural minor; V/vii° use the raised 7th


@dataclass(frozen=True)
class Key:
    tonic: PC
    mode: str  # 'major' | 'minor'

    def degree(self, d: int, raised: bool = False) -> PC:
        """Scale degree d (0-based). In minor, raised=True gives melodic/harmonic 6̂/7̂."""
        steps = MAJOR_STEPS if self.mode == "major" else MINOR_STEPS
        semis = steps[d % 7]
        if raised and self.mode == "minor" and d % 7 in (5, 6):
            semis += 1
        return self.tonic.transpose(d % 7, semis)

    @property
    def leading_tone(self) -> PC:
        return self.degree(6, raised=True)

    def scale(self) -> list[PC]:
        return [self.degree(d) for d in range(7)]

    def signature(self) -> dict[int, int]:
        """letter -> alteration of the key signature (natural minor for minor keys)."""
        return {pc.letter: pc.alter for pc in self.scale()}

    def fifths(self) -> int:
        """Number of sharps (+) or flats (-) in the key signature."""
        sig = self.signature()
        return sum(sig.values())

    def name(self) -> str:
        return f"{self.tonic.name()} {self.mode}"

    def __str__(self) -> str:
        return self.name()


def parse_key(text: str) -> Key:
    parts = text.strip().split()
    if not parts:
        raise TheoryError("empty key")
    tonic = parts[0]
    mode = parts[1].lower() if len(parts) > 1 else ("minor" if tonic[0].islower() else "major")
    mode = {"maj": "major", "min": "minor", "m": "minor"}.get(mode, mode)
    if mode not in ("major", "minor") or len(parts) > 2:
        raise TheoryError(f"bad key {text!r} (expected e.g. 'G major', 'D minor')")
    key = Key(parse_pc(tonic), mode)
    if abs(key.fifths()) > 7 or any(abs(a) > 1 for a in key.signature().values()):
        raise TheoryError(f"key {text!r} needs double sharps/flats in its signature; use an enharmonic key")
    return key


# --------------------------------------------------------------------------- chords
QUALITY_INTERVALS = {  # (third semis, fifth semis)
    "M": (4, 7), "m": (3, 7), "o": (3, 6), "+": (4, 8),
}
FIGURE_INVERSION = {
    "": (0, False), "6": (1, False), "64": (2, False),
    "7": (0, True), "65": (1, True), "43": (2, True), "42": (3, True), "2": (3, True),
}
INVERSION_FIGURE = {(0, False): "", (1, False): "6", (2, False): "64",
                    (0, True): "7", (1, True): "65", (2, True): "43", (3, True): "42"}
NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII"]


@dataclass(frozen=True)
class Chord:
    """A chord as spelled pitch classes in root-position order, with inversion."""
    tones: tuple[PC, ...]          # root, third, fifth, [seventh]
    inversion: int                 # index into tones of the bass
    numeral: str                   # e.g. 'V65/V'
    degree: int                    # scale degree of the root in the *main* key (-1 if chromatic)
    function: str                  # 'T', 'S', 'D' or 'X'
    secondary: bool = False
    leading_tone: PC | None = None  # tone that must rise (dominant-function chords)

    @property
    def root(self) -> PC:
        return self.tones[0]

    @property
    def third(self) -> PC:
        return self.tones[1]

    @property
    def fifth(self) -> PC:
        return self.tones[2]

    @property
    def seventh(self) -> PC | None:
        return self.tones[3] if len(self.tones) > 3 else None

    @property
    def bass(self) -> PC:
        return self.tones[self.inversion]

    @property
    def base(self) -> str:
        """Numeral with figures stripped, e.g. 'V7' -> 'V', 'V65/V' -> 'V/V'."""
        m = _ROMAN_RE.match(self.numeral)
        if m is None:
            return self.numeral          # chromatic chord named by letter (e.g. 'Dbaug')
        num = m.group("num") + (m.group("qual") or "").replace("/o", "ø")
        return num + (("/" + m.group("sec")) if m.group("sec") else "")

    def role(self, pc: PC) -> str | None:
        for name, t in zip(("root", "third", "fifth", "seventh"), self.tones):
            if t == pc:
                return name
        return None

    def __str__(self) -> str:
        return self.numeral


_ROMAN_RE = re.compile(
    r"^(?P<num>[ivIV]+)(?P<qual>o|/o|ø|\+)?(?P<fig>7|65|64|6|43|42|2)?(?:/(?P<sec>[ivIV]+))?$")


def _numeral_degree(num: str) -> int:
    up = num.upper()
    if up not in NUMERALS:
        raise TheoryError(f"bad Roman numeral {num!r}")
    return NUMERALS.index(up)


def _function_of(degree: int, secondary: bool) -> str:
    if secondary:
        return "D"
    return {0: "T", 1: "S", 2: "T", 3: "S", 4: "D", 5: "T", 6: "D"}[degree]


def parse_roman(text: str, key: Key) -> Chord:
    """Parse a Roman numeral such as 'V65', 'viio7', 'ii/o7', 'V7/V' in `key`."""
    m = _ROMAN_RE.match(text.strip())
    if not m:
        raise TheoryError(f"bad Roman numeral {text!r} (expected e.g. I, V7, ii6, viio7, V65/V)")
    num, qual, fig, sec = m.group("num"), m.group("qual") or "", m.group("fig") or "", m.group("sec")
    qual = "/o" if qual == "ø" else qual
    local = key
    if sec:
        sdeg = _numeral_degree(sec)
        if sdeg == 0:
            raise TheoryError(f"{text!r}: tonicizing I is meaningless")
        if sec.islower() and ((key.mode == "major" and sdeg == 6) or (key.mode == "minor" and sdeg in (1, 6))):
            raise TheoryError(f"{text!r}: a diminished triad cannot be tonicized")
        target = key.degree(sdeg, raised=(key.mode == "minor" and sdeg == 6 and sec.islower()))
        local = Key(target, "major" if sec.isupper() else "minor")
    deg = _numeral_degree(num)
    upper = num.isupper()
    if qual == "o" or qual == "/o":
        quality = "o"
    elif qual == "+":
        quality = "+"
    else:
        quality = "M" if upper else "m"
    if qual in ("o", "/o") and upper:
        raise TheoryError(f"{text!r}: diminished chords are written lower-case (viio)")
    if qual == "/o" and fig not in ("7", "65", "43", "42", "2"):
        raise TheoryError(f"{text!r}: half-diminished needs a seventh figure (ii/o7)")
    # root: in minor, lower-case vii is built on the raised leading tone
    raised = local.mode == "minor" and deg == 6 and not upper
    root = local.degree(deg, raised=raised)
    t3, t5 = QUALITY_INTERVALS[quality]
    third = root.transpose(2, t3)
    fifth = root.transpose(4, t5)
    inversion, has7 = FIGURE_INVERSION[fig]
    tones = [root, third, fifth]
    if has7:
        if qual == "o":
            seventh = root.transpose(6, 9)     # diminished seventh
        elif qual == "/o":
            seventh = root.transpose(6, 10)    # minor seventh over diminished triad
        elif upper and deg == 4:
            seventh = root.transpose(6, 10)    # dominant seventh, even in minor
        else:
            seventh = local.degree(deg + 6)
            if local.mode == "minor" and deg == 6 and not upper:
                seventh = root.transpose(6, 9)
        tones.append(seventh)
    function = _function_of(deg, bool(sec))
    if deg == 6 and upper and not sec:
        function = "X"     # subtonic VII (minor): no leading tone, acts as V/III
    lt = None
    if function == "D":
        lt = local.leading_tone
        if lt not in tones:
            lt = None
    main_degree = -1 if sec else deg
    canonical = num + qual + fig + (f"/{sec}" if sec else "")
    return Chord(tuple(tones), inversion, canonical, main_degree, function, bool(sec), lt)


def chord_with_inversion(ch: Chord, inversion: int, key: Key) -> Chord:
    m = _ROMAN_RE.match(ch.numeral)
    has7 = ch.seventh is not None
    fig = INVERSION_FIGURE[(inversion, has7)]
    text = m.group("num") + (m.group("qual") or "") + fig + (f"/{m.group('sec')}" if m.group("sec") else "")
    return parse_roman(text, key)


def vocabulary(key: Key, chromatic: bool = False, rich: bool = False) -> list[Chord]:
    """Root-position chord vocabulary.

    The harmonizer uses the core set; `rich=True` adds the rarer diatonic sevenths
    (I7, IV7, vi7, vii/o7 …) that the analyzer must still be able to name;
    `chromatic=True` adds secondary dominants."""
    if key.mode == "major":
        names = ["I", "ii", "iii", "IV", "V", "vi", "viio", "V7", "ii7"]
        extra = ["I7", "iii7", "IV7", "vi7", "vii/o7"]
        secs = ["V/ii", "V7/ii", "V/iii", "V/IV", "V7/IV", "V/V", "V7/V", "V/vi", "V7/vi", "viio7/V"]
    else:
        names = ["i", "iio", "III", "iv", "V", "VI", "viio", "V7", "ii/o7", "viio7", "VII", "IV", "ii"]
        extra = ["i7", "III7", "iv7", "VI7", "VII7"]
        secs = ["V/III", "V7/III", "V/iv", "V7/iv", "V/V", "V7/V", "V/VI", "viio7/V"]
    if rich:
        names = names + extra
    out = [parse_roman(n, key) for n in names]
    if chromatic:
        out += [parse_roman(n, key) for n in secs]
    return out


def identify(pcs: set[PC], bass: PC, key: Key) -> Chord | None:
    """Find the chord (diatonic first, then secondary/chromatic) whose tones are
    exactly or a superset of `pcs` with `bass` among them. Returns None if no
    tertian chord contains the notes."""
    best = None
    for chromatic_pass in (False, True):
        cands = vocabulary(key, chromatic=True, rich=True) if chromatic_pass else vocabulary(key, rich=True)
        if chromatic_pass:
            cands = [c for c in cands if c.secondary]
        for ch in cands:
            tones = set(ch.tones)
            if not pcs <= tones or bass not in tones:
                continue
            missing = len(tones - pcs)
            # a seventh chord needs its seventh present; a triad matching all pcs is preferred
            if ch.seventh is not None and ch.seventh not in pcs:
                continue
            score = (missing, 0 if ch.seventh is None else 1, ch.tones.index(bass))
            if best is None or score < best[0]:
                inv = ch.tones.index(bass)
                best = (score, chord_with_inversion(ch, inv, key))
        if best is not None:
            return best[1]
    # last resort: any stack of thirds built on one of the pcs (chromatic chord)
    for root in sorted(pcs):
        for q in ("M", "m", "o", "+"):
            t3, t5 = QUALITY_INTERVALS[q]
            tri = {root, root.transpose(2, t3), root.transpose(4, t5)}
            if pcs <= tri and bass in tri:
                tones = (root, root.transpose(2, t3), root.transpose(4, t5))
                name = root.name() + {"M": "", "m": "m", "o": "dim", "+": "aug"}[q]
                return Chord(tones, tones.index(bass), name, -1, "X")
    return None
