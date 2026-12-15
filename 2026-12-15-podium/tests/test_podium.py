"""Podium test suite: `python3 -m unittest discover -s tests` from the project folder."""

from __future__ import annotations

import io
import json
import math
import os
import random
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)

from brute_match import brute  # noqa: E402

from podium import matches as M  # noqa: E402
from podium.base import RatingError  # noqa: E402
from podium.blossom import matching_weight, max_weight_matching  # noqa: E402
from podium.bt import BradleyTerry  # noqa: E402
from podium.cli import main  # noqa: E402
from podium.elo import Elo  # noqa: E402
from podium.evaluate import coin_score, evaluate  # noqa: E402
from podium.formats import study  # noqa: E402
from podium.glicko2 import Glicko2, rate as glicko_rate  # noqa: E402
from podium.report import build_report  # noqa: E402
from podium.simulate import kendall_tau, simulate  # noqa: E402
from podium.tournament import Tournament, TournamentError, berger_schedule, seeding_order  # noqa: E402
from podium.trueskill import Gaussian, TrueSkill  # noqa: E402
from podium.tune import tune  # noqa: E402

EX = os.path.join(ROOT, "examples")


def run_cli(*argv: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        code = main(list(argv))
    return code, out.getvalue(), err.getvalue()


# --------------------------------------------------------------------------- parser

class TestParser(unittest.TestCase):
    def test_forms(self):
        log = M.parse("""# c
@ week 1
a > b
c = d     # trailing comment
*e > f
@ week 2
g > h = i > j
k+l > m+n
o 1/2-1/2 p
q 2-3 r
*s 1-0 t
""")
        self.assertTrue(log.explicit_periods)
        self.assertEqual(log.period_labels, ["week 1", "week 2"])
        ms = log.matches
        self.assertEqual(ms[0].teams, [("a",), ("b",)])
        self.assertEqual(ms[1].ranks, [0, 0])
        self.assertEqual(ms[2].home, 0)
        self.assertEqual(ms[3].ranks, [0, 1, 1, 3])
        self.assertEqual(ms[4].teams, [("k", "l"), ("m", "n")])
        self.assertEqual(ms[5].ranks, [0, 0])
        self.assertEqual(ms[6].teams, [("r",), ("q",)])      # winner first
        self.assertEqual((ms[7].teams[0], ms[7].home), (("s",), 0))
        self.assertEqual([m.period for m in ms], [0, 0, 0, 1, 1, 1, 1, 1])

    def test_home_follows_winner_in_score_form(self):
        m = M.parse_line("*a 0-1 b")
        self.assertEqual(m.teams, [("b",), ("a",)])
        self.assertEqual(m.home, 1)

    def test_no_markers_each_match_own_period(self):
        log = M.parse("a > b\nb > c\n")
        self.assertFalse(log.explicit_periods)
        self.assertEqual([m.period for m in log.matches], [0, 1])

    def test_matches_before_first_marker(self):
        log = M.parse("a > b\n@ two\nb > c\n")
        self.assertEqual([m.period for m in log.matches], [0, 1])
        self.assertEqual(len(log.periods()), 2)

    def test_round_trip(self):
        text = "@ one\na > b = c\n*d > e\nf+g = h+i\n"
        self.assertEqual(M.parse(M.parse(text).to_text()).to_text(), M.parse(text).to_text())

    def test_unicode_and_bom(self):
        with tempfile.NamedTemporaryFile("wb", suffix=".m", delete=False) as fh:
            fh.write("﻿josé > zoë\n".encode("utf-8"))
        try:
            self.assertEqual(M.load(fh.name).players, ["josé", "zoë"])
        finally:
            os.unlink(fh.name)

    def test_errors(self):
        bad = {"a >": "empty side", "a beats b": "at least two sides", "a > b > a": "appears twice",
               "*a > *b": "only one side", "a 1-0 a": "themselves", "a+ > b": "empty team member",
               "a > -b": "invalid player name", "a,b > c": "invalid player name"}
        for line, msg in bad.items():
            with self.assertRaises(M.MatchFormatError, msg=line) as cm:
                M.parse(line)
            self.assertIn(msg, str(cm.exception))
            self.assertIn("line 1", str(cm.exception))


# --------------------------------------------------------------------------- Elo

class TestElo(unittest.TestCase):
    def test_textbook_update(self):
        e = Elo(k=32).fit(M.parse("a > b\n"))
        self.assertAlmostEqual(e.r("a"), 1516.0)
        self.assertAlmostEqual(e.r("b"), 1484.0)

    def test_expected_formula_and_home(self):
        e = Elo(home=100)
        e.ratings = {"a": 1600, "b": 1400}
        self.assertAlmostEqual(e.expected(("a",), ("b",)), 1 / (1 + 10 ** (-200 / 400)))
        self.assertAlmostEqual(e.expected(("b",), ("a",), home=0), 1 / (1 + 10 ** (100 / 400)))

    def test_zero_sum_and_draw_between_equals(self):
        e = Elo().fit(M.load(os.path.join(EX, "club.matches")))
        self.assertAlmostEqual(sum(e.ratings.values()), 1500 * len(e.ratings), places=6)
        e2 = Elo().fit(M.parse("a = b\n"))
        self.assertEqual(e2.r("a"), 1500)

    def test_ffa_stake_is_k(self):
        e = Elo(k=30).fit(M.parse("a > b > c > d\n"))
        # winner: 3 pairwise wins at K/3 each, all expected 0.5 -> +15
        self.assertAlmostEqual(e.r("a"), 1515.0)
        self.assertAlmostEqual(e.r("d"), 1485.0)

    def test_teams(self):
        e = Elo(k=20).fit(M.parse("a+b > c+d\n"))
        self.assertEqual(e.r("a"), e.r("b"))
        self.assertAlmostEqual(e.r("a") - 1500, 10.0)

    def test_bad_params(self):
        for kw in ({"k": 0}, {"home": 5000}, {"home": math.inf}):
            with self.assertRaises(ValueError):
                Elo(**kw)


# --------------------------------------------------------------------------- Glicko-2

class TestGlicko2(unittest.TestCase):
    def test_glickman_worked_example(self):
        r, rd, sig = glicko_rate(1500, 200, 0.06, [(1400, 30, 1), (1550, 100, 0), (1700, 300, 0)], tau=0.5)
        self.assertAlmostEqual(r, 1464.06, delta=0.02)
        self.assertAlmostEqual(rd, 151.52, delta=0.01)
        self.assertAlmostEqual(sig, 0.05999, delta=0.00001)

    def test_idle_rd_growth_only_with_markers(self):
        g = Glicko2().fit(M.parse("@1\na > b\nc > d\n@2\na > b\n@3\na > b\n"))
        self.assertGreater(g.get("c")[1], g.get("a")[1])
        rd_c_after_p1 = glicko_rate(1500, 350, 0.06, [(1500, 350, 1)])[1]
        self.assertGreater(g.get("c")[1], rd_c_after_p1)       # grew while idle
        g2 = Glicko2().fit(M.parse("a > b\nc > d\na > b\na > b\n"))
        self.assertAlmostEqual(g2.get("c")[1], rd_c_after_p1)   # no markers: left alone

    def test_period_is_simultaneous(self):
        # within one period order must not matter
        a = Glicko2().fit(M.parse("@1\na > b\nb > c\nc = a\n"))
        b = Glicko2().fit(M.parse("@1\nc = a\nb > c\na > b\n"))
        for p in "abc":
            for x, y in zip(a.get(p), b.get(p)):
                self.assertAlmostEqual(x, y)

    def test_teams_rejected(self):
        with self.assertRaises(RatingError):
            Glicko2().fit(M.parse("a+b > c\n"))

    def test_home_advantage_symmetric(self):
        # review #1: the home player's own update must account for the venue too
        a0 = Glicko2(home=0).fit(M.parse("*a > b\n"))
        a1 = Glicko2(home=200).fit(M.parse("*a > b\n"))
        gain0, gain1 = a0.get("a")[0] - 1500, a1.get("a")[0] - 1500
        self.assertLess(gain1, gain0)                              # expected win -> smaller gain
        self.assertAlmostEqual(gain1, 1500 - a1.get("b")[0], places=6)

    def test_bad_tau_rejected(self):
        # review #6: tiny tau used to hang the volatility bracket search
        for tau in (1e-30, 1e-200, 1e300, 0):
            with self.assertRaises(ValueError):
                Glicko2(tau=tau)

    def test_extreme_home_no_overflow(self):
        g = Glicko2(home=1000).fit(M.parse("*a > b\n"))
        self.assertTrue(math.isfinite(g.get("a")[0]))


# --------------------------------------------------------------------------- TrueSkill

class TestTrueSkill(unittest.TestCase):
    def setUp(self):
        self.ts = TrueSkill()
        self.n = lambda: Gaussian(25, 25 / 3)

    def close(self, g, mu, sigma):
        self.assertAlmostEqual(g.mu, mu, places=3)
        self.assertAlmostEqual(g.sigma, sigma, places=3)

    def test_published_1v1(self):
        (a,), (b,) = self.ts.rate([[self.n()], [self.n()]], [0, 1])
        self.close(a, 29.396, 7.171)
        self.close(b, 20.604, 7.171)

    def test_published_draw(self):
        (a,), (b,) = self.ts.rate([[self.n()], [self.n()]], [0, 0])
        self.close(a, 25.000, 6.458)
        self.close(b, 25.000, 6.458)

    def test_published_ffa4(self):
        out = self.ts.rate([[self.n()] for _ in range(4)], [0, 1, 2, 3])
        self.close(out[0][0], 33.207, 6.348)
        self.close(out[1][0], 27.401, 5.787)
        self.close(out[2][0], 22.599, 5.787)
        self.close(out[3][0], 16.793, 6.348)

    def test_quality_equal_players(self):
        self.assertAlmostEqual(self.ts.quality([("a",), ("b",)]), 0.4472, places=4)

    def test_input_order_irrelevant(self):
        a = self.ts.rate([[Gaussian(30, 4)], [Gaussian(20, 6)], [Gaussian(25, 3)]], [2, 0, 1])
        b = self.ts.rate([[Gaussian(20, 6)], [Gaussian(25, 3)], [Gaussian(30, 4)]], [0, 1, 2])
        self.close(a[0][0], b[2][0].mu, b[2][0].sigma)
        self.close(a[1][0], b[0][0].mu, b[0][0].sigma)

    def test_team_symmetry_and_uncertainty_shrinks(self):
        out = self.ts.rate([[self.n(), self.n()], [self.n(), self.n()]], [0, 1])
        self.assertAlmostEqual(out[0][0].mu - 25, 25 - out[1][0].mu, places=6)
        self.assertLess(out[0][0].sigma, 25 / 3 + 0.1)

    def test_upset_moves_more_and_stays_finite(self):
        (w,), (l,) = self.ts.rate([[Gaussian(0, 1)], [Gaussian(60, 1)]], [0, 1])
        self.assertTrue(0 < w.mu < 5 and 55 < l.mu < 60)
        self.assertTrue(math.isfinite(w.sigma) and w.sigma > 0)

    def test_absurd_parameters_rejected(self):
        # review #7: beta / dynamics of 1e200 overflowed
        for kw in ({"beta": 1e200}, {"tau": 1e200}, {"beta": 0}):
            with self.assertRaises(ValueError):
                TrueSkill(**kw)

    def test_draw_with_zero_draw_probability_rejected(self):
        with self.assertRaises(RatingError):
            TrueSkill(draw_probability=0).fit(M.parse("a = b\n"))

    def test_probabilities_sum_to_one(self):
        ts = TrueSkill().fit(M.load(os.path.join(EX, "club.matches")))
        w, d, l = ts.win_draw_probs(("ada",), ("hugo",))
        self.assertAlmostEqual(w + d + l, 1.0)
        self.assertGreater(w, l)


# --------------------------------------------------------------------------- Bradley-Terry

class TestBradleyTerry(unittest.TestCase):
    def test_stationary_point(self):
        bt = BradleyTerry().fit(M.load(os.path.join(EX, "club.matches")))
        for v in bt.gradient().values():
            self.assertAlmostEqual(v, 0.0, places=6)

    def test_mm_increases_likelihood_beyond_perturbation(self):
        bt = BradleyTerry(prior=0).fit(M.load(os.path.join(EX, "club.matches")))
        best = bt.log_likelihood()
        rng = random.Random(1)
        orig = dict(bt.p)
        for _ in range(20):
            bt.p = {q: v * math.exp(rng.gauss(0, 0.05)) for q, v in orig.items()}
            self.assertLessEqual(bt.log_likelihood(), best + 1e-9)
        bt.p = orig

    def test_recovers_known_strengths(self):
        rng = random.Random(3)
        true = {f"x{i}": 1500 + 100 * (i - 4) for i in range(9)}
        lines = []
        names = list(true)
        for _ in range(9000):
            a, b = rng.sample(names, 2)
            e = 1 / (1 + 10 ** ((true[b] - true[a]) / 400))
            lines.append(f"{a} > {b}" if rng.random() < e else f"{b} > {a}")
        bt = BradleyTerry(prior=0).fit(M.parse("\n".join(lines)))
        mean_est = sum(bt.rating(p) for p in names) / 9
        for p in names:
            self.assertAlmostEqual(bt.rating(p) - mean_est, true[p] - 1500, delta=35)
            self.assertLess(bt.se[p], 30)

    def test_two_player_closed_form(self):
        # 3 wins vs 1 loss, no prior: p_a/p_b = 3 -> 400 log10(3) apart
        bt = BradleyTerry(prior=0).fit(M.parse("a > b\na > b\na > b\nb > a\n"))
        self.assertAlmostEqual(bt.rating("a") - bt.rating("b"), 400 * math.log10(3), places=5)

    def test_pure_mle_nonexistence_detected(self):
        with self.assertRaises(RatingError) as cm:
            BradleyTerry(prior=0).fit(M.parse("a > b\nb > c\n"))
        self.assertIn("does not exist", str(cm.exception))
        bt = BradleyTerry(prior=1).fit(M.parse("a > b\nb > c\n"))
        self.assertTrue(all(math.isfinite(bt.rating(p)) for p in "abc"))
        self.assertGreater(bt.rating("a"), bt.rating("b"))


# --------------------------------------------------------------------------- blossom

class TestBlossom(unittest.TestCase):
    def test_against_brute_force(self):
        rng = random.Random(11)
        for trial in range(1500):
            n = rng.randint(2, 10)
            edges = [(i, j, rng.randint(-5, 30)) for i in range(n) for j in range(i + 1, n)
                     if rng.random() < 0.55]
            if not edges:
                continue
            mc = trial % 2 == 0
            mate = max_weight_matching(edges, mc)
            es = {(min(i, j), max(i, j)) for i, j, _ in edges}
            for v, m in enumerate(mate):
                if m >= 0:
                    self.assertEqual(mate[m], v)
                    self.assertIn((min(v, m), max(v, m)), es)
            card = sum(1 for v, m in enumerate(mate) if m > v)
            got = (card if mc else 0, matching_weight(edges, mate))
            nv = max(max(i, j) for i, j, _ in edges) + 1
            self.assertEqual(got, brute(nv, edges, mc), msg=str(edges))

    def test_classic_blossom_cases(self):
        # nested blossoms / blossom expansion cases from the reference test set
        self.assertEqual(max_weight_matching([(1, 2, 8), (1, 3, 9), (2, 3, 10), (3, 4, 7)]), [-1, 2, 1, 4, 3])
        self.assertEqual(max_weight_matching([(1, 2, 9), (1, 3, 8), (2, 3, 10), (1, 4, 5), (4, 5, 4), (1, 6, 3)]),
                         [-1, 6, 3, 2, 5, 4, 1])
        self.assertEqual(max_weight_matching([(1, 2, 45), (1, 5, 45), (2, 3, 50), (3, 4, 45), (4, 5, 50),
                                              (1, 6, 30), (3, 9, 35), (4, 8, 35), (5, 7, 26), (9, 10, 5)]),
                         [-1, 6, 3, 2, 8, 7, 1, 5, 4, 10, 9])

    def test_rejects_bad_input(self):
        with self.assertRaises(ValueError):
            max_weight_matching([(1, 1, 3)])
        with self.assertRaises(TypeError):
            max_weight_matching([(0, 1, 1.5)])
        self.assertEqual(max_weight_matching([]), [])


# --------------------------------------------------------------------------- tournaments

def field(n, seed=0):
    rng = random.Random(seed)
    return [(f"p{i:02d}", round(1200 + rng.random() * 1000)) for i in range(n)]


class TestSwiss(unittest.TestCase):
    def test_round_one_dutch_shape(self):
        t = Tournament.create(field(8), "swiss", 3)
        rnd = t.pair_next_round()
        seed = {p["name"]: p["seed"] for p in t.data["players"]}
        pairs = sorted(sorted((seed[g["white"]], seed[g["black"]])) for g in rnd["games"])
        self.assertEqual(pairs, [[1, 5], [2, 6], [3, 7], [4, 8]])
        whites = [seed[g["white"]] for g in rnd["games"]]
        self.assertEqual(whites, [1, 6, 3, 8])                 # colours alternate by board

    def test_no_rematches_and_one_bye_each(self):
        flagged = 0
        for n in (5, 7, 8, 9, 12, 15):
            for seed in range(6):
                rounds = min(n - 1, 6)
                t = Tournament.create(field(n, seed), "swiss", rounds)
                rng = random.Random(seed)
                while not t.is_finished():
                    rnd = t.pair_next_round()
                    if rounds <= n // 2:   # short events: never any violation
                        self.assertNotIn("rematches", rnd)
                        self.assertNotIn("repeat_byes", rnd)
                    t.simulate_round(rng, draw_rate=0.3)
                h = t.history()
                rem = sum(r.get("rematches", 0) for r in t.rounds)
                rep = sum(r.get("repeat_byes", 0) for r in t.rounds)
                flagged += rem + rep
                n_rematch = sum(len([o for o, _, _ in g if o]) - len({o for o, _, _ in g if o})
                                for g in h.values()) // 2
                n_repeat = sum(max(0, sum(o is None for o, _, _ in g) - 1) for g in h.values())
                self.assertEqual(n_rematch, rem, (n, seed))     # every violation is flagged
                self.assertEqual(n_repeat, rep, (n, seed))
                for g in h.values():
                    self.assertEqual(len(g), rounds)
        self.assertLess(flagged, 5)                             # and they are rare

    def test_score_groups_respected(self):
        # after round 1 of 8, 4 winners should play each other when possible
        t = Tournament.create(field(8), "swiss", 3)
        t.pair_next_round()
        for g in t.rounds[0]["games"]:
            t.record(g["white"], g["black"], "1-0")
        sc = t.scores()
        rnd = t.pair_next_round()
        for g in rnd["games"]:
            self.assertEqual(sc[g["white"]], sc[g["black"]])

    def test_bye_goes_to_lowest_scorer(self):
        # review #2: the bye went to a 1-point player while 0-pointers existed
        t = Tournament.create([(x, 2000 - 10 * i) for i, x in enumerate("abcde")], "swiss", 3)
        t.pair_next_round()
        t.record("a", "c", "1-0")
        t.record("b", "d", "1-0")
        self.assertEqual(t.rounds[0]["byes"], ["e"])
        self.assertEqual(t.pair_next_round()["byes"], ["d"])
        rng = random.Random(0)
        for n in (5, 7, 9, 11):
            for seed in range(8):
                t = Tournament.create(field(n, seed), "swiss")
                while not t.is_finished():
                    sc, h = t.scores(), t.history()
                    elig = [p for p in t.names if not any(o is None for o, _, _ in h[p])]
                    rnd = t.pair_next_round()
                    self.assertEqual(sc[rnd["byes"][0]], min(sc[p] for p in elig))
                    t.simulate_round(rng, draw_rate=0.3)

    def test_lookahead_avoids_painting_into_corner(self):
        # review #4: 6 players / 4 rounds used to force a rematch in ~1/3 of seeds
        for seed in range(30):
            t = Tournament.create([(f"p{i}", 2000 - 10 * i) for i in range(6)], "swiss", 4)
            rng = random.Random(seed)
            while not t.is_finished():
                rnd = t.pair_next_round()
                self.assertNotIn("rematches", rnd, seed)
                t.simulate_round(rng, draw_rate=0.3)

    def test_absolute_colour_rule(self):
        # review #5: two players who both had White twice must not meet if avoidable
        rng = random.Random(9)
        for n in (6, 8, 10, 13):
            for seed in range(10):
                t = Tournament.create(field(n, seed), "swiss", n // 2 + 1)
                while not t.is_finished():
                    t.pair_next_round()
                    t.simulate_round(rng, draw_rate=0.3)
                for p, games in t.history().items():
                    cols = "".join(c for _, c, _ in games if c in "WB")
                    self.assertNotIn("WWW", cols, (n, seed, p))
                    self.assertNotIn("BBB", cols, (n, seed, p))
                    self.assertLessEqual(abs(cols.count("W") - cols.count("B")), 2)

    def test_bye_points_validation(self):
        # review #9: --bye-points was silently ignored for round robin
        with self.assertRaises(TournamentError):
            Tournament.create(field(5), "roundrobin", bye_points=1)
        with self.assertRaises(TournamentError):
            Tournament.create(field(5), "swiss", bye_points=0.3)
        self.assertEqual(Tournament.create(field(5), "swiss", bye_points=0.5).data["bye_points"], 0.5)

    def test_buchholz_virtual_opponent(self):
        # review #10: a bye used to drop out of Buchholz entirely.  FIDE virtual
        # opponent for a bye in round R: score before R + (1 - bye pts) + 0.5 (rounds - R)
        t = Tournament.create([("a", 3), ("b", 2), ("c", 1)], "swiss", 3)
        rng = random.Random(1)
        before = {}
        running = {p: 0.0 for p in "abc"}
        while not t.is_finished():
            rnd = t.pair_next_round()
            (bye,) = rnd["byes"]
            before[bye] = (running[bye], len(t.rounds))
            t.simulate_round(rng)
            for g in rnd["games"]:
                pw, pb = {"1-0": (1, 0), "0-1": (0, 1), "1/2-1/2": (0.5, 0.5)}[g["result"]]
                running[g["white"]] += pw
                running[g["black"]] += pb
            running[bye] += 1.0
        sc = t.scores()
        self.assertEqual(sc, running)
        for s in t.standings():
            opps = [o for o, _, _ in t.history()[s.name] if o]
            score_before, k = before[s.name]
            sv = score_before + (1 - 1.0) + 0.5 * (3 - k)
            self.assertAlmostEqual(s.buchholz, sum(sc[o] for o in opps) + sv)

    def test_colour_balance(self):
        t = Tournament.create(field(10), "swiss", 7)
        rng = random.Random(5)
        while not t.is_finished():
            t.pair_next_round()
            t.simulate_round(rng, draw_rate=0.2)
        for p, games in t.history().items():
            cols = "".join(c for _, c, _ in games)
            self.assertLessEqual(abs(cols.count("W") - cols.count("B")), 2, f"{p}: {cols}")
            self.assertNotIn("WWWW", cols)
            self.assertNotIn("BBBB", cols)

    def test_standings_and_tiebreaks(self):
        t = Tournament.create([("a", 1), ("b", 2), ("c", 3), ("d", 4)], "swiss", 2)
        r1 = t.pair_next_round()
        for g in r1["games"]:
            t.record(g["white"], g["black"], "1-0" if g["white"] in ("d", "c") else "0-1")
        st = {s.name: s for s in t.standings()}
        # d beat a, c beat b (seed order d,c,b,a; round 1: d-b, c-a)
        sc = t.scores()
        for s in st.values():
            opp = [o for o, _, _ in t.history()[s.name] if o]
            self.assertEqual(s.buchholz, sum(sc[o] for o in opp))
        self.assertEqual(sorted(sc.values()), [0, 0, 1, 1])

    def test_errors(self):
        t = Tournament.create(field(4), "swiss", 2)
        with self.assertRaises(TournamentError):
            t.record("p00", "p01", "1-0")                       # nothing paired
        t.pair_next_round()
        with self.assertRaises(TournamentError):
            t.pair_next_round()                                # round unfinished
        g = t.rounds[0]["games"][0]
        with self.assertRaises(TournamentError):
            t.record(g["white"], g["black"], "2-0")
        with self.assertRaises(TournamentError):
            t.record(g["white"], "nobody", "1-0")
        with self.assertRaises(TournamentError):
            Tournament.create(field(4), "swiss", 9)
        with self.assertRaises(TournamentError):
            Tournament.create([("a", 1), ("a", 2)], "swiss")
        with self.assertRaises(TournamentError):
            Tournament.create([("a", 1)], "swiss")

    def test_record_reverse_orientation_and_correction(self):
        t = Tournament.create(field(4), "swiss", 2)
        g = t.pair_next_round()["games"][0]
        t.record(g["black"], g["white"], "1-0")
        self.assertEqual(g["result"], "0-1")
        for h in t.rounds[0]["games"][1:]:
            t.record(h["white"], h["black"], "draw")
        t.pair_next_round()
        with self.assertRaises(TournamentError) as cm:
            t.record(g["white"], g["black"], "1-0")
        self.assertIn("--round 1", str(cm.exception))
        t.record(g["white"], g["black"], "1-0", round_no=1)
        self.assertEqual(t.rounds[0]["games"][0]["result"], "1-0")


class TestRoundRobinKnockout(unittest.TestCase):
    def test_berger_complete_and_balanced(self):
        for n in range(3, 15):
            names = [f"x{i}" for i in range(n)]
            sched = berger_schedule(names)
            pairs = [frozenset(p) for r in sched for p in r if None not in p]
            self.assertEqual(len(pairs), n * (n - 1) // 2)
            self.assertEqual(len(set(pairs)), len(pairs))
            for r in sched:
                seen = [x for p in r for x in p if x is not None]
                self.assertEqual(len(seen), len(set(seen)))
            for p in names:
                w = sum(1 for r in sched for a, b in r if a == p and b is not None)
                g = n - 1
                self.assertLessEqual(abs(2 * w - g), 1 if n % 2 == 0 else 0, (n, p))

    def test_round_robin_play(self):
        t = Tournament.create(field(5), "roundrobin")
        self.assertEqual(t.data["rounds_planned"], 5)
        rng = random.Random(2)
        while not t.is_finished():
            t.pair_next_round()
            t.simulate_round(rng, draw_rate=0.2)
        st = t.standings()
        self.assertTrue(all(s.games == 4 for s in st))
        self.assertAlmostEqual(sum(s.score for s in st), 10.0)   # byes worth nothing

    def test_seeding_order(self):
        self.assertEqual(seeding_order(8), [1, 8, 4, 5, 2, 7, 3, 6])
        self.assertEqual(seeding_order(16)[:4], [1, 16, 8, 9])

    def test_knockout(self):
        t = Tournament.create(field(6), "knockout")
        self.assertEqual(t.data["rounds_planned"], 3)
        r1 = t.pair_next_round()
        self.assertEqual(len(r1["games"]), 2)
        self.assertEqual(len(r1["byes"]), 2)                   # top two seeds
        seeds = [p["name"] for p in t.data["players"]]
        self.assertEqual(set(r1["byes"]), set(seeds[:2]))
        with self.assertRaises(TournamentError):
            t.record(r1["games"][0]["white"], r1["games"][0]["black"], "1/2")
        rng = random.Random(1)
        t.simulate_round(rng)
        while not t.is_finished():
            t.pair_next_round()
            t.simulate_round(rng)
        st = t.standings()
        self.assertEqual(st[0].note, "champion")
        self.assertEqual(st[0].losses, 0)
        self.assertEqual(sum(s.losses for s in st), 5)          # everyone but the champion lost once

    def test_save_load_and_validation(self):
        t = Tournament.create(field(6), "swiss", 3)
        t.pair_next_round()
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "t.json")
            t.save(path)
            t2 = Tournament.load(path)
            self.assertEqual(t2.data, t.data)
            with open(path, "w") as fh:
                json.dump({"format": "swiss", "players": [{"name": "a"}]}, fh)
            with self.assertRaises(TournamentError):
                Tournament.load(path)
            with open(path, "w") as fh:
                fh.write("{oops")
            with self.assertRaises(TournamentError):
                Tournament.load(path)


# --------------------------------------------------------------------------- stretch

class TestStretch(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sim = simulate(players=24, periods=12, games=40, seed=5)

    def test_simulator_deterministic(self):
        a = simulate(players=10, periods=3, games=5, seed=9).log.to_text()
        b = simulate(players=10, periods=3, games=5, seed=9).log.to_text()
        self.assertEqual(a, b)
        self.assertNotEqual(a, simulate(players=10, periods=3, games=5, seed=10).log.to_text())

    def test_kendall(self):
        self.assertAlmostEqual(kendall_tau([1, 2, 3, 4], [10, 20, 30, 40]), 1.0)
        self.assertAlmostEqual(kendall_tau([1, 2, 3, 4], [4, 3, 2, 1]), -1.0)
        self.assertAlmostEqual(kendall_tau([1, 2, 3], [1, 3, 2]), 1 / 3)

    def test_every_system_beats_coin(self):
        coin = coin_score(self.sim.log, 1)
        truth = self.sim.final_truth()
        for name, cls in (("elo", Elo), ("glicko2", Glicko2), ("trueskill", TrueSkill), ("bt", BradleyTerry)):
            s = evaluate(self.sim.log, cls, name, burn_in=1, truth=truth)
            self.assertEqual(s.n, coin.n)
            self.assertLess(s.log_loss, coin.log_loss, name)
            self.assertGreater(s.tau, 0.4, name)
            self.assertAlmostEqual(sum(c for _, _, c in s.calibration), s.n)

    def test_evaluation_is_out_of_sample(self):
        # one period, nothing known beforehand: every prediction must be 0.5
        log = M.parse("@1\na > b\nc > d\na > c\n")
        s = evaluate(log, Elo, "elo")
        self.assertAlmostEqual(s.log_loss, math.log(2))

    def test_tune_improves_tuning_loss(self):
        r = tune(self.sim.log, "elo", holdout=0.3, burn_in=1)
        self.assertLessEqual(r.best_tune_loss, r.default_tune_loss)
        self.assertTrue(math.isfinite(r.best_holdout_loss))

    def test_report_contents(self):
        page = build_report(self.sim.log, "Test <league>", truth=self.sim.final_truth())
        self.assertIn("Test &lt;league&gt;", page)
        for needle in ("Leaderboard", "Rating history", "Calibration", "Head-to-head", "prefers-color-scheme"):
            self.assertIn(needle, page)
        self.assertNotIn("nan", page.replace("nan(", ""))

    def test_report_team_file(self):
        page = build_report(M.load(os.path.join(EX, "doubles.matches")))
        self.assertIn("glicko2 not shown", page)

    def test_formats_study(self):
        res = study(players=8, trials=30, seed=1)
        labels = [r.label for r in res]
        self.assertIn("round robin", labels)
        rr = res[labels.index("round robin")]
        ko = res[labels.index("knockout")]
        self.assertEqual(rr.games, 28)
        self.assertEqual(ko.games, 7)
        for r in res:
            self.assertTrue(0 <= r.p_best <= r.p_top3 <= 1)


# --------------------------------------------------------------------------- CLI

class TestCLI(unittest.TestCase):
    def test_rate_all_examples(self):
        for f in ("club.matches", "kart.matches", "doubles.matches"):
            code, out, err = run_cli("rate", os.path.join(EX, f))
            self.assertEqual(code, 0, err)
            self.assertIn("trueskill", out)
        code, out, err = run_cli("rate", os.path.join(EX, "doubles.matches"))
        self.assertIn("skipped", err)

    def test_rate_json(self):
        code, out, _ = run_cli("rate", os.path.join(EX, "club.matches"), "-s", "bt", "--json", "--top", "3")
        data = json.loads(out)
        self.assertEqual(len(data["bt"]), 3)
        self.assertEqual(data["bt"][0]["name"], "ada")

    def test_predict_and_quality(self):
        code, out, _ = run_cli("predict", os.path.join(EX, "club.matches"), "ada", "hugo")
        self.assertEqual(code, 0)
        self.assertIn("E[A score]", out)
        code, out, _ = run_cli("quality", os.path.join(EX, "kart.matches"), "mo", "lu", "kai")
        self.assertIn("match quality", out)

    def test_errors_are_clean(self):
        cases = [("rate", "/nonexistent.matches"), ("predict", os.path.join(EX, "club.matches"), "ada", "ada"),
                 ("quality", os.path.join(EX, "club.matches"), "ada"),
                 ("tourney", "pair", "/nonexistent.json")]
        for argv in cases:
            code, out, err = run_cli(*argv)
            self.assertEqual(code, 2, argv)
            self.assertIn("podium: error:", err)

    def test_tourney_flow(self):
        with tempfile.TemporaryDirectory() as d:
            st = os.path.join(d, "t.json")
            code, out, err = run_cli("tourney", "new", os.path.join(EX, "players.txt"), "-r", "3", "-o", st)
            self.assertEqual(code, 0, err)
            code, out, _ = run_cli("tourney", "pair", st)
            self.assertIn("Round 1", out)
            self.assertIn("bye: kai", out)
            code, out, _ = run_cli("tourney", "result", st, "ada", "1-0", "finn")
            self.assertIn("recorded ada 1-0 finn", out)
            code, out, _ = run_cli("tourney", "play", st, "--seed", "4")
            self.assertIn("Tournament complete", out)
            mf = os.path.join(d, "t.matches")
            run_cli("tourney", "export", st, "-o", mf)
            code, out, _ = run_cli("rate", mf, "-s", "glicko2")
            self.assertEqual(code, 0)

    def test_simulate_evaluate_report(self):
        with tempfile.TemporaryDirectory() as d:
            m, t, h = (os.path.join(d, x) for x in ("s.matches", "t.json", "r.html"))
            self.assertEqual(run_cli("simulate", "-o", m, "--truth", t, "--players", "12",
                                     "--periods", "6", "--games", "15")[0], 0)
            code, out, _ = run_cli("evaluate", m, "--truth", t)
            self.assertIn("coin flip", out)
            code, out, _ = run_cli("report", m, "--truth", t, "-o", h)
            self.assertEqual(code, 0)
            self.assertTrue(os.path.getsize(h) > 5000)
            code, out, err = run_cli("evaluate", m, "--burn-in", "99")
            self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
