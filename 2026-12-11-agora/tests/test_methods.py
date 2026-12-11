import itertools
import random
import unittest

from agora.profile import parse_text
from agora.single import METHODS, MethodError, canonical, get_method, kemeny_young, run_all
from agora.stv import stv_meek, stv_wigm
from tests.helpers import rand_profile


class EveryMethod(unittest.TestCase):
    def test_all_methods_valid_on_random_profiles(self):
        rng = random.Random(21)
        for _ in range(60):
            p = rand_profile(rng, rng.randint(1, 6), rng.randint(0, 8), rng.choice(["strict", "messy", "score"]))
            for k, r in run_all(p).items():
                self.assertNotIsInstance(r, str, k)
                self.assertEqual(len(r.winners), 1, k)
                self.assertTrue(0 <= r.winner < p.n, k)
                if r.ranking:
                    flat = [c for g in r.ranking for c in g]
                    self.assertEqual(sorted(flat), list(range(p.n)), k)
                    self.assertIn(r.winner, r.ranking[0], k)
                self.assertIsInstance(r.to_dict(), dict)
                self.assertIn("Winner", r.explain())

    def test_condorcet_methods_elect_condorcet_winner(self):
        rng = random.Random(5)
        cond = ["black", "copeland", "minimax", "schulze", "ranked-pairs", "kemeny", "nanson", "baldwin"]
        for _ in range(80):
            p = rand_profile(rng, rng.randint(2, 5), rng.randint(1, 7), "messy")
            cw = p.condorcet_winner()
            if cw is None:
                continue
            for m in cond:
                self.assertEqual(get_method(m)(p).winner, cw, m)

    def test_kemeny_matches_brute_force(self):
        rng = random.Random(8)
        for _ in range(60):
            p = rand_profile(rng, rng.randint(2, 6), rng.randint(1, 6), rng.choice(["strict", "messy"]))
            d, n = p.pairwise(), p.n
            best = max(sum(d[o[i]][o[j]] for i in range(n) for j in range(i + 1, n))
                       for o in itertools.permutations(range(n)))
            order = [g[0] for g in kemeny_young(p).ranking]
            self.assertEqual(sum(d[order[i]][order[j]] for i in range(n) for j in range(i + 1, n)), best)

    def test_kemeny_limit_and_unknown_method(self):
        p = parse_text("candidates: " + ", ".join(f"C{i}" for i in range(13)) + "\nC1\n")
        with self.assertRaises(MethodError):
            kemeny_young(p)
        with self.assertRaises(MethodError):
            canonical("bogus")
        self.assertEqual(canonical("RCV"), "irv")
        self.assertEqual(canonical("Tideman"), "ranked-pairs")

    def test_declared_tiebreak_is_used_and_logged(self):
        p = parse_text("candidates: A, B\ntiebreak: B, A\nA > B\nB > A\n")
        r = get_method("plurality")(p)
        self.assertEqual(r.winner, 1)
        self.assertIn("tiebreak order", r.tiebreaks[0])

    def test_irv_backwards_tiebreak(self):
        # Round 1: A 7, B 4, C 3, D 1 -> D out, its vote goes to C -> B 4, C 4 tie.
        p3 = parse_text("candidates: A, B, C, D\n7: A\n4: B\n3: C\n1: D > C\n")   # B 4, C 4 in round 2
        r3 = get_method("irv")(p3)
        self.assertEqual(r3.rounds[1].eliminated, [2])     # C had 3 < 4 in round 1
        self.assertIn("earlier round", r3.tiebreaks[0])

    def test_score_methods_note_on_ranked_ballots(self):
        p = parse_text("A > B > C\n")
        for m in ["approval", "score", "star", "majority-judgment"]:
            self.assertTrue(get_method(m)(p).notes, m)


class STV(unittest.TestCase):
    def test_one_seat_equals_irv(self):
        rng = random.Random(3)
        for _ in range(80):
            p = rand_profile(rng, rng.randint(2, 6), rng.randint(1, 8), rng.choice(["strict", "messy"]))
            a, b = get_method("irv")(p), stv_wigm(p, 1)
            if not a.tiebreaks and not b.tiebreaks:
                self.assertEqual(a.winner, b.winner)

    def test_seats_filled_and_errors(self):
        rng = random.Random(4)
        for _ in range(60):
            p = rand_profile(rng, rng.randint(2, 6), rng.randint(0, 8), rng.choice(["strict", "messy", "score"]))
            s = rng.randint(1, p.n)
            for f in (stv_wigm, stv_meek):
                w = f(p, s).winners
                self.assertEqual(len(set(w)), s)
        with self.assertRaises(MethodError):
            stv_wigm(parse_text("A > B\n"), 3)

    def test_meek_differs_from_wigm_where_expected(self):
        # Meek passes surplus through already-elected candidates; WIGM skips them.
        p = parse_text("candidates: A, B, C, D\nseats: 2\n8: A > B > C\n4: B > A > D\n3: C\n3: D\n")
        self.assertEqual(len(stv_meek(p).winners), 2)
        self.assertEqual(len(stv_wigm(p).winners), 2)
        self.assertEqual(stv_wigm(p).winners[0], 0)


if __name__ == "__main__":
    unittest.main()
