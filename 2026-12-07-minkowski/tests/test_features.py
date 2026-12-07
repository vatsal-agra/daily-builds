"""Feature tests with independent oracles (brute force, sympy-free known values)."""
import os, sys, random, itertools, unittest
from fractions import Fraction
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from minkowski.lll import lll, certify, is_lll_reduced
from minkowski.linalg import det, hnf, check_hnf, gram_schmidt, matmul
from minkowski.enum import svp, cvp, babai, bkz, brute_force_svp, enumerate_ball
from minkowski import knapsack as ks, coppersmith as cs
from minkowski.numtheory import random_prime, is_probable_prime
from minkowski.polyroots import integer_roots, peval
from minkowski.minpoly import find_minpoly, evaluate
from minkowski.report import build_report


def rnd(rng, n, m, lim):
    return [[rng.randint(-lim, lim) for _ in range(m)] for _ in range(n)]


class TestLLL(unittest.TestCase):
    def test_certified_random(self):
        rng = random.Random(1)
        for n, m, lim in [(2, 2, 10**3), (5, 5, 10**6), (8, 10, 10**9), (15, 15, 10**4), (20, 20, 10**12)]:
            for delta in (Fraction(3, 4), Fraction(99, 100), Fraction(1)):
                B = rnd(rng, n, m, lim)
                R, U, _ = lll(B, delta)
                self.assertEqual(certify(B, R, U, delta), [], (n, delta))

    def test_known_example(self):
        R, U, _ = lll([[1, 1, 1], [-1, 0, 2], [3, 5, 6]])
        self.assertEqual(R[0], [0, 1, 0])
        self.assertEqual(abs(det(U)), 1)

    def test_lattice_preserved_determinant(self):
        rng = random.Random(2)
        B = rnd(rng, 7, 7, 10**5)
        R, _, _ = lll(B)
        self.assertEqual(abs(det(B)), abs(det(R)))

    def test_lovasz_first_vector_bound(self):
        rng = random.Random(3)
        n = 10
        B = rnd(rng, n, n, 10**6)
        R, _, _ = lll(B, Fraction(99, 100))
        _, bsq = gram_schmidt(R)
        # |b1|^2 <= (1/(delta-1/4))^(i-1) |b*_i|^2 for every i
        for i in range(n):
            self.assertLessEqual(Fraction(sum(x * x for x in R[0])), Fraction(100, 74) ** i * bsq[i])

    def test_certifier_detects_tampering(self):
        B = [[1, 1, 1], [-1, 0, 2], [3, 5, 6]]
        R, U, _ = lll(B)
        R2 = [list(r) for r in R]; R2[0][0] += 1
        self.assertIn("U*B != R", certify(B, R2, U))
        self.assertNotEqual(certify(B, B, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]), [])  # unreduced input

    def test_hnf(self):
        rng = random.Random(4)
        for _ in range(20):
            M = rnd(rng, 4, 6, 30)
            if det([r[:4] for r in M]) == 0:
                continue
            H, U = hnf(M)
            self.assertEqual(check_hnf(M, H, U), [])

    def test_hnf_same_lattice_same_hnf(self):
        rng = random.Random(5)
        M = rnd(rng, 5, 5, 20)
        R, _, _ = lll(M)
        self.assertEqual(hnf(M)[0], hnf(R)[0])     # HNF is canonical for the lattice


