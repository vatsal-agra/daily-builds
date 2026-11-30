"""Regression tests for every defect found in the adversarial review (see REVIEW.md)."""
import math
import os
import random
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)
import posterior as P
from posterior import ad, dists


class TestReviewFixes(unittest.TestCase):
    def test_R1_binomial_large_n_no_underflow(self):
        rng = random.Random(1)
        for n, p in [(5000, 0.5), (100000, 0.3), (2000, 0.999), (5000, 0.001)]:
            xs = [dists.Binomial(n, p).sample(rng) for _ in range(300)]
            mean, sd = n * p, math.sqrt(n * p * (1 - p))
            m = sum(xs) / len(xs)
            self.assertAlmostEqual(m, mean, delta=5 * sd / math.sqrt(len(xs)) + 0.5, msg=(n, p))
            self.assertTrue(all(0 <= x <= n for x in xs))

    def test_R1b_binomial_split_variance(self):
        rng = random.Random(4)
        xs = [dists.Binomial(1000, 0.4).sample(rng) for _ in range(20000)]
        m = sum(xs) / len(xs)
        v = sum((x - m) ** 2 for x in xs) / len(xs)
        self.assertAlmostEqual(v, 1000 * .4 * .6, delta=240 * 0.06)

    def test_R2_math_on_var_raises_instead_of_dropping_gradient(self):
        with self.assertRaises(TypeError):
            math.exp(ad.Var(1.0))

        def bad(m):
            a = m.sample("a", P.Normal(0, 1))
            m.observe("y", P.Normal(math.exp(a), 1), 2.0)
        with self.assertRaises(P.ModelError) as cm:
            P.run_hmc(P.Model(bad), 20, warmup=10)
        self.assertIn("posterior.ad", str(cm.exception))
        # but the same model works with ad.exp
        def good(m):
            a = m.sample("a", P.Normal(0, 1))
            m.observe("y", P.Normal(ad.exp(a), 1), 2.0)
        c = P.run_hmc(P.Model(good), 3000, warmup=300)
        self.assertAlmostEqual(sum(c.samples["a"]) / 3000, 0.161, delta=0.06)   # grid-integrated truth

    def test_R2b_var_equality_and_abs(self):
        self.assertTrue(ad.Var(2.0) == 2.0)
        self.assertTrue(ad.Var(2.0) != 3.0)
        self.assertEqual(abs(ad.Var(-3.0)).v, 3.0)

    def test_R3_categorical_gradient_includes_normalisation(self):
        f = lambda a, b: dists.Categorical([a, b]).log_prob(1)
        v, g = ad.value_and_grad(f, [1.0, 3.0])
        self.assertAlmostEqual(v, math.log(0.75))
        self.assertAlmostEqual(g[0], -0.25)
        self.assertAlmostEqual(g[1], 1 / 3 - 1 / 4)   # d/db [log b - log(a+b)]

    def test_R3b_hmc_mixture_weights_via_categorical(self):
        # latent weight w; labels observed from Categorical([w, 1-w]) -> posterior Beta(1+3,1+9)
        def model(m):
            w = m.sample("w", P.Beta(1, 1))
            for i, z in enumerate([0, 0, 0] + [1] * 9):
                m.observe(f"z{i}", P.Categorical([w, 1 - w]), z)
        cs = P.sample(P.Model(model), "hmc", chains=4, samples=1500, warmup=400, seed=3)
        self.assertAlmostEqual(P.summarize(cs)[0]["mean"], 4 / 14, delta=0.015)

    def test_R4_boundary_values_do_not_crash_transforms(self):
        for d, x in [(dists.HalfNormal(1), 0.0), (dists.Beta(2, 2), 1.0), (dists.Beta(2, 2), 0.0),
                     (dists.Uniform(0, 1), 0.0), (dists.Uniform(0, 1), 1.0), (dists.Gamma(2, 2), 0.0)]:
            u = d.unconstrain(x)
            self.assertTrue(math.isfinite(u), (d, x))
        # MH can start from boundary values
        def model(m):
            s = m.sample("s", P.HalfNormal(1))
            m.observe("y", P.Normal(0, s + 0.5), 0.1)
        c = P.run_mh(P.Model(model), 100, warmup=50, init={"s": 0.0})
        self.assertEqual(len(c), 100)

    def test_R5_hmc_without_warmup_still_moves(self):
        from tests.test_core import beta_binom_model
        c = P.run_hmc(beta_binom_model(15, 5), 200, warmup=0, seed=0)
        self.assertGreater(c.accept_rate, 0.3)
        self.assertGreater(P.summarize(c)[0]["sd"], 0.05)

    def test_R6_constant_series_ess_is_nan_and_warned(self):
        c = P.Chain("x", 0, samples={"a": [1.0] * 50}, log_joint=[0.0] * 50, accept_rate=0.5)
        rows = P.summarize([c])
        self.assertTrue(math.isnan(rows[0]["ess"]))
        self.assertTrue(any("never changed" in w for w in P.warnings([c], rows)))

    def test_R6b_stuck_chain_warned(self):
        c = P.Chain("mh", 0, samples={"a": [1.0, 2.0, 3.0, 4.0] * 30}, log_joint=[0.0] * 120, accept_rate=0.0)
        self.assertTrue(any("barely moved" in w for w in P.warnings([c])))

    def test_R7_hmc_deterministics_without_rng_side_effects(self):
        def model(m):
            a = m.sample("a", P.Normal(0, 1))
            m.deterministic("a_sq", a * a)
            m.observe("y", P.Normal(a, 1), 0.2)
        c = P.run_hmc(P.Model(model), 100, warmup=100, seed=3)
        for a, sq in zip(c.samples["a"], c.deterministics["a_sq"]):
            self.assertAlmostEqual(sq, a * a, places=10)

    def test_R8_ess_fast_on_long_chains(self):
        import time
        rng = random.Random(0)
        ch = [[rng.gauss(0, 1) for _ in range(5000)] for _ in range(4)]
        t = time.time(); P.ess(ch)
        self.assertLess(time.time() - t, 1.0)


class TestCLIEdges(unittest.TestCase):
    def run_cli(self, *args):
        return subprocess.run([sys.executable, "-m", "posterior", *args], cwd=ROOT, capture_output=True, text=True)

    def test_R9_clean_errors(self):
        with tempfile.TemporaryDirectory() as d:
            bad = os.path.join(d, "bad.py")
            with open(bad, "w") as fh:
                fh.write("def model(m):\n    m.sample('a', Normal(0, 1))\n")
            r = self.run_cli("run", bad)
            self.assertEqual(r.returncode, 2)
            self.assertIn("error: model raised NameError", r.stderr)
            self.assertNotIn("Traceback", r.stderr)
            r = self.run_cli("run", "examples/coin.py", "--samples", "20", "--warmup", "5", "--chains", "1",
                             "--csv", os.path.join(d, "no", "such", "dir.csv"))
            self.assertEqual(r.returncode, 2)
            self.assertIn("error:", r.stderr)
            self.assertNotIn("Traceback", r.stderr)
            r = self.run_cli("run", os.path.join(d, "missing.py"))
            self.assertEqual(r.returncode, 2)
            r = self.run_cli("run", "examples/coin.py", "--samples", "0")
            self.assertEqual(r.returncode, 2)


if __name__ == "__main__":
    unittest.main()
