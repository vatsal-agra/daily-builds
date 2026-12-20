import json, os, subprocess, sys, unittest
from helpers import ROOT


def run(*args, stdin=None):
    p = subprocess.run([sys.executable, "-m", "perigee", *args], cwd=ROOT, capture_output=True, text=True,
                       input=stdin, timeout=120)
    return p.returncode, p.stdout, p.stderr


class TestCLI(unittest.TestCase):
    def test_info_and_validate(self):
        rc, out, _ = run("info")
        self.assertEqual(rc, 0)
        self.assertIn("MOLNIYA 1-36", out)
        self.assertIn("SDP4", out)
        rc, out, _ = run("info", "--sat", "28057", "--json")
        self.assertEqual(json.loads(out)[0]["orbit_class"], "LEO")
        rc, out, _ = run("validate", "data/snapshot-2006-06.tle", "data/iss-2008.tle")
        self.assertEqual(rc, 0)
        self.assertIn("17 valid, 0 invalid", out)

    def test_propagate_formats(self):
        rc, out, _ = run("propagate", "--sat", "CBERS", "--minutes", "4", "--step", "60", "--format", "csv",
                         "--lat", "51.5", "--lon", "0")
        rows = out.strip().splitlines()
        self.assertEqual(rc, 0)
        self.assertEqual(len(rows), 6)
        self.assertTrue(rows[0].startswith("utc,unix,tsince_min,x,y,z"))
        self.assertIn("range_rate_km_s", rows[0])
        rc, out, _ = run("propagate", "--sat", "XM-3", "--minutes", "60", "--step", "600", "--format", "json")
        d = json.loads(out)
        self.assertEqual(len(d["rows"]), 7)
        self.assertTrue(all(35700 < r["alt_km"] < 35900 for r in d["rows"]))

    def test_passes(self):
        rc, out, _ = run("passes", "--tle", "data/iss-2008.tle", "--sat", "ISS", "--lat", "51.5074", "--lon",
                         "-0.1278", "--alt", "35", "--days", "1", "--freq", "145.8")
        self.assertEqual(rc, 0)
        self.assertIn("2008-09-20 19:53:46", out)     # matches skyfield to < 0.5 s
        self.assertIn("Doppler for a 145.8 MHz", out)
        rc, out, _ = run("passes", "--tle", "data/iss-2008.tle", "--sat", "ISS", "--lat", "51.5", "--lon",
                         "0", "--days", "2", "--json", "--visible-only")
        d = json.loads(out)
        self.assertTrue(d["passes"] and all(p["visibility"] == "visible" for p in d["passes"]))

    def test_look_and_conj(self):
        rc, out, _ = run("look", "--time", "2006-06-26T00:00Z", "--lat", "40.7", "--lon", "-74", "--above")
        self.assertEqual(rc, 0)
        self.assertIn("XM-3", out)
        self.assertNotIn("CBERS", out)     # below the horizon then
        rc, out, _ = run("conj", "--sat", "CBERS", "--days", "3", "--threshold", "500", "--json")
        d = json.loads(out)
        self.assertTrue(d["conjunctions"])
        self.assertIn("stale", {r["status"] for r in d["report"]})

    def test_stdin_and_errors(self):
        with open(os.path.join(ROOT, "data", "iss-2008.tle")) as f:
            tle = f.read()
        rc, out, _ = run("info", "--tle", "-", stdin=tle)
        self.assertEqual(rc, 0)
        self.assertIn("ISS (ZARYA)", out)
        for args, frag in [
            (("passes", "--sat", "NOPE", "--lat", "0", "--lon", "0"), "no satellite matches"),
            (("passes", "--sat", "CBERS"), "observer is required"),
            (("look", "--time", "1800-01-01", "--lat", "0", "--lon", "0"), "between 1957"),
            (("conj", "--sat", "CBERS", "--threshold", "0"), "threshold"),
            (("propagate", "--sat", "CBERS", "--step", "0.001", "--minutes", "1e6"), "output rows"),
            (("info", "--tle", "missing.tle"), "not found"),
        ]:
            with self.subTest(args=args):
                rc, out, err = run(*args)
                self.assertEqual(rc, 2)
                self.assertIn(frag, err)

    def test_verify(self):
        rc, out, _ = run("verify")
        self.assertEqual(rc, 0)
        self.assertIn("PASS", out)


if __name__ == "__main__":
    unittest.main()