class TestEnum(unittest.TestCase):
    def test_svp_vs_bruteforce(self):
        rng = random.Random(6)
        for _ in range(12):
            B = rnd(rng, 4, 4, 40)
            if det(B) == 0:
                continue
            v, co, n2 = svp(B)
            self.assertEqual(n2, brute_force_svp(B, 9)[0])
            # coefficients refer to the ORIGINAL basis
            self.assertEqual([sum(c * B[i][k] for i, c in enumerate(co)) for k in range(4)], v)

    def test_cvp_vs_bruteforce(self):
        rng = random.Random(7)
        for _ in range(10):
            B = rnd(rng, 3, 3, 30)
            if det(B) == 0:
                continue
            t = [rng.randint(-100, 100) for _ in range(3)]
            v, co, d2 = cvp(B, t)
            best = min(sum((sum(c * B[i][k] for i, c in enumerate(cc)) - t[k]) ** 2 for k in range(3))
                       for cc in itertools.product(range(-25, 26), repeat=3))
            self.assertEqual(d2, best)
            self.assertLessEqual(d2, sum((a - b) ** 2 for a, b in zip(babai(lll(B)[0], t)[1], t)))

    def test_cvp_lattice_point_is_zero_distance(self):
        self.assertEqual(cvp([[3, 1], [1, 4]], [3 * 5 + 2, 5 + 8])[2], 0)

    def test_ball_enumeration_count_2d(self):
        R = [[1, 0], [0, 1]]
        seen = []
        enumerate_ball(R, 2, lambda v: seen.append(tuple(v)) and False)
        self.assertEqual(len(seen), 8)             # nonzero Z^2 points with norm^2 <= 2

    def test_bkz_improves_or_equals_and_certifies(self):
        rng = random.Random(8)
        B = rnd(rng, 12, 12, 10**5)
        L, _, _ = lll(B, Fraction(99, 100))
        K, st = bkz(B, 6)
        self.assertTrue(is_lll_reduced(K, Fraction(99, 100)))
        self.assertLessEqual(sum(x * x for x in K[0]), sum(x * x for x in L[0]))
        self.assertEqual(abs(det(K)), abs(det(B)))
        self.assertEqual(hnf(K)[0], hnf(B)[0])      # still the same lattice


class TestKnapsack(unittest.TestCase):
    def test_mh_roundtrip(self):
        rng = random.Random(9)
        pub, priv = ks.mh_keygen(24, rng)
        m = [rng.getrandbits(1) for _ in range(24)]
        self.assertEqual(ks.mh_decrypt(priv, ks.mh_encrypt(pub, m)), m)

    def test_attack_many_seeds(self):
        for n in (16, 24, 32, 40):
            for seed in range(5):
                rng = random.Random(1000 * n + seed)
                pub, _ = ks.mh_keygen(n, rng)
                m = [rng.getrandbits(1) for _ in range(n)]
                s = ks.mh_encrypt(pub, m)
                got = ks.mh_attack(pub, s)
                self.assertIsNotNone(got, (n, seed))
                self.assertEqual(sum(a for a, b in zip(pub, got) if b), s)

    def test_generic_vs_meet_in_the_middle(self):
        rng = random.Random(10)
        for _ in range(15):
            a = [rng.randrange(1, 2 ** 30) for _ in range(20)]
            m = [rng.getrandbits(1) for _ in a]
            s = sum(x for x, b in zip(a, m) if b)
            got = ks.solve_subset_sum(a, s)
            self.assertIsNotNone(got)
            self.assertEqual(sum(x for x, b in zip(a, got) if b), s)
            self.assertIsNotNone(ks.meet_in_the_middle(a, s))

    def test_no_solution_returns_none(self):
        a = [10, 20, 30, 40]
        self.assertIsNone(ks.solve_subset_sum(a, 7))
        self.assertIsNone(ks.meet_in_the_middle(a, 7))

    def test_density_failure_is_honest(self):
        # density >> 1: many solutions / no unique short vector; never returns a wrong answer
        rng = random.Random(11)
        a = [rng.randrange(1, 40) for _ in range(30)]
        s = sum(a[:10])
        got = ks.solve_subset_sum(a, s)
        if got is not None:
            self.assertEqual(sum(x for x, b in zip(a, got) if b), s)


