import math
import os
import random
import subprocess
import sys
import tempfile
import unittest
from html.parser import HTMLParser

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "examples"))
import posterior as P
from posterior import report
from tests.test_core import beta_binom_model, normal_normal_model, nn_posterior


class TestEnumeration(unittest.TestCase):
    def test_sprinkler_matches_textbook(self):
        import sprinkler
        e = P.enumerate_posterior(P.Model(sprinkler.model, **sprinkler.DATA))
        self.assertAlmostEqual(e.marginal("rain")[1], 0.3577, places=4)
        self.assertAlmostEqual(e.marginal("sprinkler")[1], 0.6467, places=4)
        p_wet = 0.2 * (0.99 * 0.01 + 0.8 * 0.99) + 0.8 * (0.9 * 0.4 + 0.0)
        self.assertAlmostEqual(math.exp(e.log_evidence), p_wet, places=10)
        self.assertEqual(len(e.executions), 3)         # (0,0) has zero likelihood and is dropped
        self.assertAlmostEqual(sum(x.prob for x in e.executions), 1.0)

    def test_structure_changing_model_and_deterministics(self):
        def model(m):
            n = m.sample("n", P.UniformInt(1, 3))
            tot = 0
            for i in range(n):
                tot += m.sample(f"c{i}", P.Bernoulli(0.5))
            m.deterministic("total", tot)
        e = P.enumerate_posterior(P.Model(model))
        self.assertEqual(len(e.executions), 2 + 4 + 8)
        self.assertAlmostEqual(e.log_evidence, 0.0, places=12)
        self.assertAlmostEqual(e.marginal("n")[2], 1 / 3)
        self.assertAlmostEqual(e.mean("total"), (0.5 + 1.0 + 1.5) / 3)   # E[total | n] = n/2
        self.assertAlmostEqual(sum(e.marginal("c2").values()), 1 / 3)   # c2 exists only when n == 3

    def test_mh_agrees_with_enumeration_on_discrete_model(self):
        def model(m):
            a = m.sample("a", P.Categorical([.5, .3, .2]))
            b = m.sample("b", P.Binomial(4, [0.2, 0.5, 0.8][a]))
            m.observe("y", P.Binomial(6, 0.15 + 0.2 * b / 4), 3)
        M = P.Model(model)
        e = P.enumerate_posterior(M)
        cs = P.sample(M, "mh", chains=4, samples=8000, warmup=500, seed=1, kernel="prior")
        for name in ("a", "b"):
            xs = [v for c in cs for v in c.samples[name]]
            self.assertAlmostEqual(sum(xs) / len(xs), e.mean(name), delta=0.04, msg=name)

    def test_errors(self):
        with self.assertRaises(P.ModelError):
            P.enumerate_posterior(P.Model(lambda m: m.sample("x", P.Normal(0, 1))))
        with self.assertRaises(P.ModelError):
            P.enumerate_posterior(P.Model(lambda m: m.sample("x", P.Poisson(2))))
        with self.assertRaises(P.ModelError):
            P.enumerate_posterior(P.Model(lambda m: [m.sample(f"b{i}", P.Bernoulli(.5)) for i in range(20)]),
                                  max_executions=1000)
        with self.assertRaises(P.ModelError):   # impossible observation
            P.enumerate_posterior(P.Model(lambda m: m.observe("y", P.Bernoulli(0.0), 1)))


class TestImportance(unittest.TestCase):
    def test_evidence_matches_analytic_beta_binomial(self):
        h, t = 15, 5
        exact = math.lgamma(1 + h) + math.lgamma(1 + t) - math.lgamma(2 + h + t)
        r = P.importance_sample(beta_binom_model(h, t), n=40000, seed=1)
        self.assertLess(abs(r.log_evidence - exact), 4 * r.log_evidence_se + 1e-9)
        self.assertAlmostEqual(r.mean("p"), 16 / 22, delta=0.01)
        self.assertGreater(r.ess, 1000)

    def test_evidence_normal_normal_closed_form(self):
        ys = [1.2, 0.4, 2.1]
        # marginal of y ~ N(mu0*1, S) with S = s^2 I + s0^2 11^T
        n, s, s0 = len(ys), 1.0, 3.0
        logdet = (n - 1) * math.log(s * s) + math.log(s * s + n * s0 * s0)
        quad = sum(y * y for y in ys) / s ** 2 - (s0 ** 2 / (s ** 2 * (s ** 2 + n * s0 ** 2))) * sum(ys) ** 2
        exact = -0.5 * (n * math.log(2 * math.pi) + logdet + quad)
        r = P.importance_sample(normal_normal_model(ys), n=60000, seed=2)
        self.assertLess(abs(r.log_evidence - exact), 4 * r.log_evidence_se + 1e-9)
        m, sd = nn_posterior(ys)
        self.assertAlmostEqual(r.mean("mu"), m, delta=0.05)
        self.assertAlmostEqual(r.sd("mu"), sd, delta=0.05)

    def test_bayes_factor_prefers_the_right_model(self):
        data = [1.0, 1.2, 0.8, 1.1, 0.9, 1.3, 1.0, 0.7]

        def fair(m):
            for i, y in enumerate(data):
                m.observe(f"y{i}", P.Normal(0.0, 0.5), y)

        def free(m):
            mu = m.sample("mu", P.Normal(0, 2))
            for i, y in enumerate(data):
                m.observe(f"y{i}", P.Normal(mu, 0.5), y)
        a = P.importance_sample(P.Model(free), 30000, seed=1)
        b = P.importance_sample(P.Model(fair), 30000, seed=1)
        lbf, se = P.log_bayes_factor(a, b)
        self.assertGreater(lbf, 5 * se)
        self.assertGreater(lbf, 5.0)

    def test_hopeless_prior_is_reported(self):
        def model(m):
            x = m.sample("x", P.Uniform(0, 1))
            m.observe("y", P.Bernoulli(0.0), 1)
        with self.assertRaises(P.ModelError):
            P.importance_sample(P.Model(model), 100)
        with self.assertRaises(P.ModelError):
            P.importance_sample(beta_binom_model(1, 1), 1)


