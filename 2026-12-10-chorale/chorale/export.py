"""Exports: Standard MIDI File (type 1, one track per voice) and MusicXML 3.1."""
from __future__ import annotations

import struct
from fractions import Fraction
from xml.sax.saxutils import escape

from .notation import Piece

PPQ = 480
PROGRAMS = {"S": 52, "A": 52, "T": 52, "B": 52, "CF": 19, "CP": 19}   # GM choir aahs / church organ
NAMES = {"S": "Soprano", "A": "Alto", "T": "Tenor", "B": "Bass", "CF": "Cantus firmus", "CP": "Counterpoint"}


def _vlq(n: int) -> bytes:
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.append(0x80 | (n & 0x7F))
        n >>= 7
    return bytes(reversed(out))


def _track(events: list[tuple[int, bytes]]) -> bytes:
    events.sort(key=lambda e: (e[0], e[1][0] & 0xF0 == 0x90))   # note-offs before note-ons at a tick
    data, last = bytearray(), 0
    for t, msg in events:
        data += _vlq(t - last) + msg
        last = t
    data += b"\x00\xff\x2f\x00"
    return b"MTrk" + struct.pack(">I", len(data)) + bytes(data)


def to_midi(piece: Piece, program: int | None = None) -> bytes:
    """Encode `piece` as a type-1 SMF: a tempo/meter track plus one track per voice.
    Fermatas are honoured by lengthening the held chord by half its value."""
    lengths = [d * (Fraction(3, 2) if f else 1) for d, f in zip(piece.durations, piece.fermatas)]
    starts, t = [], Fraction(0)
    for L in lengths:
        starts.append(t)
        t += L
    tempo_us = int(60_000_000 / piece.tempo)
    num, den = piece.meter
    meta = [(0, b"\xff\x51\x03" + tempo_us.to_bytes(3, "big")),
            (0, b"\xff\x58\x04" + bytes([num, den.bit_length() - 1, 24, 8])),
            (0, b"\xff\x59\x02" + struct.pack(">bB", max(-7, min(7, piece.key.fifths())),
                                            0 if piece.key.mode == "major" else 1)),
            (0, b"\xff\x03" + _vlq(len(piece.title.encode())) + piece.title.encode())]
    tracks = [_track(meta)]
    for ch, (v, ps) in enumerate(piece.voices.items()):
        name = NAMES.get(v, v).encode()
        prog = PROGRAMS.get(v, 52) if program is None else program
        ev = [(0, b"\xff\x03" + _vlq(len(name)) + name), (0, bytes([0xC0 | ch, prog]))]
        for p, s, L in zip(ps, starts, lengths):
            on = int(s * PPQ)
            off = int((s + L) * PPQ) - 10
            ev.append((on, bytes([0x90 | ch, p.midi, 84 if v in ("S", "CP") else 70])))
            ev.append((off, bytes([0x80 | ch, p.midi, 0])))
        tracks.append(_track(ev))
    header = b"MThd" + struct.pack(">IHHH", 6, 1, len(tracks), PPQ)
    return header + b"".join(tracks)


def read_midi_notes(data: bytes) -> list[list[tuple[int, int, int]]]:
    """Minimal SMF reader (used by the tests): per track, list of (start_tick, end_tick, key)."""
    if data[:4] != b"MThd":
        raise ValueError("not a MIDI file")
    ntrk = struct.unpack(">H", data[10:12])[0]
    pos, out = 14, []
    for _ in range(ntrk):
        assert data[pos:pos + 4] == b"MTrk"
        ln = struct.unpack(">I", data[pos + 4:pos + 8])[0]
        p, end, t, run, on, notes = pos + 8, pos + 8 + ln, 0, 0, {}, []
        while p < end:
            d = 0
            while True:
                b = data[p]; p += 1
                d = (d << 7) | (b & 0x7F)
                if not b & 0x80:
                    break
            t += d
            st = data[p]
            if st == 0xFF:
                ml = data[p + 2]; p += 3 + ml
                continue
            if st & 0x80:
                run = st; p += 1
            hi = run & 0xF0
            if hi in (0x80, 0x90):
                k, vel = data[p], data[p + 1]; p += 2
                if hi == 0x90 and vel:
                    on[k] = t
                elif k in on:
                    notes.append((on.pop(k), t, k))
            elif hi in (0xC0, 0xD0):
                p += 1
            else:
                p += 2
        out.append(notes)
        pos = end
    return out


