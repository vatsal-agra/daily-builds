"""Regression tests for the defects found in the Phase 3 adversarial review (see REVIEW.md)."""
import json, socket, threading, unittest, urllib.request, urllib.error
from http.server import ThreadingHTTPServer
from helpers import ISS_L1, ISS_L2, with_checksum, sample_catalog
from perigee.tle import parse_tle, TLEError
from perigee.sgp4 import Satrec
from perigee.frames import Observer
from perigee.passes import PassFinder
from perigee.catalog import orbit_class
from perigee.server import App, make_handler
from perigee.timeutil import parse_time, datetime_to_jd
from datetime import datetime, timezone


class TestReviewRegressions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cat = sample_catalog()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(App(cls.cat)))
        cls.port = cls.httpd.server_address[1]
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def req(self, method, path, body=None, expect=None):
        r = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=body, method=method)
        try:
            with urllib.request.urlopen(r, timeout=10) as resp:
                status, data = resp.status, resp.read()
        except urllib.error.HTTPError as e:
            status, data = e.code, e.read()
        if expect is not None:
            self.assertEqual(status, expect, data[:200])
        return json.loads(data)

    def raw(self, payload: bytes) -> bytes:
        with socket.create_connection(("127.0.0.1", self.port), timeout=5) as s:
            s.sendall(payload)
            s.shutdown(socket.SHUT_WR)
            out = b""
            while chunk := s.recv(4096):
                out += chunk
        return out

    # R1: non-finite numbers must not get into the catalog
    def test_r1_nan_and_inf_fields_rejected(self):
        for col0, col1, val in ((52, 63, "        nan"), (52, 63, "        inf")):
            l2 = with_checksum(ISS_L2[:col0] + val + ISS_L2[col1:68])
            with self.assertRaises(TLEError):
                parse_tle(ISS_L1, l2)
        l1 = with_checksum(ISS_L1[:33] + "       inf" + ISS_L1[43:68])
        with self.assertRaises(TLEError):
            parse_tle(l1, ISS_L2)

    # R2: unbounded times must be refused quickly
    def test_r2_time_bounds(self):
        for t in ("1e15", "-1e13", "1e14"):
            r = self.req("GET", f"/api/positions?t={t}", expect=400)
            self.assertIn("between 1957", r["error"])
        self.req("GET", "/api/passes?sat=25544&lat=51&lon=0&t=1e14", expect=400)
        with self.assertRaises(ValueError):
            parse_time("jd:1e12")
        with self.assertRaises(ValueError):
            parse_time("3000-01-01")
        with self.assertRaises(ValueError):
            Satrec(parse_tle(ISS_L1, ISS_L2)).propagate(1e9)

    # R7: a never-setting pass has one visibility window per night
    def test_r7_geo_visibility_windows(self):
        xm = self.cat.get("XM-3")
        jd, fr = datetime_to_jd(datetime(2006, 6, 25, 6, tzinfo=timezone.utc))
        p = PassFinder(xm, Observer(35.0, -85.0), 10.0).find(jd, fr, 3.0)[0]
        self.assertGreaterEqual(len(p.visible_windows), 3)
        ends = [(b.jd + b.fr) for _, b in p.visible_windows]
        starts = [(a.jd + a.fr) for a, _ in p.visible_windows]
        self.assertTrue(all(e < s for e, s in zip(ends, starts[1:])))   # disjoint, ordered
        d = p.to_dict()
        self.assertEqual(len(d["visible_windows"]), len(p.visible_windows))
        self.assertTrue(any(not t["visible"] for t in d["track"]))     # daytime samples are not "visible"

    # R8: malformed Content-Length gets a 400, never a hang
    def test_r8_content_length(self):
        for cl in (b"abc", b"-1"):
            out = self.raw(b"POST /api/catalog HTTP/1.1\r\nHost: x\r\nContent-Length: " + cl +
                           b"\r\nConnection: close\r\n\r\n{}")
            self.assertIn(b" 400 ", out.split(b"\r\n")[0])
            self.assertIn(b"Content-Length", out)

    # R9: decay before the window is dated correctly
    def test_r9_decay_before_window(self):
        r = self.req("GET", "/api/passes?sat=29141&lat=90&lon=0&t=1151366400&days=1", expect=200)
        self.assertIn("already before the search window", r["note"])
        self.assertIn("2006-06-19 13:2", r["note"])

    # R10: GTO vs HEO
    def test_r10_orbit_class(self):
        self.assertEqual(orbit_class(self.cat.get("ARIANE 44L+")), "GTO")
        self.assertEqual(orbit_class(self.cat.get("MOLNIYA 1-36")), "HEO")
        self.assertEqual(orbit_class(self.cat.get("XM-3")), "GEO")
        self.assertEqual(orbit_class(self.cat.get("NAVSTAR")), "MEO")

    # R11: string booleans are not truthy
    def test_r11_strict_booleans(self):
        before = len(self.req("GET", "/api/catalog")["satellites"])
        body = json.dumps({"text": "ISS\n" + ISS_L1 + "\n" + ISS_L2, "replace": "false"}).encode()
        self.req("POST", "/api/catalog", body, expect=200)
        self.assertEqual(len(self.req("GET", "/api/catalog")["satellites"]), before)
        body = json.dumps({"text": "x", "replace": "maybe"}).encode()
        self.assertIn("true or false", self.req("POST", "/api/catalog", body, expect=400)["error"])

    # R12: numbers are catalog numbers; Alpha-5 designators resolve
    def test_r12_lookup(self):
        r = self.req("GET", "/api/passes?sat=0&lat=1&lon=1", expect=404)
        self.assertIn("catalog number 0", r["error"])
        with self.assertRaises(KeyError):
            self.cat.get("1024")        # in COSMOS 1024 DEB's name, but not a catalog number here
        l1 = with_checksum("1 A0001U" + ISS_L1[8:68])
        l2 = with_checksum("2 A0001" + ISS_L2[7:68])
        self.cat.add_tle(parse_tle(l1, l2, "NAMED THING"))
        self.assertEqual(self.cat.get("A0001").satnum, 100001)
        self.assertEqual(self.cat.get("a0001").satnum, 100001)
        self.cat.remove(100001)


if __name__ == "__main__":
    unittest.main()