class TestCoppersmith(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        r = random.Random(12)
        cls.p, cls.q = random_prime(128, r), random_prime(128, r)
        cls.N = cls.p * cls.q

    def test_root_finder(self):
        self.assertEqual(integer_roots([-6, 11, -6, 1], -10, 10), [1, 2, 3])
        big = 10 ** 60
        self.assertEqual(integer_roots([-big * big, 0, 1], -10 ** 70, 10 ** 70), [-big, big])
        self.assertEqual(integer_roots([1, 0, 1], -50, 50), [])
        for _ in range(30):
            rng = random.Random(_)
            rs = [rng.randint(-10**9, 10**9) for _ in range(rng.randint(1, 5))]
            p = [1]
            for r_ in rs:
                p = cs.poly_mul(p, [-r_, 1])
            self.assertEqual(integer_roots(p, -10**10, 10**10), sorted(set(rs)))

    def test_small_root_mod_N(self):
        x0 = 987654321
        f = [(-(x0 ** 2) - 5 * x0) % self.N, 5, 1]       # x^2 + 5x - (x0^2+5x0)  -> root x0
        f[1] = 5
        f[0] = -(x0 * x0 + 5 * x0)
        self.assertIn(x0, cs.small_roots(f, self.N, 2 ** 40))

    def test_stereotyped_message(self):
        r = random.Random(13)
        for e in (2, 3):
            msg = r.getrandbits(200)
            k = self.N.bit_length() // (e * 2) if e == 3 else 40
            c = pow(msg, e, self.N)
            self.assertEqual(cs.recover_stereotyped(self.N, e, c, msg >> k, k), [msg], e)

    def test_partial_factor(self):
        self.assertEqual(cs.recover_factor_from_high_bits(self.N, self.p >> 40, 40), self.p)
        self.assertEqual(cs.recover_factor_from_high_bits(self.N, self.q >> 50, 50), self.q)

    def test_beyond_bound_fails_cleanly(self):
        # 100 unknown bits of a 128-bit factor is far outside N^(1/4)=2^64
        self.assertIsNone(cs.recover_factor_from_high_bits(self.N, self.p >> 100, 100, max_m=3))


class TestMinpoly(unittest.TestCase):
    CASES = {"sqrt(2)+sqrt(3)": [1, 0, -10, 0, 1], "2*cos(2*pi/7)": [-1, -2, 1, 1], "phi": [-1, -1, 1],
             "cbrt(2)+1": [-3, 3, -3, 1], "sqrt(2)*cbrt(3)": [-72, 0, 0, 0, 0, 0, 1],
             "1/3+sqrt(5)": [-44, -6, 9], "root(5,2)": [-2, 0, 0, 0, 0, 1], "3/4": [-3, 4],
             "sqrt(3)+sqrt(5)+sqrt(7)": None}

    def test_known(self):
        for e, c in self.CASES.items():
            r = find_minpoly(e, 8, 80)
            if c is None:
                self.assertEqual(r["degree"], 8)
                # numerically verify the returned polynomial
                from decimal import localcontext
                with localcontext() as ctx:
                    ctx.prec = 120
                    a = evaluate(e, 60)
                    val = abs(sum(co * a ** i for i, co in enumerate(r["coeffs"])))
                self.assertLess(val, 10 ** -40)
                self.assertEqual(r["coeffs"], [3481, 0, -3180, 0, 782, 0, -60, 0, 1])
            else:
                self.assertEqual(r["coeffs"], c, e)

    def test_transcendental(self):
        for e in ("pi", "e", "ln(2)", "exp(2)", "sin(1)"):
            self.assertIsNone(find_minpoly(e, 6, 60), e)

    def test_evaluator_precision(self):
        self.assertEqual(str(evaluate("pi", 50))[:52], "3.14159265358979323846264338327950288419716939937510")
        self.assertEqual(str(evaluate("e", 40))[:42], "2.7182818284590452353602874713526624977572")
        self.assertAlmostEqual(float(evaluate("sin(1)^2+cos(1)^2", 40)), 1.0, places=30)
        self.assertEqual(evaluate("2^3^2", 20), 512)   # right associative
        self.assertEqual(evaluate("-2^2", 20), -4)


class TestReport(unittest.TestCase):
    def test_report_builds(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            p = build_report(os.path.join(d, "r.html"), seed=3)
            with open(p, encoding="utf-8") as fh:
                text = fh.read()
        for needle in ("PASSED", "recovered exactly", "factored N", "x^4 - 10*x^2 + 1", "<svg"):
            self.assertIn(needle, text)
        self.assertNotIn("FAILED", text)


if __name__ == "__main__":
    unittest.main()
