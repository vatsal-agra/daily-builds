import unittest

from helpers import example, rules_of
from chorale.counterpoint import CounterpointError, check_species, generate, solve_piece
from chorale.figured import FiguredError, figure_pcs, parse_figure, realize
from chorale.notation import parse
from chorale.rules import check
from chorale.theory import parse_key, parse_pitch

P = parse_pitch


class TestFigures(unittest.TestCase):
    def test_parse_figure(self):
        self.assertEqual(parse_figure(""), ((3, 5), {}))
        self.assertEqual(parse_figure("6"), ((3, 6), {}))
        self.assertEqual(parse_figure("64"), ((4, 6), {}))
        self.assertEqual(parse_figure("65"), ((3, 5, 6), {}))
        self.assertEqual(parse_figure("43"), ((3, 4, 6), {}))
        self.assertEqual(parse_figure("2"), ((2, 4, 6), {}))
        self.assertEqual(parse_figure("#"), ((3, 5), {3: "#"}))
        self.assertEqual(parse_figure("6#"), ((3, 6), {6: "#"}))
        self.assertEqual(parse_figure("7,#"), ((3, 5, 7), {3: "#"}))
        for bad in ("4", "98", "x", "#6#", "13"):
            with self.assertRaises(FiguredError, msg=bad):
                parse_figure(bad)

    def test_pcs_respect_key_and_accidentals(self):
        k = parse_key("G minor")
        names = lambda s: sorted(p.name() for p in s)  # noqa: E731
        self.assertEqual(names(figure_pcs(P("D3"), "", k)), ["A", "D", "F"])      # minor v without #
        self.assertEqual(names(figure_pcs(P("D3"), "#", k)), ["A", "D", "F#"])    # V with raised 3rd
        self.assertEqual(names(figure_pcs(P("C3"), "6", k)), ["A", "C", "Eb"])
        self.assertEqual(names(figure_pcs(P("F#2"), "65", k)), ["A", "C", "D", "F#"])
        self.assertEqual(names(figure_pcs(P("C3"), "n", parse_key("Bb major"))), ["C", "E", "G"])   # natural cancels Eb

    def test_realize_example(self):
        p = parse(example("figured_bass.txt"), kind="figured")
        out = realize(p)
        self.assertEqual(out.voices["B"], p.voices["B"])                    # bass untouched
        vs, chords = check(out)
        self.assertEqual([v for v in vs if v.severity == "error"], [], [str(v) for v in vs])
        for i, (b, fig) in enumerate(zip(p.voices["B"], p.figures)):        # every chord = its figure
            pcs = {out.voices[v][i].pc for v in "SATB"}
            want = figure_pcs(b, fig, p.key)
            self.assertTrue(pcs <= want, i)
        # the free soprano is a real line, not a drone
        sop = [x.midi for x in out.voices["S"]]
        self.assertGreater(sum(1 for a, b in zip(sop, sop[1:]) if a != b), len(sop) * 0.6)

    def test_realize_errors(self):
        with self.assertRaises(FiguredError):
            realize(parse("key: C major\nB: C3 G3(4) C3", kind="figured"))      # suspension
        with self.assertRaises(FiguredError):
            realize(parse("key: C major\nB: C3 C2 C3", kind="figured"))         # out of range
        with self.assertRaises(FiguredError):
            realize(parse("key: C major\nS: C4", kind="melody"))                 # no bass


class TestCounterpoint(unittest.TestCase):
    def setUp(self):
        self.piece = parse(example("cantus_dorian.txt"))
        self.cf = self.piece.voices["CF"]

    def test_generate_above_and_below(self):
        for above in (True, False):
            cp = generate(self.cf, self.piece.key, above)
            self.assertEqual(len(cp), len(self.cf))
            self.assertEqual(check_species(self.cf, cp, self.piece.key, above), [])
            self.assertEqual(cp[-2].name()[:2], "C#")              # leading tone at the cadence
            if above:
                self.assertTrue(all(a.midi >= b.midi for a, b in zip(cp, self.cf)))
            else:
                self.assertTrue(all(a.midi <= b.midi for a, b in zip(cp, self.cf)))

    def test_checker_catches_mistakes(self):
        k = parse_key("D minor")
        cf = [P(x) for x in "D4 F4 E4 D4".split()]
        cases = {
            "REPEATED": "A4 A4 C#5 D5",
            "BAD_APPROACH": "A4 A4 C5 D5",
            "DISSONANCE": "A4 Bb4 C#5 D5",
            "BAD_START": "F4 A4 C#5 D5",
            "PARALLEL_PERFECT": "A4 C5 B4 D5",
            "CROSSING": "A4 D4 C#5 D5",
        }
        for rule, line in cases.items():
            with self.subTest(rule=rule):
                vs = check_species(cf, [P(x) for x in line.split()], k, True)
                self.assertIn(rule, {v.rule for v in vs}, [str(v) for v in vs])

    def test_errors(self):
        k = parse_key("D minor")
        with self.assertRaises(CounterpointError):
            generate([P("D4"), P("E4")], k)
        with self.assertRaises(CounterpointError):
            generate([P("D4"), P("F4"), P("E4")], k)            # does not end on the tonic
        with self.assertRaises(CounterpointError):
            generate([P("D4"), P("D4"), P("E4"), P("D4")], k)    # repeated note
        with self.assertRaises(CounterpointError):
            check_species([P("D4")], [P("D5"), P("D5")], k)

    def test_solve_piece_layout(self):
        out = solve_piece(self.piece, above=False)
        self.assertEqual(list(out.voices), ["CF", "CP"])


if __name__ == "__main__":
    unittest.main()
