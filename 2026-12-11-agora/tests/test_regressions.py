"""Regression tests for findings in REVIEW.md."""
import unittest

from agora.audit import Auditor, format_findings
from agora.profile import parse_text
from agora.single import get_method

NANSON_ISDA = """candidates: A, B, C, D
9: C > D > B > A
8: C > A > D > B
9: B > A > D > C
7: A > C > B > D
8: D > B > A > C
9: B > C > D > A
1: C > D > A > B
"""


class Regressions(unittest.TestCase):
    def test_1_nanson_fails_isda_and_theory_says_so(self):
        a = Auditor(parse_text(NANSON_ISDA), "nanson")
        f = a.check("isda")
        self.assertEqual(f.status, "violated")
        self.assertFalse(f.relies_on_tiebreak)
        self.assertFalse(f.theory)               # theory table no longer claims ISDA for Nanson
        self.assertEqual(f.new_winner, "C")

    def test_2_budget_is_per_criterion(self):
        a = Auditor(parse_text(NANSON_ISDA), "schulze", budget=5)
        fs = a.audit(["monotonicity", "clones"])
        # both criteria got their own 5 evaluations
        self.assertTrue(all(0 < f.evaluations <= 5 for f in fs), [f.evaluations for f in fs])
        self.assertTrue(all("budget exhausted" in f.summary or f.status == "violated" for f in fs))

    def test_3_ranked_pairs_no_spurious_tiebreak(self):
        p = parse_text(open(__file__.replace("tests/test_regressions.py", "examples/tennessee.txt")).read())
        self.assertEqual(get_method("ranked-pairs")(p).tiebreaks, [])

    def test_4_majority_judgment_sorts_tuple_gauges(self):
        p = parse_text("candidates: A, B\n2: A=3, B=3\n1: A=4, B=2\n")
        self.assertEqual(get_method("mj")(p).winner, 0)

    def test_5_tiebreak_counterexamples_marked(self):
        p = parse_text("candidates: A, B\n3: A > B\n3: B > A\n")
        a = Auditor(p, "schulze")
        text = format_findings(a, a.audit(["clones"]))
        self.assertIn("FAIL*", text)

    def test_6_irv_all_blank_reports_tie(self):
        p = parse_text("candidates: A, B, C\n4: -\n")
        r = get_method("irv")(p)
        self.assertEqual(r.ranking, [[0], [1, 2]])
        self.assertTrue(r.tiebreaks)

    def test_7_manipulation_prefers_bullet_vote(self):
        p = parse_text("candidates: A, B, C\n39: A > B > C\n35: B > C > A\n26: C > A > B\n")
        f = Auditor(p, "plurality").check("manipulation")
        self.assertIn("voting 'C'", f.summary)

    def test_11_weight_error_message(self):
        with self.assertRaisesRegex(Exception, "invalid weight '1e5'"):
            parse_text("candidates: A, B\n1e5: A > B\n")


if __name__ == "__main__":
    unittest.main()
