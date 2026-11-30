import math
import os
import random
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import posterior as P
from posterior import ad, dists


def numgrad(f, xs, h=1e-6):
    out = []
    for i in range(len(xs)):
        a = list(xs); b = list(xs)
        a[i] += h; b[i] -= h
        out.append((f(*a) - f(*b)) / (2 * h))
    return out


class TestAutodiff(unittest.TestCase):
    def test_gradients_match_finite_differences(self):
        fns = [
            (lambda a, b: a * b + a / b - b ** 2, [1.3, 0.7]),
            (lambda a, b: ad.log(a) * ad.exp(b) + ad.sqrt(a), [2.0, -0.4]),
            (lambda a, b: ad.lgamma(a) + ad.lgamma(b + 3), [2.5, 1.1]),
            (lambda a, b: ad.sigmoid(a) * ad.tanh(b) + ad.softplus(a - b), [0.3, -1.2]),
            (lambda a, b: ad.logsumexp([a, b, a * b]), [0.5, 1.5]),
            (lambda a, b: ad.log1p(a * a) + ad.sin(b) * ad.cos(a) + 3 ** b, [0.4, 0.9]),
            (lambda a, b: 2.0 / a - 1.0 - (3.0 - b) + (-a), [1.7, 0.2]),
        ]
        for f, x in fns:
            _, g = ad.value_and_grad(f, x)
            ng = numgrad(f, x)
            for gi, ni in zip(g, ng):
                self.assertAlmostEqual(gi, ni, places=4)

    def test_shared_subexpression_accumulates(self):
        _, g = ad.value_and_grad(lambda x: (x * x) + (x * x) * x, [3.0])
        self.assertAlmostEqual(g[0], 2 * 3 + 3 * 9)

    def test_digamma(self):
        self.assertAlmostEqual(ad.digamma(1.0), -0.5772156649015329, places=10)
        self.assertAlmostEqual(ad.digamma(0.3), -3.5025242222190387, places=8)