class TestPredictive(unittest.TestCase):
    def test_predictive_calibration_and_misfit_detection(self):
        rng = random.Random(3)
        ys = [rng.gauss(2.0, 1.0) for _ in range(30)]
        good = normal_normal_model(ys)
        cs = P.sample(good, "hmc", chains=2, samples=400, warmup=300, seed=1)
        rep, obs = P.posterior_predictive(good, cs, n=400, seed=1)
        self.assertEqual(set(rep), set(obs))
        t_obs, t_rep, p = P.predictive_check(rep, obs)
        self.assertTrue(0.05 < p < 0.95)
        # misspecified: data with huge outlier vs. unit-variance model -> max statistic is extreme
        bad_ys = ys[:-1] + [9.0]
        bad = normal_normal_model(bad_ys)
        cs = P.sample(bad, "hmc", chains=2, samples=400, warmup=300, seed=1)
        rep, obs = P.posterior_predictive(bad, cs, n=400, seed=1)
        _, _, p = P.predictive_check(rep, obs, max)
        self.assertLess(p, 0.02)

    def test_predictive_with_mh_structure_changing_chain(self):
        import changepoint
        M = P.Model(changepoint.model, **changepoint.DATA)
        cs = P.sample(M, "mh", chains=2, samples=300, warmup=300, seed=1)
        rep, obs = P.posterior_predictive(M, cs, n=100, seed=0)
        self.assertEqual(len(rep["c0"]), 100)
        self.assertTrue(all(isinstance(v, int) for v in rep["c0"]))


class TestReport(unittest.TestCase):
    class Strict(HTMLParser):
        def __init__(self):
            super().__init__()
            self.stack, self.errors = [], []
        VOID = {"meta", "line", "rect", "polyline", "br"}   # svg shapes close themselves with '/>'

        def handle_starttag(self, tag, attrs):
            if tag not in self.VOID:
                self.stack.append(tag)

        def handle_startendtag(self, tag, attrs):
            pass

        def handle_endtag(self, tag):
            if tag in self.VOID:
                return
            if not self.stack or self.stack[-1] != tag:
                self.errors.append((tag, list(self.stack[-3:])))
            else:
                self.stack.pop()

    def test_report_is_well_formed_self_contained_and_escaped(self):
        def model(m):
            a = m.sample("<script>alert(1)</script>", P.Normal(0, 1))
            m.sample("k", P.Bernoulli(0.5))
        cs = P.sample(P.Model(model), "mh", chains=2, samples=200, warmup=100, seed=1, kernel="prior")
        page = report.render(cs, title="t & <b>", model_name="<x>")
        self.assertNotIn("<script>alert(1)</script>", page)
        self.assertNotIn("http://", page.replace("http://www.w3.org", ""))
        self.assertNotIn("<script", page)
        p = self.Strict()
        p.feed(page)
        self.assertEqual(p.errors, [])
        self.assertEqual(p.stack, [])
        self.assertIn("&lt;script&gt;", page)

    def test_report_handles_constant_and_single_chain(self):
        c = P.Chain("hmc", 0, samples={"a": [1.0] * 30}, deterministics={"d": [float("nan")] * 30},
                    log_joint=[0.0] * 30, accept_rate=0.9)
        page = report.render([c])
        self.assertIn("never changed", page)


class TestCLIStretch(unittest.TestCase):
    def run_cli(self, *a):
        return subprocess.run([sys.executable, "-m", "posterior", *a], cwd=ROOT, capture_output=True, text=True)

    def test_enum_evidence_predict_report(self):
        r = self.run_cli("enum", "examples/sprinkler.py")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("0.3577", r.stdout)
        r = self.run_cli("evidence", "examples/coin.py", "-n", "5000")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("log evidence", r.stdout)
        r = self.run_cli("predict", "examples/coin.py", "--chains", "2", "--samples", "100", "--warmup", "100", "--draws", "100")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("p =", r.stdout)
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "r.html")
            r = self.run_cli("report", "examples/coin.py", "--chains", "2", "--samples", "100", "--warmup", "100", "--out", out)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue(open(out).read().startswith("<!doctype html>"))

    def test_enum_on_continuous_model_is_clean_error(self):
        r = self.run_cli("enum", "examples/coin.py")
        self.assertEqual(r.returncode, 2)
        self.assertIn("continuous", r.stderr)
        self.assertNotIn("Traceback", r.stderr)


if __name__ == "__main__":
    unittest.main()
