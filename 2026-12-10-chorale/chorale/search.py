"""Beam search over (chord, voicing) lattices, shared by the harmonizer and the
figured-bass realizer.

At every step the caller supplies candidate chords and the fixed voices; the
search expands each surviving state into every legal voicing of every candidate,
keeping the `beam` cheapest states.  For each new state only its best
predecessor is kept (Viterbi within the beam), and predecessors are scanned in
cost order with a bound so most of the transition checks are skipped.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable

from .theory import Chord, Pitch
from .voicing import Voicing, transition, voicings

VOICE_INDEX = {"S": 0, "A": 1, "T": 2, "B": 3}


@dataclass
class State:
    chord: Chord
    voicing: Voicing
    cost: float
    prev: "State | None"
    parts: dict = field(default_factory=dict)


class NoSolution(RuntimeError):
    """No assignment satisfies the hard rules at some step."""

    def __init__(self, step: int, msg: str):
        self.step = step
        super().__init__(msg)


# harmonic(i, prev_chord or None, chord) -> extra cost or None (forbidden)
Harmonic = Callable[[int, "Chord | None", Chord], "float | None"]


def beam_search(candidates: list[list[Chord]], fixed: list[dict[str, Pitch]], harmonic: Harmonic,
                beam: int = 120, penalty: Callable[[int, Chord], float] | None = None,
                shape: Callable[[Voicing, Voicing], float] | None = None) -> list[State]:
    """`penalty(i, chord)` adds a per-chord cost (diversity); `shape(prev, cur)` adds a
    non-negative melodic-shape cost (used to give a free soprano a real line)."""
    n = len(candidates)
    layer: list[State] = []
    for i in range(n):
        fx = tuple(sorted(fixed[i].items()))
        free = tuple(k for v, k in VOICE_INDEX.items() if v not in fixed[i])
        nxt: dict[tuple, State] = {}
        options = []
        for ch in candidates[i]:
            vs = voicings(ch, fx)
            if vs:
                options.append((ch, vs, penalty(i, ch) if penalty else 0.0))
        if not options:
            raise NoSolution(i, f"no chord in the vocabulary can be voiced legally at note {i + 1}")
        if i == 0:
            for ch, vs, pen in options:
                h = harmonic(0, None, ch)
                if h is None:
                    continue
                for v in vs:
                    c = h + pen + v.static
                    nxt[(ch.numeral, v.midi)] = State(ch, v, c, None,
                                                      {"harmony": h, **v.static_parts, **({"diversity": pen} if pen else {})})
        else:
            for ch, vs, pen in options:
                hs = [(s, harmonic(i, s.chord, ch)) for s in layer]
                hs = sorted(((s.cost + h, s, h) for s, h in hs if h is not None), key=lambda t: t[0])
                if not hs:
                    continue
                for v in vs:
                    best = None
                    base = pen + v.static
                    for lb, s, h in hs:
                        if best is not None and lb + base - 0.3 >= best.cost:
                            break   # transition cost >= -0.3, so nothing later can win
                        t = transition(s.voicing, s.chord, v, ch, free)
                        if t is None:
                            continue
                        sh = shape(s.voicing, v) if shape else 0.0
                        c = lb + base + t[0] + sh
                        if best is None or c < best.cost:
                            parts = {"harmony": h, **v.static_parts, **t[1]}
                            if sh:
                                parts["melodic shape"] = sh
                            if pen:
                                parts["diversity"] = pen
                            best = State(ch, v, c, s, parts)
                    if best is not None:
                        nxt[(ch.numeral, v.midi)] = best
        if not nxt:
            prev_names = sorted({s.chord.numeral for s in layer}) if layer else []
            raise NoSolution(i, f"voice-leading dead end at note {i + 1}: no legal continuation from "
                                f"{', '.join(prev_names) or 'the start'} into "
                                f"{', '.join(sorted({c.numeral for c, _, _ in options}))}")
        layer = sorted(nxt.values(), key=lambda s: s.cost)[:beam]
    best = layer[0]
    path = []
    s: State | None = best
    while s is not None:
        path.append(s)
        s = s.prev
    return path[::-1]
