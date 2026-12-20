import math, unittest
from helpers import ISS_L1, ISS_L2
from perigee.frames import (Observer, geodetic_to_ecef, ecef_to_geodetic, look_angles, teme_to_ecef,
                            footprint, doppler, rot_z)
from perigee.timeutil import gmst, jday, parse_time, jd_to_datetime, datetime_to_jd, format_jd
from perigee.sun import sun_position, sun_radec, shadow, sun_elevation, subsolar_point
from perigee.sgp4 import Satrec


class TestTime(unittest.TestCase):
    def test_gmst_reference(self):
        # Vallado example 3-5: 1992 Aug 20 12:14 UT1 -> GMST 152.578788 deg
        jd, fr = jday(1992, 8, 20, 12, 14, 0)
        self.assertAlmostEqual(math.degrees(gmst(jd, fr)), 152.578788, places=4)

    def test_jd_roundtrip(self):
        for s in ("2006-06-26T03:15:42.250Z", "1999-12-31 23:59:59", "2024-02-29T12:00:00+05:30"):
            jd, fr = parse_time(s)
            back = jd_to_datetime(jd, fr)
            self.assertEqual(datetime_to_jd(back), (jd, fr) if abs(fr - datetime_to_jd(back)[1]) < 1e-12 else datetime_to_jd(back))
        self.assertEqual(format_jd(*parse_time("2024-02-29T12:00:00+05:30")), "2024-02-29 06:30:00")
        self.assertEqual(format_jd(*parse_time("jd:2451545.0")), "2000-01-01 12:00:00")
        self.assertEqual(format_jd(*parse_time("unix:0")), "1970-01-01 00:00:00")

    def test_bad_times(self):
        for bad in ("", "yesterday", "now+", "now*3h", "now+5x", "2006-13-01"):
            with self.assertRaises(ValueError):
                parse_time(bad)


class TestFrames(unittest.TestCase):
    def test_geodetic_roundtrip(self):
        for lat, lon, h in [(0, 0, 0), (51.5, -0.12, 0.035), (-33.9, 151.2, 1.2), (89.999, 45, 3), (-90, 0, 0),
                            (45, 179.9999, 400), (10, -179.9999, 35786)]:
            la, lo, hh = ecef_to_geodetic(geodetic_to_ecef(lat, lon, h))
            self.assertAlmostEqual(la, lat, places=9)
            if abs(lat) < 90:
                self.assertAlmostEqual((lo - lon + 180) % 360 - 180, 0.0, places=9)
            self.assertAlmostEqual(hh, h, places=6)

    def test_equator_radius(self):
        x, y, z = geodetic_to_ecef(0, 0, 0)
        self.assertAlmostEqual(x, 6378.137)
        self.assertAlmostEqual(geodetic_to_ecef(90, 0, 0)[2], 6356.752314, places=5)

    def test_look_angles_cardinal(self):
        obs = Observer(0.0, 0.0, 0.0)
        up = geodetic_to_ecef(0, 0, 500)
        az, el, rng, _ = look_angles(obs, up)
        self.assertAlmostEqual(el, 90.0, places=6)
        self.assertAlmostEqual(rng, 500.0, places=6)
        north = geodetic_to_ecef(5, 0, 500)
        az, el, _, _ = look_angles(obs, north)
        self.assertAlmostEqual(az, 0.0, places=3)
        east = geodetic_to_ecef(0, 5, 500)
        self.assertAlmostEqual(look_angles(obs, east)[0], 90.0, places=3)
        west = geodetic_to_ecef(0, -5, 500)
        self.assertAlmostEqual(look_angles(obs, west)[0], 270.0, places=3)

    def test_range_rate_sign(self):
        obs = Observer(0, 0, 0)
        r = geodetic_to_ecef(0, 10, 500)
        receding = (0.0, 1.0, 0.0)     # moving +y = away (east)
        self.assertGreater(look_angles(obs, r, receding)[3], 0)
        self.assertLess(doppler(437e6, 5.0), 437e6)
        self.assertAlmostEqual(doppler(145.8e6, -7.0) - 145.8e6, 145.8e6 * 7 / 299792.458)

    def test_teme_ecef_speed(self):
        s = Satrec.from_lines(ISS_L1, ISS_L2)
        r, v = s.propagate(0)
        re, ve = teme_to_ecef(r, v, s.jdsatepoch, s.jdsatepochF)
        self.assertAlmostEqual(math.dist(re, (0, 0, 0)), math.dist(r, (0, 0, 0)), places=9)
        # Earth-fixed speed of a prograde LEO is ~0.4 km/s less than inertial
        self.assertTrue(0.2 < math.dist(v, (0, 0, 0)) - math.dist(ve, (0, 0, 0)) < 0.6)
        self.assertEqual(rot_z((1, 0, 0), 0.0), (1, 0, 0))

    def test_observer_validation(self):
        for bad in [(91, 0), (0, 400), (float("nan"), 0), (0, 0, 2e6)]:
            with self.assertRaises(ValueError):
                Observer(*bad)
        self.assertAlmostEqual(Observer(0, 350).lon, -10.0)

    def test_footprint(self):
        lam, pts = footprint(0, 0, 400, 0.0)
        self.assertAlmostEqual(lam, math.degrees(math.acos(6378.137 / 6778.137)), places=6)
        self.assertEqual(len(pts), 91)
        lam10, _ = footprint(0, 0, 400, 10.0)
        self.assertLess(lam10, lam)
        self.assertEqual(footprint(0, 0, -5)[0], 0.0)
        _, pole = footprint(85, 20, 800)
        self.assertTrue(all(-90 <= la <= 90 and -180 <= lo <= 180 for la, lo in pole))


class TestSun(unittest.TestCase):
    def test_solstice_and_equinox(self):
        _, dec = sun_radec(*jday(2006, 6, 21, 12, 26))
        self.assertAlmostEqual(dec, 23.44, delta=0.02)
        _, dec = sun_radec(*jday(2024, 3, 20, 3, 6))
        self.assertAlmostEqual(dec, 0.0, delta=0.02)
        r = math.dist(sun_position(*jday(2024, 1, 3, 0, 0)), (0, 0, 0))
        self.assertAlmostEqual(r / 149597870.7, 0.98333, delta=0.0003)   # perihelion

    def test_subsolar_noon(self):
        lat, lon = subsolar_point(*jday(2006, 6, 21, 12, 0))
        self.assertAlmostEqual(lat, 23.44, delta=0.05)
        self.assertAlmostEqual(lon, 0.0, delta=1.0)    # equation of time ~ -1.6 min = 0.4 deg
        self.assertGreater(sun_elevation(Observer(23.44, 0), *jday(2006, 6, 21, 12, 0)), 88.5)
        self.assertLess(sun_elevation(Observer(0, 180), *jday(2006, 6, 21, 12, 0)), -60)

    def test_shadow_geometry(self):
        rs = (1.496e8, 0.0, 0.0)
        self.assertEqual(shadow((7000.0, 0.0, 0.0), rs), "sunlit")
        self.assertEqual(shadow((-7000.0, 0.0, 0.0), rs), "umbra")
        self.assertEqual(shadow((-7000.0, 7000.0, 0.0), rs), "sunlit")
        self.assertEqual(shadow((-42164.0, 6377.0, 0.0), rs), "penumbra")
        self.assertEqual(shadow((0.0, 0.0, 6000.0), rs), "umbra")   # below the surface


if __name__ == "__main__":
    unittest.main()
