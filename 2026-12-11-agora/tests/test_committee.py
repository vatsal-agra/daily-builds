import random
import unittest

from agora.committee import RULES, THEORY, check_axioms, committee
from agora.profile import Ballot, Profile, parse_text, ranking_from_scores
from agora.single import MethodError

BOARD = "candidates: A, B, C, D\nseats: 3\n6: {A, B, D}\n3: {C}\n"


class Committees(unittest.TestCase):
    def test_av_fails_jr_proportional_rules_seat_c(self):
        p = parse_text(BOARD)
        av = committee(p, 3, "av")
        self.assertEqual(sorted(av.winners), [0, 1, 3])
        self.assertFalse(check_axioms(p, av.winners)["JR"][0])
        for r in ("pav", "seq-pav", "phragmen"):
            self.assertIn(2, committee(p, 3, r).winners, r)

    def test_pjr_without_ejr_detected(self):
        p = parse_text("candidates: X, Y, P, Q, R, S\n2: {X, Y, P}\n2: {X, Y, Q}\n4: {R, S}\n")
        ax = check_axioms(p, [2, 3, 4, 5], 4)
        self.assertTrue(ax["JR"][0])
        self.assertTrue(ax["PJR"][0])
        self.assertFalse(ax["EJR"][0])

    def test_jr_without_pjr_detected(self):
        p = parse_text("candidates: A, B, C, D, E, F, G, H\n9: {E, F}\n9: {A, B, C, E, G}\n")
        ax = check_axioms(p, [4, 0, 1, 2], 4)
        self.assertTrue(ax["JR"][0])
        self.assertFalse(ax["PJR"][0])

    def test_theory_oracle(self):
        rng = random.Random(6)
        for _ in range(150):
            n = rng.randint(3, 7)
            k = rng.randint(1, min(4, n))
            bs = []
            for _ in range(rng.randint(2, 6)):
                sc = tuple(1 if rng.random() < 0.45 else 0 for _ in range(n))
                bs.append(Ballot(ranking_from_scores(sc), rng.randint(1, 9), sc))
            p = Profile([chr(65 + i) for i in range(n)], bs, "score", 1)
            for r in RULES:
                w = committee(p, k, r).winners
                self.assertEqual(len(set(w)), k)
                ax = check_axioms(p, w, k)
                for a in THEORY[r]:
                    self.assertTrue(ax[a][0], (r, a, p.to_text()))
                if ax["EJR"][0]:
                    self.assertTrue(ax["PJR"][0])
                if ax["PJR"][0]:
                    self.assertTrue(ax["JR"][0])

    def test_errors_and_ranked_input(self):
        p = parse_text(BOARD)
        with self.assertRaises(MethodError):
            committee(p, 9, "pav")
        with self.assertRaises(MethodError):
            committee(p, 2, "dhondt")
        r = committee(parse_text("A > B > C > D\n2: D > C > B > A\n"), 2, "pav")
        self.assertTrue(r.notes)


if __name__ == "__main__":
    unittest.main()