_XML_TYPES = {Fraction(4): ("whole", 0), Fraction(3): ("half", 1), Fraction(2): ("half", 0),
              Fraction(3, 2): ("quarter", 1), Fraction(1): ("quarter", 0), Fraction(1, 2): ("eighth", 0)}
_CLEFS = {"S": ("G", 2, 0), "A": ("G", 2, 0), "T": ("G", 2, -1), "B": ("F", 4, 0),
          "CF": None, "CP": None}


def to_musicxml(piece: Piece) -> str:
    """MusicXML 3.1 partwise score, one part per voice, divisions = 2 per quarter."""
    div = 2
    measures = piece.measure_of()
    parts = list(piece.voices)
    o = ['<?xml version="1.0" encoding="UTF-8"?>',
         '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" '
         '"http://www.musicxml.org/dtds/partwise.dtd">',
         '<score-partwise version="3.1">',
         f"  <work><work-title>{escape(piece.title)}</work-title></work>",
         "  <identification><encoding><software>Chorale</software></encoding></identification>",
         "  <part-list>"]
    for k, v in enumerate(parts):
        o.append(f'    <score-part id="P{k + 1}"><part-name>{escape(NAMES.get(v, v))}</part-name></score-part>')
    o.append("  </part-list>")
    for k, v in enumerate(parts):
        o.append(f'  <part id="P{k + 1}">')
        ps = piece.voices[v]
        cur = None
        for i, p in enumerate(ps):
            if measures[i] != cur:
                if cur is not None:
                    o.append("    </measure>")
                cur = measures[i]
                o.append(f'    <measure number="{cur + 1}">')
                if i == 0:
                    clef = _CLEFS.get(v)
                    if clef is None:
                        avg = sum(x.step for x in ps) / len(ps)
                        clef = ("G", 2, 0) if avg >= 27 else ("F", 4, 0)
                    oc = f"<clef-octave-change>{clef[2]}</clef-octave-change>" if clef[2] else ""
                    o.append(f"      <attributes><divisions>{div}</divisions>"
                             f"<key><fifths>{piece.key.fifths()}</fifths><mode>{piece.key.mode}</mode></key>"
                             f"<time><beats>{piece.meter[0]}</beats><beat-type>{piece.meter[1]}</beat-type></time>"
                             f"<clef><sign>{clef[0]}</sign><line>{clef[1]}</line>{oc}</clef></attributes>")
            d = piece.durations[i]
            typ, dots = _XML_TYPES[d]
            alter = f"<alter>{p.alter}</alter>" if p.alter else ""
            o.append(f"      <note><pitch><step>{'CDEFGAB'[p.letter]}</step>{alter}<octave>{p.octave}</octave></pitch>"
                     f"<duration>{int(d * div)}</duration><voice>1</voice><type>{typ}</type>" + "<dot/>" * dots +
                     (f"<notations><fermata type=\"{'upright' if v != 'B' else 'inverted'}\"/></notations>"
                      if piece.fermatas[i] else "") + "</note>")
            if v == parts[-1] and piece.romans and piece.romans[i]:
                o.insert(len(o) - 1, f'      <harmony print-frame="no"><function>{escape(piece.romans[i])}</function>'
                                     f'<kind text="">none</kind></harmony>')
        o.append("    </measure>")
        o.append("  </part>")
    o.append("</score-partwise>")
    return "\n".join(o) + "\n"
