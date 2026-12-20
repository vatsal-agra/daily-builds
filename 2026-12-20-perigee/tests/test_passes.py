import unittest
from datetime import datetime, timezone
from helpers import ISS_L1, ISS_L2, sample_catalog
from perigee.sgp4 import Satrec
from perigee.frames import Observer
from perigee.passes import PassFinder, state, ground_track
from perigee.timeutil import datetime_to_jd, jd_to_unix, normalize_jd

# Rise / culminate / set of the ISS over London (51.5074 N, 0.1278 W, 35 m), mask 10 deg, as computed
# independently by skyfield 1.55 (EarthSatellite.find_events) during development.
SKYFIELD_ISS_LONDON = [
    ("2008-09-20 19:53:46.891", "2008-09-20 19:56:21.644", "2008-09-20 19:58:56.557"),
    ("2008-09-20 21:28:32.058", "2008-09-20 21:31:28.654", "2008-09-20 21:34:25.210"),
    ("2008-09-20 23:03:53.460", "2008-09-20 23:06:50.089", "2008-09-20 23:09:46.135"),
    ("2008-09-21 00:39:21.370", "2008-09-21 00:41:58.130", "2008-09-21 00:44:34.303"),
    ("2008-09-21 18:46:10.744", "2008-09-21 18:47:52.922", "2008-09-21 18:49:35.085"),
    ("2008-09-21 20:19:52.036", "2008-09-21 20:22:45.301", "2008-09-21 20:25:38.645"),
    ("2008-09-21 21:55:06.425", "2008-09-21 21:58:03.439", "2008-09-21 22:00:59.801"),
    ("2008-09-21 23:30:28.265", "2008-09-21 23:33:20.959", "2008-09-21 23:36:12.940"),
    ("2008-09-22 01:06:35.855", "2008-09-22 01:08:12.513", "2008-09-22 01:09:48.911"),
]


def ts(s):
    return datetime.strptime(s, "%Y-%m-%d %H:%M:%S.%f").replace(tzinfo=timezone.utc).timestamp()


def start(y, mo, d, h=0):
    return datetime_to_jd(datetime(y, mo, d, h, tzinfo=timezone.utc))


