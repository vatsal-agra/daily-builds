import unittest

from helpers import ROOT  # noqa: F401
from chorale.theory import (TheoryError, identify, interval, melodic, parse_key, parse_pc, parse_pitch,
                            parse_roman, vocabulary)

P = parse_pitch


class TestPitchAndInterval(unittest.TestCase):
    def test_midi_and_names(self):
        self.assertEqual(P("C4").midi, 60)
        self.assertEqual(P("A4").midi, 69)
        self.assertEqual(P("Cb4").midi, 59)
        self.assertEqual(P("B#3").midi, 60)
        self.assertEqual(P("F##4").name(), "F##4")
        self.assertNotEqual(P("C#4"), P("Db4"))          # spelled, not enharmonic
        for bad in ("H4", "C", "C9", "Cb#4", "4C"):
            with self.assertRaises(TheoryError):
                P(bad)

    def test_interval_qualities(self):
        cases = {("C4", "G4"): "P5", ("C4", "G5"): "P12", ("F4", "B4"): "A4", ("B3", "F4"): "d5",
                 ("Ab4", "B4"): "A2", ("E4", "C5"): "m6", ("C4", "C4"): "P1", ("G4", "G#4"): "A1",
                 ("C#4", "Bb4"): "d7", ("D4", "C5"): "m7", ("C4", "E4"): "M3", ("E4", "G4"): "m3"}
        for (a, b), name in cases.items():
            self.assertEqual(interval(P(a), P(b)).name(), name, (a, b))
            self.assertEqual(interval(P(b), P(a)).name(), name, "interval is symmetric")

    def test_melodic_direction_enharmonic(self):
        d, iv = melodic(P("E#4"), P("F4"))
        self.assertEqual(d, 1)            # same MIDI, letter goes up
        self.assertEqual(iv.name(), "d2")

    def test_consonance(self):
        self.assertTrue(interval(P("C4"), P("A4")).is_consonant)
        self.assertFalse(interval(P("C4"), P("F4")).is_consonant)     # P4 is a dissonance in 2 voices
        self.assertTrue(interval(P("C4"), P("G5")).is_perfect_consonance)


class TestKeys(unittest.TestCase):
    def test_signatures(self):
        self.assertEqual(parse_key("C major").fifths(), 0)
        self.assertEqual(parse_key("C# major").fifths(), 7)
        self.assertEqual(parse_key("Cb major").fifths(), -7)
        self.assertEqual(parse_key("F# minor").fifths(), 3)
        self.assertEqual(parse_key("bb").name(), "Bb minor")
        self.assertEqual(parse_key("c minor").leading_tone, parse_pc("B"))
        with self.assertRaises(TheoryError):
            parse_key("G# major")           # needs F##
        with self.assertRaises(TheoryError):
            parse_key("C dorian")

    def test_minor_raised_degrees(self):
        k = parse_key("A minor")
        self.assertEqual(k.degree(6).name(), "G")
        self.assertEqual(k.degree(6, raised=True).name(), "G#")
        self.assertEqual(k.degree(5, raised=True).name(), "F#")


class TestRoman(unittest.TestCase):
    def tones(self, rn, key):
        return [t.name() for t in parse_roman(rn, parse_key(key)).tones]

    def test_diatonic_and_sevenths(self):
        self.assertEqual(self.tones("V7", "C minor"), ["G", "B", "D", "F"])
        self.assertEqual(self.tones("viio7", "C minor"), ["B", "D", "F", "Ab"])
        self.assertEqual(self.tones("ii/o7", "C minor"), ["D", "F", "Ab", "C"])
        self.assertEqual(self.tones("III", "C minor"), ["Eb", "G", "Bb"])
        self.assertEqual(self.tones("ii7", "D major"), ["E", "G", "B", "D"])
        self.assertEqual(self.tones("IV", "F major"), ["Bb", "D", "F"])

    def test_inversions(self):
        k = parse_key("G major")
        self.assertEqual(parse_roman("V65", k).bass.name(), "F#")
        self.assertEqual(parse_roman("V43", k).bass.name(), "A")
        self.assertEqual(parse_roman("V42", k).bass.name(), "C")
        self.assertEqual(parse_roman("I64", k).bass.name(), "D")

    def test_secondary(self):
        self.assertEqual(self.tones("V7/V", "C major"), ["D", "F#", "A", "C"])
        self.assertEqual(self.tones("V/vi", "C major"), ["E", "G#", "B"])
        self.assertEqual(self.tones("viio7/V", "C major"), ["F#", "A", "C", "Eb"])
        ch = parse_roman("V65/V", parse_key("C major"))
        self.assertEqual(ch.leading_tone.name(), "F#")
        self.assertTrue(ch.secondary)

    def test_errors(self):
        k = parse_key("C major")
        for bad in ("VIII", "V9", "V/I", "V/vii", "VIIo", "ii/o", "x"):
            with self.assertRaises(TheoryError, msg=bad):
                parse_roman(bad, k)
        with self.assertRaises(TheoryError):
            parse_roman("V/ii", parse_key("A minor"))     # ii° cannot be tonicized

    def test_function_and_subtonic(self):
        k = parse_key("D minor")
        self.assertEqual(parse_roman("V", k).function, "D")
        self.assertEqual(parse_roman("VII", k).function, "X")    # subtonic is not a dominant
        self.assertIsNone(parse_roman("VII", k).leading_tone)

    def test_identify(self):
        k = parse_key("C major")
        pcs = lambda s: {parse_pc(x) for x in s.split()}  # noqa: E731
        self.assertEqual(identify(pcs("G B F"), parse_pc("B"), k).numeral, "V65")
        self.assertEqual(identify(pcs("D F# C"), parse_pc("C"), k).numeral, "V42/V")
        self.assertEqual(identify(pcs("C E"), parse_pc("C"), k).numeral, "I")    # tie-break: root position
        self.assertEqual(identify(pcs("Db F Ab"), parse_pc("Db"), k).numeral, "Db")
        self.assertEqual(identify(pcs("Db F Ab"), parse_pc("Db"), k).base, "Db")  # no crash on base
        self.assertIsNone(identify(pcs("C D E"), parse_pc("C"), k))

    def test_vocabulary(self):
        names = [c.numeral for c in vocabulary(parse_key("C major"))]
        self.assertIn("V7", names)
        self.assertNotIn("I7", names)
        self.assertIn("I7", [c.numeral for c in vocabulary(parse_key("C major"), rich=True)])
        self.assertIn("V7/V", [c.numeral for c in vocabulary(parse_key("C major"), chromatic=True)])


if __name__ == "__main__":
    unittest.main()
