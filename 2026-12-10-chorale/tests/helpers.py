import os
import sys
from fractions import Fraction

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from chorale.notation import Piece, parse  # noqa: E402
from chorale.theory import parse_key, parse_pitch  # noqa: E402


def satb(key, chords, romans=None, meter=(4, 4), fermatas=None, durations=None, bars=None):
    """Build an SATB Piece from strings like 'E5 G4 C4 C3' (S A T B)."""
    p = Piece(key=parse_key(key), meter=meter)
    n = len(chords)
    p.durations = durations or [Fraction(1)] * n
    p.fermatas = fermatas or [False] * n
    p.bar_starts = bars or []
    cols = [c.split() for c in chords]
    for vi, v in enumerate("SATB"):
        p.voices[v] = [parse_pitch(c[vi]) for c in cols]
    p.romans = romans
    return p


def example(name):
    with open(os.path.join(ROOT, "examples", name), encoding="utf-8") as f:
        return f.read()


def rules_of(vs):
    return {v.rule for v in vs}