class TestPasses(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cat = sample_catalog()

    def test_matches_skyfield_iss_london(self):
        sat = Satrec.from_lines(ISS_L1, ISS_L2, "ISS")
        obs = Observer(51.5074, -0.1278, 35)
        passes = PassFinder(sat, obs, 10.0).find(*start(2008, 9, 20, 12), 2.0)
        self.assertEqual(len(passes), len(SKYFIELD_ISS_LONDON))
        for p, (a, c, l) in zip(passes, SKYFIELD_ISS_LONDON):
            self.assertAlmostEqual(jd_to_unix(p.aos.jd, p.aos.fr), ts(a), delta=0.5)
            self.assertAlmostEqual(jd_to_unix(p.los.jd, p.los.fr), ts(l), delta=0.5)
            self.assertAlmostEqual(jd_to_unix(p.tca.jd, p.tca.fr), ts(c), delta=1.0)   # flat maximum
            self.assertAlmostEqual(p.aos.el, 10.0, delta=0.01)
            self.assertAlmostEqual(p.los.el, 10.0, delta=0.01)

    def brute_force(self, sat, obs, jd, fr, days, mask, step=5.0):
        """Independent oracle: dense elevation scan -> list of (rise, set) second offsets."""
        out, up, t0 = [], None, None
        n = int(days * 86400 / step)
        for k in range(n + 1):
            el = state(sat, *normalize_jd(jd, fr + k * step / 86400), obs)["el"] - mask
            if el > 0 and not up:
                t0, up = k * step, True
            elif el <= 0 and up:
                out.append((t0, k * step))
                up = False
        return out

    def check_against_brute_force(self, name, lat, lon, mask, days=2.0, y=(2006, 6, 25, 12)):
        sat = self.cat.get(name)
        obs = Observer(lat, lon)
        jd, fr = start(*y)
        found = PassFinder(sat, obs, mask).find(jd, fr, days)
        ref = self.brute_force(sat, obs, jd, fr, days, mask, step=20.0 if sat.deep_space else 5.0)
        inner = [p for p in found if not p.starts_in_progress and not p.ends_truncated]
        ref_inner = [r for r in ref if r[0] > 0]
        self.assertEqual(len(inner), len(ref_inner), f"{name}: {len(inner)} passes vs brute force {len(ref_inner)}")
        for p, (r0, r1) in zip(inner, ref_inner):
            a = ((p.aos.jd - jd) + (p.aos.fr - fr)) * 86400
            self.assertLess(abs(a - r0), 25.0)
        return found

    def test_leo_polar_observer(self):
        self.check_against_brute_force("CBERS 2", 89.9, 10.0, 0.0)

    def test_antimeridian_observer(self):
        self.check_against_brute_force("DELTA 1 DEB", 0.0, 179.99, 10.0)

    def test_molniya_long_passes(self):
        # skyfield's event finder misses several of these rises/sets; the dense scan is the oracle
        found = self.check_against_brute_force("MOLNIYA 1-36", 60.0, 30.0, 0.0)
        self.assertTrue(any(p.duration_s > 8 * 3600 for p in found))

    def test_gto(self):
        self.check_against_brute_force("H-2 R/B", 10.0, -60.0, 0.0)

    def test_geo_never_sets(self):
        sat = self.cat.get("XM-3")
        found = PassFinder(sat, Observer(40.0, -74.0), 10.0).find(*start(2006, 6, 25, 6), 3.0)
        self.assertEqual(len(found), 1)
        self.assertTrue(found[0].starts_in_progress and found[0].ends_truncated)
        self.assertAlmostEqual(found[0].duration_s, 3 * 86400, delta=1)

    def test_geo_never_rises(self):
        sat = self.cat.get("XM-3")
        found = PassFinder(sat, Observer(-40.0, 120.0), 0.0).find(*start(2006, 6, 25), 2.0)
        self.assertEqual(found, [])

    def test_decay_mid_window_is_reported(self):
        sat = self.cat.get("SL-14 DEB")
        f = PassFinder(sat, Observer(51.0, 0.0), 0.0)
        passes = f.find(sat.jdsatepoch, sat.jdsatepochF, 2.0)
        self.assertIsNotNone(f.stopped)
        self.assertIn("decayed", f.stopped)
        self.assertIn("2006-06-19 13:2", f.stopped)       # between 400 and 430 min after epoch
        self.assertTrue(all(p.los.jd + p.los.fr < sat.jdsatepoch + sat.jdsatepochF + 430 / 1440 for p in passes))

    def test_visibility_classes(self):
        sat = Satrec.from_lines(ISS_L1, ISS_L2, "ISS")
        passes = PassFinder(sat, Observer(51.5074, -0.1278, 35), 10.0).find(*start(2008, 9, 20, 12), 2.0)
        classes = [p.visibility for p in passes]
        # 19:53 UTC on 20 Sep: sun ~ -9 deg in London, ISS still sunlit -> visible; later ones are eclipsed
        self.assertEqual(classes[0], "visible")
        self.assertIn("eclipsed", classes)
        p = passes[0]
        self.assertIsNotNone(p.visible_from)
        self.assertLessEqual(p.visible_from.jd + p.visible_from.fr, p.visible_to.jd + p.visible_to.fr)
        from perigee.sun import sun_elevation
        obs = Observer(-35.28, 149.13)        # Canberra gets daytime passes in this window
        all3 = PassFinder(sat, obs, 0.0).find(*start(2008, 9, 20, 12), 3.0)
        midday = [x for x in all3 if sun_elevation(obs, x.aos.jd, x.aos.fr) > 10 and sun_elevation(obs, x.los.jd, x.los.fr) > 10]
        self.assertTrue(midday, "expected some daytime passes in 3 days")
        self.assertTrue(all(x.visibility == "daylight" for x in midday))

    def test_doppler_track(self):
        sat = Satrec.from_lines(ISS_L1, ISS_L2, "ISS")
        p = PassFinder(sat, Observer(51.5, 0), 10.0).find(*start(2008, 9, 20, 12), 1.0)[0]
        d = p.to_dict(145.8e6)
        shifts = [x["doppler_hz"] for x in d["track"]]
        self.assertGreater(shifts[0], 2000)      # approaching: positive shift
        self.assertLess(shifts[-1], -2000)       # receding
        self.assertTrue(all(a >= b for a, b in zip(shifts, shifts[1:])))   # monotone through the pass

    def test_window_starting_mid_pass(self):
        sat = Satrec.from_lines(ISS_L1, ISS_L2, "ISS")
        obs = Observer(51.5074, -0.1278, 35)
        jd, fr = datetime_to_jd(datetime(2008, 9, 20, 21, 31, 0, tzinfo=timezone.utc))
        p = PassFinder(sat, obs, 10.0).find(jd, fr, 0.1)[0]
        self.assertTrue(p.starts_in_progress)
        self.assertFalse(p.ends_truncated)

    def test_argument_validation(self):
        sat = Satrec.from_lines(ISS_L1, ISS_L2)
        with self.assertRaises(ValueError):
            PassFinder(sat, Observer(0, 0), 95.0)
        with self.assertRaises(ValueError):
            PassFinder(sat, Observer(0, 0), 0.0).find(sat.jdsatepoch, 0.0, 0.0)
        with self.assertRaises(ValueError):
            PassFinder(sat, Observer(0, 0), 0.0).find(sat.jdsatepoch, 0.0, 61.0)

    def test_ground_track(self):
        sat = Satrec.from_lines(ISS_L1, ISS_L2)
        pts = ground_track(sat, sat.jdsatepoch, sat.jdsatepochF, 45, 90, 60)
        self.assertEqual(len(pts), 136)
        # geodetic latitude may exceed the inclination by up to ~0.19 deg (ellipsoid flattening)
        self.assertTrue(all(-51.85 <= p[1] <= 51.85 for p in pts))
        self.assertGreater(max(abs(p[1]) for p in pts), 50.0)
        self.assertTrue(all(340 < p[3] < 375 for p in pts))
        decayed = self.cat.get("SL-14 DEB")
        pts = ground_track(decayed, decayed.jdsatepoch, decayed.jdsatepochF, 0, 600, 60)
        self.assertTrue(0 < len(pts) < 601 // 1)     # stops at decay instead of raising


if __name__ == "__main__":
    unittest.main()
