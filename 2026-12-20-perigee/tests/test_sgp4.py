import io, contextlib, math, threading, unittest
from helpers import ISS_L1, ISS_L2, synth, sample_catalog
from perigee.sgp4 import Satrec, SGP4Error
from perigee.tle import parse_tle
from perigee import verify


class TestVerificationSet(unittest.TestCase):
    """The official Vallado et al. (2006) SGP4 verification vectors."""

    def test_every_vector_within_a_millimetre(self):
        worst = 0.0
        n = 0
        for l1, l2, (a, b, c), satnum, rows in verify.load_cases():
            sat = Satrec(parse_tle(l1, l2, verify_checksum=False, allow_trailing=True))
            for t, r, v in rows:
                if satnum == 33334:       # placeholder row: this case errors at t=0
                    continue
                rr, vv = sat.propagate(t)
                dr = max(abs(x - y) for x, y in zip(rr, r))
                dv = max(abs(x - y) for x, y in zip(vv, v))
                worst = max(worst, dr)
                n += 1
                self.assertLess(dr, 1e-6, f"{satnum} t={t}: position off by {dr * 1e6:.3f} mm")
                self.assertLess(dv, 1e-8, f"{satnum} t={t}: velocity off by {dv * 1e6:.3f} mm/s")
        self.assertEqual(n, 666)
        self.assertLess(worst, 2e-7)

    def test_error_codes_match_reference(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            ok = verify.run_verification()
        self.assertTrue(ok, buf.getvalue())
        self.assertIn("[1, 1, 6, 6, 4, 3, 6]", buf.getvalue())

    def test_deep_space_and_resonance_branches_covered(self):
        kinds = set()
        for l1, l2, *_ in verify.load_cases():
            s = Satrec(parse_tle(l1, l2, verify_checksum=False, allow_trailing=True))
            kinds.add((s.method, s.irez, s.isimp))
        self.assertIn(("n", 0, 0), kinds)   # full drag model
        self.assertIn(("n", 0, 1), kinds)   # simplified drag (perigee < 220 km)
        self.assertIn(("d", 0, 1), kinds)   # deep space, non-resonant
        self.assertIn(("d", 1, 1), kinds)   # 24 h synchronous resonance
        self.assertIn(("d", 2, 1), kinds)   # 12 h Molniya resonance


class TestPropagator(unittest.TestCase):
    def test_orbit_sanity_iss(self):
        s = Satrec.from_lines(ISS_L1, ISS_L2, "ISS")
        self.assertEqual(s.method, "n")
        for t in range(0, 1440, 37):
            r, v = s.propagate(t)
            rmag = math.sqrt(sum(c * c for c in r))
            vmag = math.sqrt(sum(c * c for c in v))
            self.assertTrue(6700 < rmag < 6750, rmag)
            self.assertTrue(7.6 < vmag < 7.75, vmag)
            # vis-viva consistency for a near-circular orbit
            self.assertAlmostEqual(vmag, math.sqrt(398600.8 / rmag), delta=0.02)

    def test_backward_equals_forward_restart(self):
        """Deep-space integrator gives identical answers regardless of call order."""
        cat = sample_catalog()
        s = cat.get("MOLNIYA 1-83")
        ref = Satrec(s.tle)
        times = [5000, -3000, 12000, 700, -10, 0, 2880, 1e4]
        expected = {t: ref.propagate(t)[0] for t in sorted(times)}
        for t in times:
            self.assertEqual(s.propagate(t)[0], expected[t])

    def test_thread_safe_deep_space(self):
        cat = sample_catalog()
        s = cat.get("MOLNIYA 2-14")
        times = [k * 997.0 - 20000 for k in range(41)]
        ref = {t: Satrec(s.tle).propagate(t)[0] for t in times}
        bad = []

        def work(off):
            for k in range(len(times) * 3):
                t = times[(k * 7 + off) % len(times)]
                if s.propagate(t)[0] != ref[t]:
                    bad.append(t)
        ths = [threading.Thread(target=work, args=(i,)) for i in range(6)]
        [th.start() for th in ths]
        [th.join() for th in ths]
        self.assertEqual(bad, [])

    def test_decay_beyond_drag_polynomial_is_an_error(self):
        s = sample_catalog().get("SL-14 DEB")
        with self.assertRaises(SGP4Error) as cm:
            s.propagate(3000.0)          # tempa < 0 here; the raw model returns a 2-million-km orbit
        self.assertEqual(cm.exception.code, 6)
        with self.assertRaises(SGP4Error):
            s.propagate(440.0)

    def test_non_finite_time_rejected(self):
        s = Satrec.from_lines(ISS_L1, ISS_L2)
        for bad in (float("nan"), float("inf")):
            with self.assertRaises(ValueError):
                s.propagate(bad)

    def test_julian_date_interface(self):
        s = Satrec.from_lines(ISS_L1, ISS_L2)
        r0, _ = s.propagate(90.0)
        r1, _ = s.at(s.jdsatepoch, s.jdsatepochF + 90.0 / 1440.0)
        self.assertLess(max(abs(a - b) for a, b in zip(r0, r1)), 1e-6)

    def test_orbit_properties(self):
        s = Satrec.from_lines(ISS_L1, ISS_L2)
        self.assertAlmostEqual(s.period_minutes, 91.6, delta=0.2)
        self.assertTrue(330 < s.perigee_km < 360)
        self.assertTrue(340 < s.apogee_km < 370)
        geo = synth(90010, 0.05, n=1.0027, ecc="0002000")
        self.assertTrue(geo.deep_space)
        self.assertEqual(geo.irez, 1)


if __name__ == "__main__":
    unittest.main()
