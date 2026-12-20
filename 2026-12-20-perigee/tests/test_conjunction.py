import math, unittest
from helpers import synth, sample_catalog
from perigee.conjunction import screen, shells_overlap
from perigee.timeutil import normalize_jd


def brute_min(a, b, jd, fr, t0, t1, step=0.05):
    """Independent oracle: dense distance scan around a candidate TCA (seconds offsets)."""
    best = (1e18, None)
    t = t0
    while t <= t1:
        j, f = normalize_jd(jd, fr + t / 86400)
        ra, _ = a.at(j, f)
        rb, _ = b.at(j, f)
        d = math.dist(ra, rb)
        if d < best[0]:
            best = (d, t)
        t += step
    return best


class TestConjunction(unittest.TestCase):
    def test_crossing_orbits_found_and_exact(self):
        a = synth(90001, 51.6)
        b = synth(90002, 97.0)               # both at the ascending node at epoch
        far = synth(90003, 51.6, ma=180.0)   # same plane, half an orbit away: never close
        jd, fr = a.jdsatepoch, a.jdsatepochF - 0.01
        res, rep = screen(a, [b, far], jd, fr, days=0.5, threshold_km=50)
        self.assertTrue(res)
        self.assertTrue(all(c.secondary_satnum == 90002 for c in res))
        first = res[0]
        t_off = ((first.jd - jd) + (first.fr - fr)) * 86400
        self.assertAlmostEqual(t_off, 864.0, delta=5.0)          # epoch is 0.01 d into the window
        d, tb = brute_min(a, b, jd, fr, t_off - 3, t_off + 3)
        self.assertAlmostEqual(first.miss_km, d, delta=1e-3)     # refined miss = dense-scan minimum
        self.assertAlmostEqual(t_off, tb, delta=0.06)
        ric = math.sqrt(first.radial_km ** 2 + first.in_track_km ** 2 + first.cross_track_km ** 2)
        self.assertAlmostEqual(ric, first.miss_km, places=6)       # RIC is a rotation of the miss vector
        self.assertGreater(first.rel_speed_km_s, 5.0)
        stat = {r["satnum"]: r for r in rep}
        self.assertEqual(stat[90003]["approaches"], 0)

    def test_shell_filter(self):
        leo = synth(90011, 51.6)
        geo = synth(90012, 0.1, n=1.0027, ecc="0002000")
        self.assertFalse(shells_overlap(leo, geo, 25))
        res, rep = screen(leo, [geo], leo.jdsatepoch, leo.jdsatepochF, days=1, threshold_km=25)
        self.assertEqual(res, [])
        self.assertEqual(rep[0]["status"], "filtered")

    def test_catalog_screen_and_errors(self):
        cat = sample_catalog()
        p = cat.get("CBERS 2")
        res, rep = screen(p, list(cat), p.jdsatepoch, p.jdsatepochF, days=3, threshold_km=500)
        self.assertTrue(all(c.miss_km <= 500 for c in res))
        self.assertTrue(all(a.jd + a.fr <= b.jd + b.fr for a, b in zip(res, res[1:])))
        status = {r["name"]: r["status"] for r in rep}
        self.assertEqual(status["SL-14 DEB"], "error")         # decayed before the window
        self.assertEqual(status["XM-3"], "filtered")
        self.assertNotIn("CBERS 2", status)                     # primary isn't screened against itself
        for c in res[:3]:   # every reported approach is a genuine local minimum
            sec = cat.get(c.secondary_satnum)
            t = ((c.jd - p.jdsatepoch) + (c.fr - p.jdsatepochF)) * 86400
            d, _ = brute_min(p, sec, p.jdsatepoch, p.jdsatepochF, t - 2, t + 2, step=0.1)
            self.assertAlmostEqual(c.miss_km, d, delta=0.05)

    def test_validation(self):
        a = synth(90001, 51.6)
        with self.assertRaises(ValueError):
            screen(a, [], a.jdsatepoch, 0.0, days=0)
        with self.assertRaises(ValueError):
            screen(a, [], a.jdsatepoch, 0.0, days=1, threshold_km=-1)


if __name__ == "__main__":
    unittest.main()
