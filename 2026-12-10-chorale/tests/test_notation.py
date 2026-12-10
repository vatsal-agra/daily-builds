import unittest
from fractions import Fraction

from helpers import example
from chorale.notation import NotationError, format_piece, parse


class TestParse(unittest.TestCase):
    def test_melody_with_pickup(self):
        p = parse("key: G major\nmeter: 4/4\nS: D4 | G4 G4 F#4 E4 | D4:h G4^\n")
        self.assertEqual([x.name() for x in p.voices["S"]][:4], ["D4", "G4", "G4", "F#4"])
        self.assertEqual(p.pickup, 1)
        self.assertEqual([p.strength(i) for i in range(len(p))], [0, 2, 0, 1, 0, 2, 1])
        self.assertEqual(p.phrase_ends(), [6])
        self.assertEqual(p.measure_of(), [0, 1, 1, 1, 1, 2, 2])

    def test_comments_do_not_eat_sharps(self):
        p = parse("key: D major # the key\nS: F#4 C#5  # comment\n# whole-line comment\n")
        self.assertEqual([x.name() for x in p.voices["S"]], ["F#4", "C#5"])

    def test_bare_lines_and_multiline_voices(self):
        p = parse("key: C major\nC4 D4 E4 F4\nG4 A4 B4 C5^\n")
        self.assertEqual(len(p), 8)

    def test_satb_and_roundtrip(self):
        p = parse(example("student_exercise.txt"))
        self.assertEqual(list(p.voices), ["S", "A", "T", "B"])
        q = parse(format_piece(p))
        self.assertEqual(q.voices, p.voices)
        self.assertEqual(q.durations, p.durations)
        self.assertEqual(q.fermatas, p.fermatas)
        self.assertEqual(q.bar_starts, p.bar_starts)

    def test_romans_line(self):
        p = parse("key: C major\nS: E5 D5\nA: G4 G4\nT: C4 B3\nB: C3 G2\nR: I -\n")
        self.assertEqual(p.romans, ["I", None])

    def test_figured_and_cf(self):
        p = parse("key: C major\nB: C3 A2(6) G2(7) C3", kind="figured")
        self.assertEqual(p.figures, ["", "6", "7", ""])
        c = parse("key: D minor\nCF: D4:w F4:w D4:w\nCP: A4:w A4:w D5:w")
        self.assertEqual(set(c.voices), {"CF", "CP"})

    def test_errors(self):
        bad = {
            "S: C4": "missing 'key:'",
            "key: C major\nS: C4 Q4": "cannot read note 'Q4'",
            "key: C major\nS: C4 r": "rests are not supported",
            "key: C major\nS: C4:z": "unknown duration",
            "key: C major\nmeter: 5/3\nS: C4": "bad meter",
            "key: C major\nS: C4 | D4 E4 F4 G4 A4 | C5": "bar 2 has 5 quarters",
            "key: C major\nS: C4 D4\nA: C4\nT: C3 C3\nB: C3 C3": "A: has 1 notes",
            "key: C major\nS: C4 D4\nA: C4 B3:h\nT: C3 C3\nB: C3 C3": "voices must move together",
            "key: C major\nS: C4\nA: C4": "missing the T: line",
            "key: C major\nfoo: 1\nS: C4": "unknown field 'foo'",
            "key: C major\nS: C4(6)": "figures like",
            "key: C major\ntempo: fast\nS: C4": "tempo must be",
            "key: C major\nmeter: 3/4\nS: C4 D4 E4:h D4": "lasts past the bar line",
            "key: C major\nS: E5 D5\nA: G4 G4\nT: C4 B3\nB: C3 G2\nR: I": "R: has 1 numerals",
        }
        for text, msg in bad.items():
            with self.assertRaises(NotationError, msg=text) as cm:
                parse(text)
            self.assertIn(msg, str(cm.exception), text)

    def test_error_has_line_number(self):
        with self.assertRaises(NotationError) as cm:
            parse("title: x\nkey: C major\n\nS: C4 D4 X4")
        self.assertEqual(cm.exception.line, 4)

    def test_durations(self):
        p = parse("key: C major\nmeter: 3/4\nS: C4:dh | D4:h E4 | F4:dq G4:e A4")
        self.assertEqual(p.durations, [3, 2, 1, Fraction(3, 2), Fraction(1, 2), 1])


if __name__ == "__main__":
    unittest.main()
