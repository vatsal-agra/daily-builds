"""Every checker rule is triggered by a hand-built example (and clean music triggers none)."""
import unittest

from helpers import example, rules_of, satb
from chorale.notation import parse
from chorale.rules import RULES, check, summary


def found(key, chords, **kw):
    vs, _ = check(satb(key, chords, **kw))
    return vs


class TestEachRule(unittest.TestCase):
    CASES = {
        "RANGE": ("C major", ["E5 G4 C4 C2"], {}),
        "CROSSING": ("C major", ["E5 G4 A4 C3"], {}),
        "SPACING": ("C major", ["E5 C4 G3 C3"], {}),
        "UNIDENTIFIED": ("C major", ["E5 F4 D4 C3"], {}),
        "WRONG_NOTE": ("C major", ["E5 G4 C4 C3"], {"romans": ["V"]}),
        "WRONG_INVERSION": ("C major", ["E5 G4 C4 C3"], {"romans": ["I6"]}),
        "BAD_NUMERAL": ("C major", ["E5 G4 C4 C3"], {"romans": ["Q7"]}),
        "MISSING_ROOT": ("C major", ["E5 G4 E4 E3"], {"romans": ["I6"]}),
        "MISSING_THIRD": ("C major", ["C5 G4 C4 C3"], {}),
        "MISSING_SEVENTH": ("C major", ["D5 B4 G4 G2"], {"romans": ["V7"]}),
        "MISSING_FIFTH": ("C major", ["C5 E4 C4 E3"], {}),
        "DOUBLED_LT": ("C major", ["B4 D4 B3 G2"], {}),
        "DOUBLED_SEVENTH": ("C major", ["F5 B4 F4 G2"], {"romans": ["V7"]}),
        "DOUBLED_THIRD": ("C major", ["E5 G4 E4 C3"], {}),
        "SIX_FOUR": ("C major", ["E5 G4 C4 C3", "E5 C5 C4 G2", "F5 A4 C4 F3"], {}),
        "PARALLEL_FIFTHS": ("C major", ["E5 C5 G4 C3", "F5 D5 A4 D3"], {}),
        "PARALLEL_OCTAVES": ("C major", ["C5 E4 G3 C3", "G4 D4 B3 G3"], {}),
        "HIDDEN_PERFECT": ("C major", ["E5 G4 C4 C3", "G4 D4 B3 G2"], {}),
        "UNEQUAL_FIFTHS": ("C major", ["D5 F4 G3 B2", "E5 G4 C4 C3"], {}),
        "OVERLAP": ("C major", ["C5 E4 C4 C3", "D5 B4 F4 G2"], {}),
        "LEAP_TOO_LARGE": ("C major", ["E5 C5 G4 C4", "D5 B4 G4 G2"], {}),
        "SEVENTH_LEAP": ("C major", ["E5 G4 C4 C3", "D5 G4 D4 B3"], {}),
        "AUGMENTED_LEAP": ("A minor", ["D5 F4 A3 D3", "E5 G#4 B3 E3"], {}),
        "INNER_LEAP": ("C major", ["C5 G4 E3 C3", "C5 E4 C4 A2"], {}),
        "UNRESOLVED_LT": ("C major", ["B4 D4 G3 G2", "G4 E4 C4 C3"], {}),
        "FRUSTRATED_LT": ("C major", ["D5 B4 G3 G2", "E5 G4 C4 C3"], {}),
        "UNRESOLVED_SEVENTH": ("C major", ["D5 F4 B3 G2", "E5 G4 C4 C3"], {}),
        "CROSS_RELATION": ("C major", ["E5 G4 C4 C3", "E5 B4 G#3 E3"], {}),
        "RETROGRESSION": ("C major", ["D5 B4 G4 G3", "C5 A4 F4 F3"], {}),
        "SYNCOPATED_HARMONY": ("C major", ["E5 G4 C4 C3", "C5 G4 E4 C3"], {"bars": [0, 1]}),
        "WEAK_ENDING": ("C major", ["D5 B4 G4 G2", "C5 E4 G3 E3"], {}),
    }

    def test_every_rule_has_a_case(self):
        self.assertEqual(set(self.CASES), set(RULES))

    def test_each_rule_fires(self):
        for rule, (key, chords, kw) in self.CASES.items():
            with self.subTest(rule=rule):
                vs = found(key, chords, **kw)
                self.assertIn(rule, rules_of(vs), [str(v) for v in vs])

    def test_contrary_octaves_message(self):
        vs = found("C major", ["C5 E4 G3 C3", "G4 D4 B3 G3"])
        msg = [v.message for v in vs if v.rule == "PARALLEL_OCTAVES"][0]
        self.assertIn("contrary", msg)

    def test_seventh_by_diminished_third_is_unresolved(self):
        # V43/III -> V43/V in C minor: the seventh Ab3 "moves" to F#3, a diminished third (fuzzer find)
        vs = found("C minor", ["Bb4 D4 Ab3 F3", "C5 D4 F#3 A2"], romans=["V43/III", "V43/V"])
        self.assertIn("UNRESOLVED_SEVENTH", rules_of(vs))


