import os
import random
import unittest

from helpers import ROOT, example, rules_of
from chorale.harmonize import HarmonizeError, harmonize, melody_issues
from chorale.notation import format_piece, parse
from chorale.rules import check
from chorale.theory import Pitch, parse_key

MELODIES = ["old_hundredth.txt", "ode_to_joy.txt", "evening_hymn.txt", "st_anne_like.txt"]


def errors(piece):
    vs, _ = check(piece)
    return [v for v in vs if v.severity == "error" and v not in melody_issues(vs)]


class TestExamples(unittest.TestCase):
    def test_examples_pass_the_independent_checker(self):
        for name in MELODIES:
            with self.subTest(name=name):
                p = parse(example(name))
                r = harmonize(p)[0]
                vs, _ = check(r.piece)
                self.assertEqual(vs, [], [str(v) for v in vs])          # 0 errors AND 0 warnings
                self.assertEqual(r.piece.voices["S"], p.voices["S"])    # melody untouched
                self.assertEqual(len(r.piece.romans), len(p))

    def test_cadences(self):
        r = harmonize(parse(example("old_hundredth.txt")))[0]
        self.assertEqual(r.piece.romans[-1], "I")
        self.assertIn(r.piece.romans[-2], ("V", "V7"))
        ode = harmonize(parse(example("ode_to_joy.txt")))[0]
        self.assertEqual(ode.piece.romans[-3:][1:], ["I", "I"])         # re-struck final tonic after V
        self.assertIn(ode.piece.romans[-3], ("V", "V7"))

    def test_minor_key_uses_leading_tone(self):
        r = harmonize(parse(example("evening_hymn.txt")))[0]
        names = {p.name()[:-1] for v in "ATB" for p in r.piece.voices[v]}
        self.assertIn("C#", names)                   # raised 7th appears in the inner voices / bass
        self.assertEqual(r.piece.romans[-1], "i")

    def test_deterministic(self):
        p = parse(example("ode_to_joy.txt"))
        self.assertEqual(format_piece(harmonize(p)[0].piece), format_piece(harmonize(p)[0].piece))

    def test_explain_breakdown_sums_to_cost(self):
        r = harmonize(parse(example("ode_to_joy.txt")))[0]
        rows = r.explain()
        self.assertEqual(len(rows), len(r.piece))
        self.assertAlmostEqual(sum(x["step_cost"] for x in rows), r.cost, places=1)
        for row in rows:
            self.assertAlmostEqual(sum(row["parts"].values()), row["step_cost"], places=1)


class TestAlternatives(unittest.TestCase):
    def test_k_distinct_sorted_and_clean(self):
        p = parse("title: t\nkey: G major\nS: G4 A4 B4 C5 B4 A4 G4:h^\n")
        rs = harmonize(p, k=3)
        self.assertEqual(len(rs), 3)
        progs = [tuple(r.piece.romans) for r in rs]
        self.assertEqual(len(set(progs)), 3)
        self.assertEqual([r.cost for r in rs], sorted(r.cost for r in rs))
        for r in rs:
            self.assertEqual(errors(r.piece), [])

    def test_chromatic(self):
        p = parse("key: C major\nS: E4 F#4 G4 C5")
        with self.assertRaises(HarmonizeError) as cm:
            harmonize(p)
        self.assertIn("--chromatic", str(cm.exception))
        r = harmonize(p, chromatic=True)[0]
        self.assertIn("/V", r.piece.romans[1])
        self.assertEqual(errors(r.piece), [])


class TestValidation(unittest.TestCase):
    def test_out_of_range(self):
        with self.assertRaises(HarmonizeError) as cm:
            harmonize(parse("key: C major\nS: C4 B3 C4"))
        self.assertIn("outside the soprano range", str(cm.exception))

    def test_leap_over_octave(self):
        with self.assertRaises(HarmonizeError) as cm:
            harmonize(parse("key: D major\nS: D4 F#5 E4 D4"))
        self.assertIn("more than an octave", str(cm.exception))

    def test_short_notes(self):
        with self.assertRaises(HarmonizeError) as cm:
            harmonize(parse("key: C major\nS: C5 D5:e C5"))
        self.assertIn("shorter than a quarter", str(cm.exception))

    def test_melody_with_tritone_still_harmonizes(self):
        p = parse("key: C major\nS: E4 F4 B4 C5")
        r = harmonize(p)[0]
        vs, _ = check(r.piece)
        own = melody_issues(vs)
        self.assertEqual([v.rule for v in own], ["AUGMENTED_LEAP"])    # reported as the melody's
        self.assertEqual(errors(r.piece), [])

    def test_tiny_melodies(self):
        for text in ("C5", "D5 C5", "C5:h C5"):
            r = harmonize(parse("key: C major\nS: " + text))[0]
            self.assertEqual(r.piece.romans[-1], "I")
            self.assertEqual(errors(r.piece), [])


class TestFuzz(unittest.TestCase):
    """Random melodies in 16 keys: every harmonization must pass the independent checker."""
    KEYS = ["C major", "G major", "D major", "A major", "E major", "F major", "Bb major", "Eb major",
            "Ab major", "A minor", "E minor", "D minor", "G minor", "C minor", "B minor", "F# minor"]

    def melody(self, rng):
        key = parse_key(rng.choice(self.KEYS))
        t = Pitch.make(key.tonic.letter, key.tonic.alter, 4)
        base = t.step if t.midi >= 62 else t.step + 7
        if Pitch(base).midi > 69:
            base -= 7
        steps = [base + rng.choice([0, 2, 4])]
        for _ in range(rng.randint(6, 20)):
            s = steps[-1] + rng.choice([-1, -1, 1, 1, -2, 2, 0, 3, -3])
            while Pitch(s).midi < 61:
                s += 1
            while Pitch(s).midi > 79:
                s -= 1
            steps.append(s)
        steps += [base + 1, base]
        toks = []
        scale = key.scale()
        for i, s in enumerate(steps):
            deg = (s - key.tonic.letter) % 7
            pc = scale[deg]
            if key.mode == "minor" and deg == 6 and i + 1 < len(steps) and steps[i + 1] == s + 1:
                pc = key.leading_tone
            toks.append(pc.name() + str(s // 7) + ("^" if i % 8 == 7 or i == len(steps) - 1 else ""))
        return f"key: {key.name()}\nS: " + " ".join(toks)

    def test_fuzz(self):
        rng = random.Random(2026)
        done = 0
        for k in range(int(os.environ.get("CHORALE_FUZZ", "40"))):
            text = self.melody(rng)
            try:
                r = harmonize(parse(text), chromatic=(k % 3 == 0))[0]
            except HarmonizeError as e:
                self.assertRegex(str(e), "outside the soprano range|more than an octave")
                continue
            done += 1
            self.assertEqual(errors(r.piece), [], text)
        self.assertGreater(done, 25)


if __name__ == "__main__":
    unittest.main()