class TestDistributions(unittest.TestCase):
    CASES = [
        (dists.Normal(0.3, 1.7), 0.8), (dists.HalfNormal(2.0), 1.1), (dists.Cauchy(0, 2), 0.4),
        (dists.HalfCauchy(2), 0.9), (dists.StudentT(4, 0, 1.5), 0.3), (dists.LogNormal(0.2, 0.7), 1.4),
        (dists.Uniform(-1, 3), 0.5), (dists.Beta(2.5, 1.5), 0.37), (dists.Gamma(3, 2), 1.2),
        (dists.Exponential(1.7), 0.6),
    ]

    def test_log_prob_integrates_to_one(self):
        for d, _ in self.CASES:
            lo, hi = {"real": (-60, 60), "positive": (1e-9, 80), "unit": (1e-9, 1 - 1e-9),
                      "interval": (-1, 3)}[d.kind]
            n = 400000
            h = (hi - lo) / n
            tot = sum(math.exp(d.log_prob(lo + (i + 0.5) * h)) for i in range(n)) * h
            tol = 0.04 if isinstance(d, (dists.Cauchy, dists.HalfCauchy, dists.StudentT)) else 2e-3  # tails beyond the grid
            self.assertAlmostEqual(tot, 1.0, delta=tol, msg=repr(d))

    def test_discrete_pmfs_sum_to_one(self):
        for d in [dists.Bernoulli(0.3), dists.Binomial(12, 0.37), dists.Categorical([1, 2, 3]),
                  dists.UniformInt(-2, 4)]:
            self.assertAlmostEqual(sum(math.exp(d.log_prob(k)) for k in d.enumerate_support()), 1.0, places=12)
        self.assertAlmostEqual(sum(math.exp(dists.Poisson(4.2).log_prob(k)) for k in range(200)), 1.0, places=10)

    def test_logprob_gradients_wrt_params(self):
        for ctor, params, x in [
            (lambda a, b: dists.Normal(a, b), [0.2, 1.3], 0.9),
            (lambda a, b: dists.Beta(a, b), [2.0, 3.0], 0.4),
            (lambda a, b: dists.Gamma(a, b), [2.0, 1.5], 0.8),
            (lambda a, b: dists.StudentT(a, 0.0, b), [3.0, 1.2], 0.7),
            (lambda a, b: dists.LogNormal(a, b), [0.1, 0.9], 1.7),
            (lambda a, b: dists.HalfCauchy(a), [1.5, 0], 0.7),
        ]:
            f = lambda a, b: ctor(a, b).log_prob(x)
            _, g = ad.value_and_grad(f, params)
            for gi, ni in zip(g, numgrad(f, params)):
                self.assertAlmostEqual(gi, ni, places=4)

    def test_samples_match_moments(self):
        rng = random.Random(5)
        for d, mean in [(dists.Normal(2, 3), 2), (dists.Gamma(3, 2), 1.5), (dists.Beta(2, 6), 0.25),
                        (dists.Exponential(4), 0.25), (dists.Poisson(3.5), 3.5), (dists.Poisson(80), 80),
                        (dists.Binomial(10, 0.3), 3), (dists.Binomial(300, 0.2), 60),
                        (dists.Categorical([.2, .3, .5]), 1.3), (dists.Bernoulli(.7), .7)]:
            xs = [d.sample(rng) for _ in range(40000)]
            m = sum(xs) / len(xs)
            sd = (sum((x - m) ** 2 for x in xs) / len(xs)) ** .5
            self.assertAlmostEqual(m, mean, delta=5 * sd / math.sqrt(len(xs)) + 1e-9, msg=repr(d))

    def test_transform_roundtrip_and_jacobian(self):
        for d, x in self.CASES:
            if d.kind == "real" and False:
                continue
            u = d.unconstrain(x)
            x2, ld = d.constrain(u)
            self.assertAlmostEqual(x2, x, places=9)
            h = 1e-6
            dx = (d.constrain(u + h)[0] - d.constrain(u - h)[0]) / (2 * h)
            self.assertAlmostEqual(ld, math.log(abs(dx)), places=5, msg=repr(d))

    def test_parameter_validation(self):
        for bad in (lambda: dists.Normal(0, -1), lambda: dists.Beta(0, 1), lambda: dists.Uniform(2, 1),
                    lambda: dists.Bernoulli(1.5), lambda: dists.Binomial(2.5, .5),
                    lambda: dists.Categorical([]), lambda: dists.Gamma(1, float("nan"))):
            with self.assertRaises(dists.DistError):
                bad()

    def test_out_of_support_is_minus_inf(self):
        self.assertEqual(dists.Beta(1, 1).log_prob(1.2), -math.inf)
        self.assertEqual(dists.Bernoulli(.5).log_prob(2), -math.inf)
        self.assertEqual(dists.Poisson(2).log_prob(-1), -math.inf)
        self.assertEqual(dists.Poisson(2).log_prob(1.5), -math.inf)
        self.assertEqual(dists.Binomial(5, 0.0).log_prob(2), -math.inf)


