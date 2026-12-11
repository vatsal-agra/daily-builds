"""Known-answer tests: exact tallies from published worked examples."""
import os
import unittest
from fractions import Fraction

from agora.profile import load, parse_text
from agora.single import get_method
from agora.stv import stv_meek, stv_wigm
from agora import apportion as ap

EX = os.path.join(os.path.dirname(__file__), "..", "examples")


def ex(name):
    return load(os.path.join(EX, name))


class Tennessee(unittest.TestCase):
    """Wikipedia's Tennessee capital example (Condorcet / Kemeny / Coombs / Bucklin articles)."""

    def setUp(self):
        self.p = ex("tennessee.txt")
        self.N = {c: i for i, c in enumerate(self.p.candidates)}

    def name(self, r):
        return self.p.candidates[r.winner]

    def test_plurality_exact(self):
        r = get_method("plurality")(self.p)
        self.assertEqual({self.p.candidates[c]: v for c, v in r.scores.items()},
                         {"Memphis": 42, "Nashville": 26, "Chattanooga": 15, "Knoxville": 17})
        self.assertEqual(self.name(r), "Memphis")

    def test_borda_exact(self):
        r = get_method("borda")(self.p)
        self.assertEqual({self.p.candidates[c]: v for c, v in r.scores.items()},
                         {"Memphis": 126, "Nashville": 194, "Chattanooga": 173, "Knoxville": 107})

    def test_irv_rounds(self):
        r = get_method("irv")(self.p)
        self.assertEqual(self.name(r), "Knoxville")
        C = self.p.candidates
        self.assertEqual([[C[c] for c in rd.eliminated] for rd in r.rounds], [["Chattanooga"], ["Nashville"], []])
        self.assertEqual(r.rounds[2].tally[self.N["Knoxville"]], 58)

    def test_condorcet_family(self):
        for m in ["copeland", "minimax", "schulze", "ranked-pairs", "kemeny", "black", "nanson", "baldwin",
                  "coombs", "bucklin", "borda", "two-round"]:
            self.assertEqual(self.name(get_method(m)(self.p)), "Nashville", m)

    def test_kemeny_score_393(self):
        r = get_method("kemeny")(self.p)
        C = self.p.candidates
        self.assertEqual([C[g[0]] for g in r.ranking], ["Nashville", "Chattanooga", "Knoxville", "Memphis"])
        self.assertEqual(r.rounds[0].extra["agreement score"], 393)

    def test_copeland_scores(self):
        r = get_method("copeland")(self.p)
        self.assertEqual([r.scores[self.N[c]] for c in ["Nashville", "Chattanooga", "Knoxville", "Memphis"]],
                         [3, 2, 1, 0])

    def test_bucklin_round2(self):
        r = get_method("bucklin")(self.p)
        self.assertEqual(len(r.rounds), 2)
        self.assertEqual(r.rounds[1].tally[self.N["Nashville"]], 68)


class SchulzeArticle(unittest.TestCase):
    def test_winner_and_order(self):
        p = ex("schulze_wikipedia.txt")
        r = get_method("schulze")(p)
        self.assertEqual(p.candidates[r.winner], "E")
        self.assertEqual([p.candidates[g[0]] for g in r.ranking], ["E", "A", "C", "B", "D"])
        P = r.rounds[0].extra["strongest paths"]
        # published strongest-path matrix (row A): -, 28, 28, 30, 24
        self.assertEqual(P[0], [0, 28, 28, 30, 24])
        self.assertEqual(P[4], [25, 28, 28, 31, 0])


class STVDessert(unittest.TestCase):
    def test_wigm_and_meek(self):
        for f in ("stv_dessert.txt", "stv_dessert.blt"):
            p = ex(f)
            self.assertEqual(sorted(p.candidates[c] for c in stv_wigm(p).winners),
                             ["Chocolate", "Oranges", "Strawberries"])
            self.assertEqual(sorted(p.candidates[c] for c in stv_meek(p).winners),
                             ["Chocolate", "Oranges", "Strawberries"])

    def test_wigm_surplus_value(self):
        p = ex("stv_dessert.txt")
        r = stv_wigm(p)
        self.assertIn("value 0.5", r.rounds[0].note)       # 6 surplus / 12 votes


class Apportionment(unittest.TestCase):
    def test_dhondt_and_sainte_lague(self):
        names, votes = ["A", "B", "C", "D"], [100000, 80000, 30000, 20000]
        self.assertEqual(ap.apportion(names, votes, 8, "dhondt").seats, [4, 3, 1, 0])
        self.assertEqual(ap.apportion(names, votes, 8, "sainte-lague").seats, [3, 3, 1, 1])

    def test_alabama_toy(self):
        found = ap.alabama_scan(["A", "B", "C"], [6, 6, 2], "hamilton", 10, 11)
        self.assertEqual(found, [{"party": "C", "house": 10, "seats": 2, "house_plus_1": 11, "seats_after": 1}])


class CardinalHandWorked(unittest.TestCase):
    P = parse_text("""candidates: A, B, C
max-score: 5
4: A=5, B=4, C=0
3: A=0, B=3, C=5
2: A=1, B=5, C=2
""")

    def test_score_totals(self):
        r = get_method("score")(self.P)
        self.assertEqual(r.scores, {0: 22, 1: 35, 2: 19})

    def test_star_runoff(self):
        r = get_method("star")(self.P)
        # finalists B (35) and A (22): voters preferring B: 3 + 2 = 5, A: 4
        self.assertEqual(r.rounds[1].tally, {1: 5, 0: 4})
        self.assertEqual(r.winner, 1)

    def test_approval_midpoint(self):
        r = get_method("approval")(self.P)   # approve scores > 2.5
        self.assertEqual(r.scores, {0: 4, 1: 9, 2: 3})

    def test_majority_judgment(self):
        r = get_method("mj")(self.P)
        self.assertEqual(r.scores, {0: Fraction(1), 1: Fraction(4), 2: Fraction(2)})
        self.assertEqual(r.winner, 1)


if __name__ == "__main__":
    unittest.main()
