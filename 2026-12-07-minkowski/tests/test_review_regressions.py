"""One permanent test per REVIEW.md finding."""
import io, os, sys, random, contextlib, unittest
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from minkowski import knapsack as ks, coppersmith as cs
from minkowski.enum import cvp
from minkowski.linalg import hnf, check_hnf
from minkowski.minpoly import find_minpoly
from minkowski.polyroots import integer_roots
from minkowski.cli import main


def run(argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = main(argv)
    return code, out.getvalue(), err.getvalue()


class Review(unittest.TestCase):
    def test_1_knapsack_hidden_behind_shorter_spurious_vectors(self):
        n = 40
        rng = random.Random(0)             # the seed that originally failed
        pub, priv = ks.mh_keygen(n, rng)
        m = [rng.getrandbits(1) for _ in range(n)]
        s = ks.mh_encrypt(pub, m)
        got = ks.mh_attack(pub, s)
        self.assertIsNotNone(got)
        self.assertEqual(sum(a for a, b in zip(pub, got) if b), s)

    def test_2_minpoly_zero_and_tiny_digits(self):
        r = find_minpoly("0", 4, 30)
        self.assertEqual(r["coeffs"], [0, 1])
        with self.assertRaises(ValueError):
            find_minpoly("sqrt(2)", 4, 3)
        self.assertEqual(run(["minpoly", "sqrt(2)", "--digits", "0"])[0], 2)

    def test_3_4_coppersmith_cli_validation(self):
        code, _, err = run(["coppersmith", "partial-factor", "--bits", "1000", "--unknown", "900"])
        self.assertEqual(code, 2); self.assertIn("--unknown must be", err)
        self.assertEqual(run(["coppersmith", "stereotyped", "--bits", "8"])[0], 2)

    def test_5_6_cli_bad_numbers(self):
        for argv in (["knapsack", "-n", "0"], ["knapsack", "-n", "-3"],
                     ["reduce", "-m", "1 2;3 4", "--delta", "abc"], ["reduce", "-m", "1 2;3 4", "--delta", "5"]):
            code, _, err = run(argv)
            self.assertEqual(code, 2, argv); self.assertTrue(err.startswith("error:"))

    def test_7_cvp_dimension(self):
        with self.assertRaises(ValueError):
            cvp([[2, 0], [0, 2]], [1, 2, 3])

    def test_8_leading_coeff_shares_factor(self):
        N = 10007 * 10009
        with self.assertRaises(ValueError) as cm:
            cs.small_roots([1, 10007], N, 50)
        self.assertIn("already factored", str(cm.exception))

    def test_9_roots_empty_interval(self):
        self.assertEqual(integer_roots([-1, 1], 5, -5), [])

    def test_10_degree_and_dimension_caps(self):
        with self.assertRaises(ValueError):
            cs.recover_stereotyped(10007 * 10009, 65537, 5, 1, 10)
        # dimension cap makes the search stop instead of running for hours
        self.assertEqual(cs.small_roots([-5, 1], 10007 * 10009, 2 ** 40, max_dim=0), [])

    def test_11_accept_logic(self):
        N = 10007 * 10009
        self.assertTrue(cs._accept([0, 1], N, 10007, 0.5))
        self.assertFalse(cs._accept([0, 1], N, 12, 0.5))
        self.assertFalse(cs._accept([0, 1], N, N, 0.5))

    def test_12_node_cap_message(self):
        rng = random.Random(1)
        M = ";".join(" ".join(str(rng.randint(-10**6, 10**6)) for _ in range(30)) for _ in range(30))
        code, _, err = run(["svp", "-m", M, "--max-nodes", "50"])
        self.assertEqual(code, 2); self.assertIn("max-nodes", err)

    def test_13_14_hnf_certified(self):
        M = [[2, 4, 4], [-6, 6, 12], [10, 4, 16]]
        H, U = hnf(M)
        self.assertEqual(check_hnf(M, H, U), [])
        H[0][0] += 1
        self.assertNotEqual(check_hnf(M, H, U), [])           # the checker really can fail
        code, out, _ = run(["hnf", "-m", "1 2;2 4"])
        self.assertEqual(code, 0); self.assertIn("rank 1", out)

    def test_15_minpoly_wording(self):
        code, out, _ = run(["minpoly", "sqrt(2)"])
        self.assertIn("not a proof", out)


if __name__ == "__main__":
    unittest.main()
