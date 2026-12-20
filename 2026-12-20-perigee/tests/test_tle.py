import unittest
from helpers import ISS_L1, ISS_L2, with_checksum
from perigee.tle import (parse_tle, parse_catalog, checksum, parse_implied, parse_satnum, format_satnum,
                         TLEError)


class TestTLE(unittest.TestCase):
    def test_iss_fields(self):
        t = parse_tle(ISS_L1, ISS_L2, "ISS (ZARYA)")
        self.assertEqual(t.satnum, 25544)
        self.assertEqual(t.intldesg, "98067A")
        self.assertEqual(t.epoch_year, 2008)
        self.assertAlmostEqual(t.epoch_days, 264.51782528)
        self.assertAlmostEqual(t.ndot, -0.00002182)
        self.assertAlmostEqual(t.bstar, -0.11606e-4)
        self.assertAlmostEqual(t.inclination, 51.6416)
        self.assertAlmostEqual(t.eccentricity, 0.0006703)
        self.assertAlmostEqual(t.mean_motion, 15.72125391)
        self.assertEqual(t.rev_number, 56353)
        # 2008 day 264.51782528 = 2008-09-20 12:25:40.104 UTC = JD 2454730.0178
        self.assertAlmostEqual(t.jd_epoch + t.jd_epoch_frac, 2454730.01782528, places=8)

    def test_checksum(self):
        self.assertEqual(checksum(ISS_L1), 7)
        self.assertEqual(checksum(ISS_L2), 7)
        bad = ISS_L1[:-1] + "8"
        with self.assertRaises(TLEError) as cm:
            parse_tle(bad, ISS_L2)
        self.assertEqual(cm.exception.line, 1)
        self.assertEqual(cm.exception.columns, (69, 69))
        self.assertIn("computed 7", str(cm.exception))
        parse_tle(bad, ISS_L2, verify_checksum=False)  # lenient mode accepts it

    def test_implied_fields(self):
        self.assertAlmostEqual(parse_implied(" 13844-3"), 0.13844e-3)
        self.assertAlmostEqual(parse_implied("-11606-4"), -0.11606e-4)
        self.assertEqual(parse_implied(" 00000+0"), 0.0)
        self.assertEqual(parse_implied("00000-0"), 0.0)
        self.assertAlmostEqual(parse_implied(" 12345 0"), 0.12345)
        self.assertEqual(parse_implied("        "), 0.0)
        with self.assertRaises(ValueError):
            parse_implied(" 1.234-3")

    def test_alpha5(self):
        self.assertEqual(parse_satnum("A0001"), 100001)
        self.assertEqual(parse_satnum("Z9999"), 339999)
        self.assertEqual(parse_satnum("J0000"), 180000)   # I is skipped
        self.assertEqual(format_satnum(100001), "A0001")
        self.assertEqual(format_satnum(25544), "25544")
        for bad in ("I0001", "O1234", "A12", "12a45"):
            with self.assertRaises(ValueError):
                parse_satnum(bad)
        l1 = with_checksum("1 A0001U" + ISS_L1[8:68])
        l2 = with_checksum("2 A0001" + ISS_L2[7:68])
        self.assertEqual(parse_tle(l1, l2).satnum, 100001)

    def test_errors_locate_field(self):
        cases = [
            (ISS_L1[:30], ISS_L2, "too short"),
            (ISS_L1, ISS_L2 + "X", "too long"),
            ("3" + ISS_L1[1:], ISS_L2, "must start with '1'"),
            (ISS_L1, with_checksum(ISS_L2[:2] + "25545" + ISS_L2[7:68]), "does not match"),
            (ISS_L1, with_checksum(ISS_L2[:8] + "191.0000" + ISS_L2[16:68]), "inclination"),
            (ISS_L1, with_checksum(ISS_L2[:26] + "00a6703" + ISS_L2[33:68]), "eccentricity"),
            (ISS_L1, with_checksum(ISS_L2[:52] + " 0.00000000" + ISS_L2[63:68]), "mean motion"),
            (with_checksum(ISS_L1[:20] + "400.51782528" + ISS_L1[32:68]), ISS_L2, "epoch day"),
            (with_checksum(ISS_L1[:53] + "-1160x-4" + ISS_L1[61:68]), ISS_L2, "B*"),
            (ISS_L1.replace(" ", "\t", 1), ISS_L2, "tab"),
        ]
        for l1, l2, frag in cases:
            with self.subTest(frag=frag):
                with self.assertRaises(TLEError) as cm:
                    parse_tle(l1, l2)
                self.assertIn(frag.lower(), str(cm.exception).lower())

    def test_epoch_year_pivot(self):
        l1 = with_checksum(ISS_L1[:18] + "57" + ISS_L1[20:68])
        self.assertEqual(parse_tle(l1, ISS_L2).epoch_year, 1957)
        l1 = with_checksum(ISS_L1[:18] + "56" + ISS_L1[20:68])
        self.assertEqual(parse_tle(l1, ISS_L2).epoch_year, 2056)

    def test_catalog_mixed_formats(self):
        text = "\n".join([
            "# comment", "", "0 ISS (ZARYA)", ISS_L1, ISS_L2,     # Space-Track 3LE title line
            ISS_L1.replace("25544", "25545", 1), ISS_L2,         # bad: checksum + mismatched number
            "LONELY", "2 99999 orphan",                          # orphan line 2
            "PLAIN NAME", with_checksum("1 00005U" + ISS_L1[8:68]), with_checksum("2 00005" + ISS_L2[7:68]),
        ])
        tles, errors = parse_catalog(text)
        self.assertEqual([t.name for t in tles], ["ISS (ZARYA)", "PLAIN NAME"])
        self.assertEqual(len(errors), 2)
        self.assertIn("input line 6", str(errors[0]))
        self.assertIn("without its partner", str(errors[1]))

    def test_crlf_and_trailing_spaces(self):
        tles, errors = parse_catalog("ISS\r\n" + ISS_L1 + "   \r\n" + ISS_L2 + "\r\n")
        self.assertEqual(len(tles), 1)
        self.assertEqual(errors, [])


if __name__ == "__main__":
    unittest.main()