class TestRuntime(unittest.TestCase):
    def test_trace_structure(self):
        def model(m):
            a = m.sample("a", P.Normal(0, 1))
            m.deterministic("a2", a * 2)
            m.observe("y", P.Normal(a, 1), 0.5)
            m.factor("pen", -1.0)
            return a
        tr = P.Model(model).prior_trace(random.Random(1))
        self.assertEqual(list(tr.sites), ["a", "y"])
        self.assertAlmostEqual(tr.deterministics["a2"], 2 * tr.sites["a"].value)
        self.assertAlmostEqual(tr.log_lik, tr.sites["y"].logp - 1.0)
        self.assertAlmostEqual(tr.log_joint, tr.log_prior + tr.log_lik)
        self.assertEqual(tr.ret, tr.sites["a"].value)

    def test_duplicate_and_bad_sites_rejected(self):
        def dup(m):
            m.sample("a", P.Normal(0, 1)); m.sample("a", P.Normal(0, 1))
        with self.assertRaises(P.ModelError):
            P.Model(dup).prior_trace(random.Random(0))
        with self.assertRaises(P.ModelError):
            P.Model(lambda m: m.sample("a", "not a dist")).prior_trace(random.Random(0))
        with self.assertRaises(P.ModelError):
            P.Model(lambda m: m.observe("y", P.Normal(0, 1), "x")).prior_trace(random.Random(0))
        with self.assertRaises(P.ModelError):
            P.Model(lambda m: m.sample("", P.Normal(0, 1))).prior_trace(random.Random(0))

    def test_replay_reuses_values(self):
        def model(m):
            a = m.sample("a", P.Normal(0, 1))
            m.sample("b", P.Normal(a, 1))
        M = P.Model(model)
        tr, fresh = M.replay(random.Random(0), {"a": 0.5, "b": -2.0})
        self.assertEqual((tr.sites["a"].value, tr.sites["b"].value, fresh), (0.5, -2.0, set()))
        tr, fresh = M.replay(random.Random(0), {"a": 0.5}, )
        self.assertEqual(fresh, {"b"})


# ---------------------------------------------------------------- inference --
def beta_binom_model(h, t):
    def model(m):
        p = m.sample("p", P.Beta(1, 1))
        for i in range(h):
            m.observe(f"h{i}", P.Bernoulli(p), 1)
        for i in range(t):
            m.observe(f"t{i}", P.Bernoulli(p), 0)
    return P.Model(model)


def normal_normal_model(ys, mu0=0.0, s0=3.0, s=1.0):
    def model(m):
        mu = m.sample("mu", P.Normal(mu0, s0))
        for i, y in enumerate(ys):
            m.observe(f"y{i}", P.Normal(mu, s), y)
    return P.Model(model)


def nn_posterior(ys, mu0=0.0, s0=3.0, s=1.0):
    prec = 1 / s0 ** 2 + len(ys) / s ** 2
    return (mu0 / s0 ** 2 + sum(ys) / s ** 2) / prec, math.sqrt(1 / prec)


class TestMH(unittest.TestCase):
    def check_beta(self, kernel):
        cs = P.sample(beta_binom_model(15, 5), "mh", chains=4, samples=4000, warmup=1000, seed=3, kernel=kernel)
        r = P.summarize(cs)[0]
        self.assertAlmostEqual(r["mean"], 16 / 22, delta=0.01)
        self.assertAlmostEqual(r["sd"], math.sqrt(16 * 6 / (22 ** 2 * 23)), delta=0.01)
        self.assertLess(r["rhat"], 1.05)

    def test_walk_matches_conjugate(self): self.check_beta("walk")
    def test_prior_kernel_matches_conjugate(self): self.check_beta("prior")

    def test_normal_normal(self):
        ys = [1.2, 0.4, 2.1, 1.7, 0.9, 1.5]
        cs = P.sample(normal_normal_model(ys), "mh", chains=4, samples=5000, warmup=1000, seed=1)
        r = P.summarize(cs)[0]
        m, s = nn_posterior(ys)
        self.assertAlmostEqual(r["mean"], m, delta=0.03)
        self.assertAlmostEqual(r["sd"], s, delta=0.03)

    def structure_model(self, observed):
        def model(m):
            k = m.sample("k", P.Bernoulli(0.5))
            x = m.sample("x", P.Normal(0, 1)) if k == 1 else 0.0
            if observed is not None:
                m.observe("y", P.Normal(x, 1), observed)
        return P.Model(model)

    def test_structure_changing_prior_is_unbiased(self):
        # Without the fresh/stale/|S| correction P(k=1) comes out wrong.
        for kernel in ("walk", "prior"):
            cs = P.sample(self.structure_model(None), "mh", chains=4, samples=6000, warmup=500, seed=9, kernel=kernel)
            ks = [v for c in cs for v in c.samples["k"]]
            self.assertAlmostEqual(sum(ks) / len(ks), 0.5, delta=0.03, msg=kernel)
            xs = [v for c in cs for v in c.samples["x"] if not math.isnan(v)]
            self.assertAlmostEqual(sum(xs) / len(xs), 0.0, delta=0.06)
            var = sum(v * v for v in xs) / len(xs)
            self.assertAlmostEqual(var, 1.0, delta=0.12)

    def test_structure_changing_posterior(self):
        y = 1.5
        pdf = lambda s: math.exp(-0.5 * (y / s) ** 2) / (s * math.sqrt(2 * math.pi))
        want = 0.5 * pdf(math.sqrt(2)) / (0.5 * pdf(math.sqrt(2)) + 0.5 * pdf(1.0))
        for kernel in ("walk", "prior"):
            cs = P.sample(self.structure_model(y), "mh", chains=4, samples=8000, warmup=500, seed=4, kernel=kernel)
            ks = [v for c in cs for v in c.samples["k"]]
            self.assertAlmostEqual(sum(ks) / len(ks), want, delta=0.03, msg=kernel)

    def test_reproducible_and_seed_sensitive(self):
        M = beta_binom_model(3, 2)
        a = P.run_mh(M, 50, warmup=20, seed=11)
        b = P.run_mh(M, 50, warmup=20, seed=11)
        c = P.run_mh(M, 50, warmup=20, seed=12)
        self.assertEqual(a.samples, b.samples)
        self.assertNotEqual(a.samples, c.samples)

    def test_bad_arguments(self):
        M = beta_binom_model(1, 1)
        for kw in ({"n_samples": 0}, {"n_samples": 5, "thin": 0}, {"n_samples": 5, "kernel": "zzz"},
                   {"n_samples": 5, "warmup": -1}):
            with self.assertRaises(P.ModelError):
                P.run_mh(M, **kw)
        with self.assertRaises(P.ModelError):
            P.run_mh(P.Model(lambda m: m.observe("y", P.Normal(0, 1), 0.0)), 5)