class TestExemptions(unittest.TestCase):
    def test_chromatic_inflection_is_fine(self):
        vs = found("C major", ["E5 G4 C4 C3", "E5 G#4 B3 E3"])        # alto G4 -> G#4 (A1)
        self.assertNotIn("AUGMENTED_LEAP", rules_of(vs))
        self.assertNotIn("CROSS_RELATION", rules_of(vs))

    def test_retrogression_across_fermata(self):
        vs = found("C major", ["D5 B4 G4 G3", "C5 A4 F4 F3"], fermatas=[True, False])
        self.assertNotIn("RETROGRESSION", rules_of(vs))

    def test_syncopation_across_fermata(self):
        vs = found("C major", ["E5 G4 C4 C3", "C5 G4 E4 C3"], bars=[0, 1], fermatas=[True, False])
        self.assertNotIn("SYNCOPATED_HARMONY", rules_of(vs))

    def test_cadential_six_four_is_fine(self):
        vs = found("C major", ["E5 C5 G4 C3", "E5 C5 G4 G2", "D5 B4 G4 G2", "C5 C5 G4 C3"])
        self.assertNotIn("SIX_FOUR", rules_of(vs))

    def test_inner_frustrated_lt_resolving_by_common_tone(self):
        vs = found("C major", ["D5 B4 G3 G2", "D5 B4 G3 E3"])          # V -> iii keeps B
        self.assertNotIn("FRUSTRATED_LT", rules_of(vs))

    def test_restruck_final_tonic(self):
        vs = found("C major", ["D5 B4 G4 G2", "C5 C5 G4 C3", "C5 E4 G3 C3"])
        self.assertNotIn("WEAK_ENDING", rules_of(vs))


class TestStudentExercise(unittest.TestCase):
    def test_planted_mistakes(self):
        vs, chords = check(parse(example("student_exercise.txt")))
        self.assertEqual([c.numeral for c in chords], ["I", "ii", "V7", "I", "V", "I"])
        s = summary(vs)
        self.assertEqual((s["errors"], s["warnings"]), (9, 2))
        for r in ("PARALLEL_FIFTHS", "PARALLEL_OCTAVES", "HIDDEN_PERFECT", "MISSING_THIRD",
                  "UNRESOLVED_SEVENTH", "DOUBLED_LT", "FRUSTRATED_LT"):
            self.assertIn(r, rules_of(vs))

    def test_clean_cadence(self):
        vs = found("C major", ["E5 G4 C4 C3", "F5 A4 C4 F3", "D5 G4 B3 G3", "C5 E4 C4 C3"])
        self.assertEqual([v for v in vs if v.severity == "error"], [])

    def test_check_requires_satb(self):
        with self.assertRaises(ValueError):
            check(parse("key: C major\nS: C4 D4"))


if __name__ == "__main__":
    unittest.main()
