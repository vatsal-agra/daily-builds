"""Score engraving, MIDI and MusicXML."""
import unittest
import xml.dom.minidom
from xml.etree import ElementTree as ET

from helpers import example, satb
from chorale.export import PPQ, read_midi_notes, to_midi, to_musicxml
from chorale.harmonize import harmonize
from chorale.notation import parse
from chorale.rules import check
from chorale.score import render


class TestScore(unittest.TestCase):
    def test_valid_svg_with_parts(self):
        r = harmonize(parse(example("old_hundredth.txt")))[0]
        svg = render(r.piece)
        root = ET.fromstring(svg)
        self.assertTrue(root.tag.endswith("svg"))
        self.assertIn("Old Hundredth", svg)
        # one notehead per note: 4 voices x 32 chords, minus unisons drawn once
        heads = svg.count("<ellipse")
        self.assertGreaterEqual(heads, 4 * len(r.piece) - 10)
        self.assertLessEqual(heads, 4 * len(r.piece))
        self.assertEqual(svg.count('class="rn"') >= len(r.piece), True)   # analysis under every chord

    def test_key_signature_and_accidentals(self):
        r = harmonize(parse(example("evening_hymn.txt")))[0]
        svg = render(r.piece)
        # D minor: one flat in each staff's key signature, plus sharps for every C# (leading tone)
        sharps = svg.count('stroke-width="2.6"/></g>')
        csharps_by_measure = len({(m, v) for m, v, p in (
            (r.piece.measure_of()[i], v, r.piece.voices[v][i]) for v in "SATB" for i in range(len(r.piece)))
            if p.name().startswith("C#")})
        self.assertGreater(sharps, 0)
        self.assertLessEqual(sharps, csharps_by_measure)    # measure memory: never more than once per measure/voice

    def test_violation_markers_and_legend(self):
        p = parse(example("student_exercise.txt"))
        vs, chords = check(p)
        p.romans = [c.numeral for c in chords]
        svg = render(p, vs)
        ET.fromstring(svg)
        self.assertIn("Voice-leading report", svg)
        self.assertEqual(svg.count('class="badge"'), 2 * len(vs))          # badge on score + in legend
        no_legend = render(p, vs, legend=False)
        self.assertNotIn("Voice-leading report", no_legend)

    def test_ledger_lines_and_single_staff(self):
        p = parse("key: C major\nS: C4 A5 C4")
        svg = render(p)
        ET.fromstring(svg)
        self.assertGreaterEqual(svg.count('stroke-width="0.9"'), 2)        # middle C and A5 ledger lines

    def test_escapes_title(self):
        p = parse("title: Fish & <Chips>\nkey: C major\nS: C5")
        ET.fromstring(render(p))


class TestMidi(unittest.TestCase):
    def test_roundtrip(self):
        r = harmonize(parse(example("ode_to_joy.txt")))[0]
        data = to_midi(r.piece)
        self.assertEqual(data[:4], b"MThd")
        tracks = read_midi_notes(data)
        self.assertEqual(len(tracks), 5)                       # tempo track + 4 voices
        for t, v in zip(tracks[1:], "SATB"):
            self.assertEqual([k for _, _, k in t], [p.midi for p in r.piece.voices[v]])
        # timing: quarter = PPQ ticks, fermata held 1.5x
        s = tracks[1]
        self.assertEqual(s[1][0], PPQ)
        fermata_i = r.piece.fermatas.index(True)
        dur = s[fermata_i][1] - s[fermata_i][0]
        self.assertAlmostEqual(dur, float(r.piece.durations[fermata_i] * 3 / 2) * PPQ, delta=12)

    def test_two_voice_midi(self):
        p = parse(example("cantus_dorian.txt"))
        self.assertEqual(len(read_midi_notes(to_midi(p))), 2)


class TestMusicXML(unittest.TestCase):
    def test_wellformed_and_complete(self):
        r = harmonize(parse(example("evening_hymn.txt")))[0]
        x = to_musicxml(r.piece)
        xml.dom.minidom.parseString(x)
        root = ET.fromstring(x.split("\n", 2)[2])
        parts = root.findall("part")
        self.assertEqual(len(parts), 4)
        for part in parts:
            self.assertEqual(len(part.findall(".//note")), len(r.piece))
            self.assertEqual(part.find(".//key/fifths").text, "-1")
            self.assertEqual(len(part.findall(".//fermata")), sum(r.piece.fermatas))
        self.assertEqual(len(parts[-1].findall(".//harmony")), len(r.piece))
        # measures never overflow the meter (3/4 = 6 divisions, pickup/last may be shorter)
        for m in parts[0].findall("measure"):
            self.assertLessEqual(sum(int(n.find("duration").text) for n in m.findall("note")), 6)
        tenor_clef = parts[2].find(".//clef")
        self.assertEqual(tenor_clef.find("clef-octave-change").text, "-1")


if __name__ == "__main__":
    unittest.main()