class TestHMC(unittest.TestCase):
    def test_beta_binomial(self):
        cs = P.sample(beta_binom_model(15, 5), "hmc", chains=4, samples=1500, warmup=500, seed=2)
        r = P.summarize(cs)[0]
        self.assertAlmostEqual(r["mean"], 16 / 22, delta=0.012)
        self.assertAlmostEqual(r["sd"], math.sqrt(16 * 6 / (22 ** 2 * 23)), delta=0.01)
        self.assertLess(r["rhat"], 1.02)
        self.assertGreater(r["ess"], 500)

    def test_normal_normal_and_efficiency(self):
        ys = [1.2, 0.4, 2.1, 1.7, 0.9, 1.5]
        cs = P.sample(normal_normal_model(ys), "hmc", chains=4, samples=1500, warmup=500, seed=5)
        r = P.summarize(cs)[0]
        m, s = nn_posterior(ys)
        self.assertAlmostEqual(r["mean"], m, delta=0.04)
        self.assertAlmostEqual(r["sd"], s, delta=0.03)
        self.assertGreater(r["ess"], 1000)  # HMC is near-independent on a Gaussian

    def test_correlated_gaussian_beats_nothing_but_is_right(self):
        # strongly correlated 2-D Gaussian: precision matrix known
        rho = 0.95

        def model(m):
            x = m.sample("x", P.Normal(0, 1))
            y = m.sample("y", P.Normal(rho * x, math.sqrt(1 - rho * rho)))
            m.deterministic("sum", x + y)
        cs = P.sample(P.Model(model), "hmc", chains=4, samples=1500, warmup=700, seed=8)
        rows = {r["name"]: r for r in P.summarize(cs)}
        self.assertAlmostEqual(rows["x"]["sd"], 1.0, delta=0.07)
        self.assertAlmostEqual(rows["y"]["sd"], 1.0, delta=0.07)
        want_sum_sd = math.sqrt(2 + 2 * rho)
        self.assertAlmostEqual(rows["sum"]["sd"], want_sum_sd, delta=0.15)

    def test_constrained_support_respected(self):
        def model(m):
            s = m.sample("s", P.HalfNormal(1.0))
            u = m.sample("u", P.Uniform(2, 5))
            m.sample("b", P.Beta(2, 2))
        cs = P.sample(P.Model(model), "hmc", chains=2, samples=800, warmup=300, seed=0)
        for c in cs:
            self.assertTrue(all(v > 0 for v in c.samples["s"]))
            self.assertTrue(all(2 < v < 5 for v in c.samples["u"]))
            self.assertTrue(all(0 < v < 1 for v in c.samples["b"]))
        rows = {r["name"]: r for r in P.summarize(cs)}
        self.assertAlmostEqual(rows["s"]["mean"], math.sqrt(2 / math.pi), delta=0.06)  # E|N(0,1)|
        self.assertAlmostEqual(rows["u"]["mean"], 3.5, delta=0.1)
        self.assertAlmostEqual(rows["b"]["mean"], 0.5, delta=0.03)

    def test_gradient_of_potential_matches_finite_differences(self):
        M = P.Model(lambda m: (m.observe("y", P.Normal(m.sample("a", P.Normal(0, 2)), m.sample("s", P.HalfNormal(2))), 0.7)))
        tr = M.initial_trace(random.Random(3))
        order = list(tr.latents)
        pot = P.hmc.Potential(M, order)
        q = [0.3, -0.2]
        U, g = pot(q)
        for i in range(2):
            h = 1e-6
            qa, qb = list(q), list(q)
            qa[i] += h; qb[i] -= h
            self.assertAlmostEqual(g[i], (pot(qa)[0] - pot(qb)[0]) / (2 * h), places=4)

    def test_leapfrog_is_reversible_and_second_order(self):
        from posterior.hmc import _leapfrog
        M = P.Model(lambda m: (m.sample("a", P.Normal(0, 1)), m.sample("b", P.Normal(0, 2))))
        pot = P.hmc.Potential(M, ["a", "b"])
        minv = [1.0, 2.0]
        q0, p0 = [0.7, -1.1], [0.4, 0.9]
        U0, g0 = pot(q0)
        H = lambda q, p, U: U + 0.5 * sum(m * x * x for m, x in zip(minv, p))
        errs = []
        for eps, steps in ((0.2, 10), (0.1, 20)):
            q1, p1, U1, g1 = _leapfrog(pot, q0, p0, g0, eps, minv, steps)
            errs.append(abs(H(q1, p1, U1) - H(q0, p0, U0)))
            # reversibility: negate momentum and integrate back
            qb, pb, _, _ = _leapfrog(pot, q1, [-x for x in p1], g1, eps, minv, steps)
            self.assertAlmostEqual(qb[0], q0[0], places=9); self.assertAlmostEqual(qb[1], q0[1], places=9)
            self.assertAlmostEqual(-pb[0], p0[0], places=9); self.assertAlmostEqual(-pb[1], p0[1], places=9)
        self.assertLess(errs[1], errs[0] / 3.0)   # halving eps cuts the energy error ~4x (second order)

    def test_rejects_discrete_and_changing_structure(self):
        with self.assertRaises(P.ModelError):
            P.run_hmc(P.Model(lambda m: m.sample("k", P.Bernoulli(.5))), 10, warmup=5)

        def varying(m):
            x = m.sample("x", P.Normal(0, 1))
            if x > 0:
                m.sample("y", P.Normal(0, 1))
        with self.assertRaises(P.ModelError):
            P.run_hmc(P.Model(varying), 50, warmup=20, seed=1)

    def test_deterministics_recorded(self):
        cs = P.sample(normal_normal_model([1.0, 2.0]), "hmc", chains=1, samples=50, warmup=50)
        self.assertEqual(len(cs[0]), 50)

    def test_eight_schools_known_posterior(self):
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "examples"))
        import eight_schools
        cs = P.sample(P.Model(eight_schools.model, **eight_schools.DATA), "hmc", chains=4, samples=1000, warmup=700, seed=1)
        rows = {r["name"]: r for r in P.summarize(cs)}
        # published non-centered results: mu ~ 4.4 (sd 3.3), tau ~ 3.6 (sd 3.2)
        self.assertAlmostEqual(rows["mu"]["mean"], 4.4, delta=0.7)
        self.assertAlmostEqual(rows["tau"]["mean"], 3.6, delta=0.8)
        self.assertAlmostEqual(rows["theta0"]["mean"], 6.2, delta=1.0)

    def test_linreg_recovers_truth(self):
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "examples"))
        import linreg
        cs = P.sample(P.Model(linreg.model, **linreg.DATA), "hmc", chains=4, samples=800, warmup=500, seed=1)
        rows = {r["name"]: r for r in P.summarize(cs)}
        xs, ys = linreg.XS, linreg.YS            # compare with ordinary least squares (priors are weak)
        n = len(xs); mx = sum(xs) / n; my = sum(ys) / n
        b = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sum((x - mx) ** 2 for x in xs)
        a = my - b * mx
        sd = (sum((y - a - b * x) ** 2 for x, y in zip(xs, ys)) / (n - 2)) ** .5
        self.assertAlmostEqual(rows["a"]["mean"], a, delta=0.05)
        self.assertAlmostEqual(rows["b"]["mean"], b, delta=0.04)
        self.assertAlmostEqual(rows["sigma"]["mean"], sd, delta=0.08)
        self.assertAlmostEqual(rows["b"]["mean"], -0.8, delta=0.15)   # and close to the simulating truth
        self.assertLess(max(r["rhat"] for r in rows.values()), 1.02)


