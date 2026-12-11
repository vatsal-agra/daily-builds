import itertools
import random
import unittest
from fractions import Fraction

from agora.profile import ProfileError, parse, parse_blt, parse_csv, parse_text
from tests.helpers import rand_profile


class Parsing(unittest.TestCase):
    def test_text_ranked_ties_truncation_weights(self):
        p = parse_text("title: T\ncandidates: A, B, C, D\n3: A > B = C\nD\n1/2: B > A\n")
        self.assertEqual(p.title, "T")
        self.assertEqual(p.total_weight(), Fraction(9, 2))
        self.assertEqual(p.ballots[0].ranking, (frozenset({0}), frozenset({1, 2})))
        d = p.pairwise()
        self.assertEqual(d[1][2], Fraction(1, 2))  # tied on ballot 1; only "B > A" (C unlisted) counts
        self.assertEqual(d[0][3], Fraction(7, 2))  # D unlisted on ballots 1 and 3 -> below A
        self.assertEqual(d[3][0], 1)               # ballot "D": D above unlisted A

    def test_names_inferred_and_spaces(self):
        p = parse_text("New York > Los Angeles\n2: Los Angeles\n")
        self.assertEqual(p.candidates, ["New York", "Los Angeles"])

    def test_scores_and_approval(self):
        p = parse_text("candidates: A, B, C\nmax-score: 5\n2: A=5, B=1\n")
        self.assertEqual(p.kind, "score")
        self.assertEqual(p.ballots[0].scores, (5, 1, 0))
        q = parse_text("3: {A, C}\n1: {B}\n")
        self.assertEqual(q.max_score, 1)
        self.assertEqual(q.candidates, ["A", "C", "B"])
        self.assertEqual(q.ballots[0].scores, (1, 1, 0))

    def test_errors_have_line_numbers(self):
        bad = {
            "candidates: A, B\nA > C\n": "line 2",
            "A > A\n": "ranked twice",
            "A > B\n2: A=3, B=1\n": "cannot mix",
            "3:\n": "no preferences",
            "x7: A\n": "invalid weight",
            "A > > B\n": "empty name",
            "candidates: A\n2: {A\n": "must end",
            "seats: 0\nA\n": "seats",
            "A, B\n": "unexpected ','",
            "candidates: A, B\ntiebreak: A\nA\n": "tiebreak",
            "": "no candidates",
            "12 > A\n": "pure numbers",
        }
        for text, msg in bad.items():
            with self.assertRaises(ProfileError, msg=text) as cm:
                parse_text(text)
            self.assertIn(msg, str(cm.exception), text)

    def test_blt(self):
        p = parse_blt('3 2\n-3\n4 1 2 0\n(id7) 2 2=1 0\n0\n"Ann" "Bob" "Cy"\n"Title here"\n')
        self.assertEqual(p.candidates, ["Ann", "Bob"])       # Cy withdrawn
        self.assertEqual(p.seats, 2)
        self.assertEqual(p.title, "Title here")
        self.assertEqual(p.ballots[1].ranking, (frozenset({0, 1}),))
        with self.assertRaises(ProfileError):
            parse_blt("2 1\n1 3 0\n0\n\"A\"\n\"B\"\n")

    def test_csv(self):
        p = parse_csv("count,A,B,C\n4,1,2,\n2,2,1,1\n")
        self.assertEqual(p.total_weight(), 6)
        self.assertEqual(p.ballots[0].ranking, (frozenset({0}), frozenset({1})))
        self.assertEqual(p.ballots[1].ranking, (frozenset({1, 2}), frozenset({0})))
        s = parse("A,B\n5,3\n0,4\n", "csv-score")
        self.assertEqual(s.kind, "score")
        with self.assertRaises(ProfileError):
            parse_csv("A,B\nx,1\n")

    def test_tiebreak_directive(self):
        p = parse_text("candidates: A, B\ntiebreak: B, A\nA > B\nB > A\n")
        self.assertEqual(p.tiebreak_order(), [1, 0])


class Analysis(unittest.TestCase):
    def test_round_trip_and_sets_against_brute_force(self):
        rng = random.Random(11)
        for _ in range(120):
            mode = rng.choice(["strict", "messy", "score"])
            p = rand_profile(rng, rng.randint(2, 5), rng.randint(1, 7), mode)
            q = parse_text(p.to_text())
            self.assertEqual(q.pairwise(), p.pairwise())
            d, n = p.pairwise(), p.n
            smith = None
            for k in range(1, n + 1):
                for S in itertools.combinations(range(n), k):
                    if all(d[s][o] > d[o][s] for s in S for o in range(n) if o not in S):
                        smith = list(S)
                        break
                if smith:
                    break
            self.assertEqual(p.smith_set(), smith)
            self.assertTrue(set(p.schwartz_set()) <= set(p.smith_set()))
            cw = p.condorcet_winner()
            if cw is not None:
                self.assertEqual(p.smith_set(), [cw])

    def test_without_reindexes(self):
        p = parse_text("candidates: A, B, C\ntiebreak: C, A, B\n2: A > B > C\n")
        q = p.without([1])
        self.assertEqual(q.candidates, ["A", "C"])
        self.assertEqual(q.ballots[0].ranking, (frozenset({0}), frozenset({1})))
        self.assertEqual(q.tiebreak, [1, 0])


if __name__ == "__main__":
    unittest.main()
