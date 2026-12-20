import json, threading, unittest, urllib.request, urllib.error
from http.server import ThreadingHTTPServer
from helpers import sample_catalog, ISS_L1, ISS_L2
from perigee.server import App, make_handler


class TestServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cat = sample_catalog()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(App(cls.cat)))
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        cls.th = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.th.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def get(self, path, expect=200):
        try:
            with urllib.request.urlopen(self.base + path) as r:
                status, body = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, body = e.code, e.read()
        self.assertEqual(status, expect, body[:300])
        return json.loads(body) if body[:1] in (b"{", b"[") else body

    def send(self, method, path, payload, expect=200, raw=None):
        data = raw if raw is not None else json.dumps(payload).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method,
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req) as r:
                status, body = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, body = e.code, e.read()
        self.assertEqual(status, expect, body[:300])
        return json.loads(body)

    T = 1151280000   # 2006-06-26 00:00 UTC

    def test_static_files(self):
        html = self.get("/")
        self.assertIn(b"<title>Perigee", html)
        self.assertIn(b"drawSky", self.get("/app.js"))
        self.assertEqual(self.get("/../perigee/server.py", 404), b"not found")
        self.assertEqual(self.get("/%2e%2e/perigee/server.py", 404), b"not found")
        self.assertEqual(self.get("/nope.css", 404), b"not found")

    def test_catalog_and_positions(self):
        cat = self.get(f"/api/catalog?t={self.T}")["satellites"]
        self.assertEqual(len(cat), 18)
        cb = next(s for s in cat if s["satnum"] == 28057)
        self.assertEqual(cb["orbit_class"], "LEO")
        self.assertAlmostEqual(cb["epoch_age_days"], -0.79, delta=0.01)
        pos = self.get(f"/api/positions?t={self.T}&lat=51.5&lon=0&alt=0")
        by = {p["satnum"]: p for p in pos["satellites"]}
        self.assertIn("error", by[28350])           # Cosmos 2405 decayed in the model
        self.assertTrue(-90 <= by[28057]["lat"] <= 90 and "el" in by[28057])
        self.assertEqual(len(pos["subsolar"]), 2)

    def test_track_and_passes(self):
        tr = self.get(f"/api/track?sat=28057&t={self.T}&lat=51.5&lon=0&mask=10")
        self.assertGreater(len(tr["track"]), 100)
        self.assertGreater(tr["footprint_deg"], 10)
        ps = self.get(f"/api/passes?sat=CBERS&t={self.T}&lat=51.5&lon=0&days=1&min_el=10&freq=437.5")
        self.assertGreater(len(ps["passes"]), 2)
        self.assertIn("doppler_hz", ps["passes"][0]["track"][0])
        self.assertIsNone(ps["note"])
        sl = self.get(f"/api/passes?sat=29141&t=1150698000&lat=51&lon=0&days=2")
        self.assertIn("decayed", sl["note"])

    def test_bad_parameters(self):
        for path, frag in [
            ("/api/passes?sat=28057&lat=95&lon=0", "latitude"),
            ("/api/passes?sat=28057&lon=0", "missing parameter 'lat'"),
            ("/api/passes?sat=28057&lat=1&lon=abc", "must be a number"),
            ("/api/passes?sat=28057&lat=1&lon=1&days=99", "outside"),
            ("/api/passes?sat=28057&lat=1&lon=1&days=nan", "finite"),
            ("/api/passes?lat=1&lon=1", "missing parameter 'sat'"),
            ("/api/track?sat=MOLNIYA", "ambiguous"),
            ("/api/positions?t=inf", "finite"),
        ]:
            with self.subTest(path=path):
                body = self.get(path, 404 if "ambiguous" in frag else 400)
                self.assertIn(frag, body["error"])
        self.assertIn("unknown endpoint", self.get("/api/nope", 404)["error"])

    def test_import_flow(self):
        r = self.send("POST", "/api/catalog", {"text": "garbage\n1 xx\n"})
        self.assertEqual(r["added"], 0)
        self.assertTrue(r["errors"])
        r = self.send("POST", "/api/catalog", {"text": "ISS\n" + ISS_L1 + "\n" + ISS_L2[:-1] + "0\n"})
        self.assertIn("checksum", r["errors"][0])
        r = self.send("POST", "/api/catalog", {"text": "ISS\n" + ISS_L1 + "\n" + ISS_L2[:-1] + "0\n",
                                               "ignore_checksum": True})
        self.assertEqual(r["kept_newer"] + r["updated"], 1)
        self.assertIn("error", self.send("POST", "/api/catalog", None, 400, raw=b"{not json"))
        self.assertIn("text", self.send("POST", "/api/catalog", {"txt": 1}, 400)["error"])
        self.assertIn("object", self.send("POST", "/api/catalog", [1, 2], 400)["error"])
        # replace with unusable text must not wipe the catalog
        r = self.send("POST", "/api/catalog", {"text": "nothing here", "replace": True})
        self.assertEqual(r["added"], 0)
        self.assertEqual(len(self.get("/api/catalog")["satellites"]), 18)

    def test_sun(self):
        s = self.get(f"/api/sun?t={self.T}")
        self.assertAlmostEqual(s["subsolar"][0], 23.4, delta=0.2)
        self.assertEqual(len(s["terminator"]), 181)


if __name__ == "__main__":
    unittest.main()


class TestConjunctionEndpoint(TestServer):
    def test_conjunctions(self):
        d = self.get(f"/api/conjunctions?sat=28057&t={self.T}&days=2&threshold=500")
        self.assertTrue(d["conjunctions"])
        c = d["conjunctions"][0]
        for k in ("tca_unix", "miss_km", "radial_km", "in_track_km", "cross_track_km", "rel_speed_km_s"):
            self.assertIn(k, c)
        self.assertIn("days", self.get(f"/api/conjunctions?sat=28057&days=99", 400)["error"])
        self.assertIn("threshold", self.get(f"/api/conjunctions?sat=28057&threshold=0", 400)["error"])
