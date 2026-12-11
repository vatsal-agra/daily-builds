import random
import unittest

from agora.audit import Auditor, THEORY, format_findings, lower_one, raise_one, to_top
from agora.profile import Ballot, parse_text
from agora.single import METHODS
from tests.helpers import rand_profile

IRV_EX = "candidates: A, B, C\n39: A > B > C\n35: B > C > A\n26: C > A > B\n"


class KnownViolations(unittest.TestCase):
    def test_irv_monotonicity_participation_reproduce(self):
        a = Auditor(parse_text(IRV_EX), "irv")
        for crit in ["monotonicity", "participation", "iia", "manipulation"]:
            f = a.check(crit)
            self.assertEqual(f.status, "violated", crit)
            r = METHODS["irv"][0](parse_text(f.profile_text))
            self.assertEqual(parse_text(f.profile_text).candidates[r.winner], f.new_winner)

    def test_borda_clone_teaming(self):
        f = Auditor(parse_text(IRV_EX), "borda").check("clones")
        self.assertEqual(f.status, "violated")
        self.assertIn("teaming", f.summary)

    def test_condorcet_static_checks(self):
        p = parse_text(open(__file__.replace("tests/test_audit.py", "examples/tennessee.txt")).read())
        a = Auditor(p, "irv")
        self.assertEqual(a.check("condorcet").status, "violated")
        self.assertEqual(Auditor(p, "plurality").check("condorcet-loser").status, "violated")  # Memphis
        self.assertEqual(Auditor(p, "irv").check("condorcet-loser").status, "satisfied")
        self.assertEqual(Auditor(p, "schulze").check("condorcet").status, "satisfied")
        self.assertEqual(Auditor(p, "plurality").check("majority").status, "not-applicable")

    def test_majority_violation_by_borda(self):
        p = parse_text("3: A > B > C\n2: B > C > A\n")
        f = Auditor(p, "borda").check("majority")
        self.assertEqual(f.status, "violated")

    def test_mutual_majority(self):
        p = parse_text("candidates: A, B, C, D\n3: A > B > C > D\n3: B > A > C > D\n4: C > D > A > B\n")
        self.assertEqual(Auditor(p, "plurality").check("mutual-majority").status, "violated")
        self.assertEqual(Auditor(p, "irv").check("mutual-majority").status, "satisfied")

    def test_later_no_harm_borda(self):
        f = Auditor(parse_text(IRV_EX), "borda").check("later-no-harm")
        self.assertEqual(f.status, "violated")

    def test_report_text_and_unknown_criterion(self):
        a = Auditor(parse_text(IRV_EX), "irv")
        out = format_findings(a, a.audit())
        self.assertIn("FAIL", out)
        self.assertIn("reproduce with", out)
        with self.assertRaises(Exception):
            a.check("nope")


class Moves(unittest.TestCase):
    def test_raise_lower_moves(self):
        b = Ballot((frozenset({0}), frozenset({1, 2})), 1)
        self.assertEqual(raise_one(b, 2, 4, 5).ranking, (frozenset({0}), frozenset({2}), frozenset({1})))
        self.assertEqual(raise_one(b, 3, 5, 5).ranking[-1], frozenset({3}))   # D above unlisted E
        self.assertIsNone(raise_one(b, 3, 4, 5))                               # D alone at the bottom
        self.assertIsNone(raise_one(b, 0, 4, 5))
        self.assertEqual(to_top(b, 1, 4, 5).ranking[0], frozenset({1}))
        self.assertEqual(lower_one(b, 0, 4, 5).ranking[0], frozenset({1, 2}))
        self.assertIsNone(lower_one(b, 3, 4, 5))
        s = Ballot((frozenset({0}),), 1, (3, 0))
        self.assertEqual(raise_one(s, 1, 2, 5).scores, (3, 1))


class TheoryOracle(unittest.TestCase):
    """No tie-free counterexample may contradict a criterion the method provably satisfies."""

    def _run(self, mode, seed, n_profiles):
        rng = random.Random(seed)
        for _ in range(n_profiles):
            p = rand_profile(rng, rng.randint(3, 4), rng.randint(3, 6), mode)
            for m in METHODS:
                for f in Auditor(p, m, budget=400).audit():
                    if f.status == "violated" and f.theory:
                        self.assertTrue(f.relies_on_tiebreak, f"{m} {f.criterion}\n{p.to_text()}\n{f.summary}")

    def test_strict(self):
        self._run("strict", 101, 12)

    def test_messy(self):
        self._run("messy", 102, 12)

    def test_score(self):
        self._run("score", 103, 10)

    def test_theory_table_keys(self):
        for crit, methods in THEORY.items():
            self.assertTrue(methods <= set(METHODS), crit)


if __name__ == "__main__":
    unittest.main()
