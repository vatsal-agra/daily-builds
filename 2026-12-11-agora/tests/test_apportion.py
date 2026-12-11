import math
import random
import unittest
from fractions import Fraction

from agora import apportion as ap

ROUND = {  # rounding threshold d(s) between s and s+1 seats, for an independent check
    "dhondt": lambda s: s + 1, "sainte-lague": lambda s: s + 0.5, "adams": lambda s: s,
    "dean": lambda s: 2 * s * (s + 1) / (2 * s + 1), "huntington-hill": lambda s: math.sqrt(s * (s + 1)),
    "modified-sainte-lague": lambda s: 1.4 if s == 0 else s + 0.5,
}


def by_divisor(votes, h, m):
    """Independent divisor-method implementation: bisect for a divisor D."""
    def seats(D):
        out = []
        for v in votes:
            s = 0
            while v / D >= ROUND[m](s) and (ROUND[m](s) > 0 or v > 0):
                s += 1
                if s > h + 1:
                    break
            out.append(s)
        return out
    lo, hi = 1e-9, sum(votes) * 10.0
    for _ in range(200):
        mid = (lo + hi) / 2
        t = sum(seats(mid))
        if t == h:
            return seats(mid)
        lo, hi = (mid, hi) if t > h else (lo, mid)
    return None  # exact tie: no divisor gives h


class Divisor(unittest.TestCase):
    def test_matches_independent_bisection(self):
        rng = random.Random(1)
        checked = 0
        for _ in range(150):
            k = rng.randint(2, 6)
            votes = [rng.randint(1, 50000) for _ in range(k)]
            h = rng.randint(k, 30)
            for m in ROUND:
                a = ap.apportion([f"P{i}" for i in range(k)], votes, h, m)
                ref = by_divisor(votes, h, m)
                if ref is not None and not a.log:
                    self.assertEqual(a.seats, ref, (m, votes, h))
                    checked += 1
        self.assertGreater(checked, 500)

    def test_divisor_methods_never_alabama_and_hamilton_meets_quota(self):
        rng = random.Random(2)
        for _ in range(60):
            votes = [rng.randint(1, 9999) for _ in range(rng.randint(2, 5))]
            names = [f"P{i}" for i in range(len(votes))]
            for m in ("dhondt", "sainte-lague", "huntington-hill"):
                self.assertEqual(ap.alabama_scan(names, votes, m, len(votes), 25), [])
            for h in range(1, 20):
                self.assertEqual(ap.apportion(names, votes, h, "hamilton").quota_violations(), [])


class Paradoxes(unittest.TestCase):
    def test_population_paradox(self):
        f = ap.population_paradox(["A", "B", "C"], [504, 388, 170], [472, 460, 155], 10, "hamilton")
        self.assertEqual(f[0]["loser"], "A")
        self.assertEqual(f[0]["gainer"], "C")

    def test_new_states_paradox(self):
        f = ap.new_states_paradox(["A", "B", "C"], [988, 447, 421], 10, "hamilton", "D", 468)
        self.assertEqual(f["added_seats"], 3)
        self.assertEqual(f["new_party_seats"], 3)
        self.assertEqual(f["changes"], [{"party": "A", "before": 5, "after": 6},
                                        {"party": "B", "before": 3, "after": 2}])
        # a newcomer that wins more seats than were added is *not* this paradox
        self.assertIsNone(ap.new_states_paradox(["A", "B", "C"], [836, 601, 969], 10, "hamilton", "D", 117))

    def test_threshold_quota_and_ties(self):
        a = ap.apportion(["A", "B", "C"], [900, 80, 20], 10, "dhondt", Fraction(1, 20))
        self.assertEqual(a.seats[2], 0)
        self.assertFalse(a.eligible[2])
        t = ap.apportion(["A", "B"], [1, 1], 1, "dhondt")
        self.assertTrue(t.log)
        adams = ap.apportion(["Red", "Blue", "Green", "Gold"], [47000, 16000, 15800, 12000], 10, "adams")
        self.assertTrue(adams.quota_violations())

    def test_errors(self):
        for args in [(["A"], [-1], 3, "dhondt"), (["A", "A"], [1, 2], 3, "dhondt"), (["A"], [0], 3, "dhondt"),
                     (["A", "B"], [1, 2], 3, "nope"), (["A", "B", "C"], [1, 2, 3], 2, "adams")]:
            with self.assertRaises(ap.ApportionError):
                ap.apportion(*args)

    def test_parse_votes(self):
        self.assertEqual(ap.parse_votes("Red: 1,204,500\n# c\nBlue, 7\n"), (["Red", "Blue"], [1204500, 7]))
        with self.assertRaises(ap.ApportionError):
            ap.parse_votes("Red 7\n")


if __name__ == "__main__":
    unittest.main()