class TestDiagnostics(unittest.TestCase):
    def test_iid_ess_and_rhat(self):
        rng = random.Random(1)
        chains = [[rng.gauss(0, 1) for _ in range(2000)] for _ in range(4)]
        self.assertAlmostEqual(P.rhat(chains), 1.0, delta=0.01)
        self.assertGreater(P.ess(chains), 6000)
        self.assertLess(P.ess(chains), 8000 * 1.35)

    def test_ar1_ess_matches_theory(self):
        rng = random.Random(2)
        phi = 0.8
        def ar1(n):
            x, out = 0.0, []
            for _ in range(n):
                x = phi * x + rng.gauss(0, math.sqrt(1 - phi * phi)); out.append(x)
            return out
        chains = [ar1(5000) for _ in range(4)]
        theory = 20000 * (1 - phi) / (1 + phi)  # N / tau, tau = (1+phi)/(1-phi)
        self.assertAlmostEqual(P.ess(chains) / theory, 1.0, delta=0.25)

    def test_rhat_detects_nonconvergence(self):
        rng = random.Random(3)
        chains = [[rng.gauss(mu, 1) for _ in range(500)] for mu in (0, 0, 3, 3)]
        self.assertGreater(P.rhat(chains), 1.5)

    def test_rhat_detects_trend(self):
        chains = [[i / 100 + random.Random(i).gauss(0, 0.1) for i in range(500)] for _ in range(2)]
        self.assertGreater(P.rhat(chains), 1.3)

    def test_degenerate_inputs(self):
        self.assertTrue(math.isnan(P.rhat([[1.0, 2.0]])))
        self.assertEqual(P.rhat([[1.0] * 10, [1.0] * 10]), 1.0)
        self.assertTrue(math.isnan(P.ess([[1.0, 2.0]])))
        self.assertEqual(P.format_table([]), "(no variables)")

    def test_quantile_and_hdi(self):
        xs = list(range(101))
        self.assertEqual(P.quantile(xs, 0.5), 50)
        self.assertAlmostEqual(P.quantile(xs, 0.05), 5)
        lo, hi = P.hdi(xs, 0.5)
        self.assertEqual(hi - lo, 50)
        # skewed sample: HDI must be narrower than the central interval
        rng = random.Random(0)
        s = [rng.expovariate(1) for _ in range(5000)]
        lo, hi = P.hdi(s, 0.9)
        self.assertLess(hi - lo, P.quantile(s, 0.95) - P.quantile(s, 0.05))
        self.assertLess(lo, 0.01)


if __name__ == "__main__":
    unittest.main()
