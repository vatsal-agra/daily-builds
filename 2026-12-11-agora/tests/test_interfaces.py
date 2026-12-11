import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from agora.profile import parse_text
from agora.report import build_report
from agora.server import Handler

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EX = os.path.join(ROOT, "examples")


def cli(*args):
    r = subprocess.run([sys.executable, "-m", "agora", *args], cwd=ROOT, capture_output=True, text=True, timeout=120)
    return r.returncode, r.stdout, r.stderr


class CLI(unittest.TestCase):
    def test_commands(self):
        tn = os.path.join(EX, "tennessee.txt")
        code, out, _ = cli("count", tn)
        self.assertEqual(code, 0)
        self.assertIn("3 different winners", out)
        code, out, _ = cli("count", tn, "-m", "irv", "--json")
        self.assertEqual(json.loads(out)["results"]["irv"]["winners"], ["Knoxville"])
        self.assertIn("Smith set", cli("pairwise", tn)[1])
        self.assertIn("Chocolate", cli("stv", os.path.join(EX, "stv_dessert.blt"), "--rule", "meek")[1])
        code, out, _ = cli("audit", os.path.join(EX, "irv_monotonicity.txt"), "-m", "irv", "--fail-on-violation")
        self.assertEqual(code, 1)
        self.assertIn("FAIL", out)
        self.assertIn("ALABAMA PARADOX", cli("apportion", os.path.join(EX, "alabama.txt"), "--seats", "10",
                                             "-m", "hamilton", "--alabama", "5:12")[1])
        self.assertIn("JR NO", cli("committee", os.path.join(EX, "committee.txt"))[1])
        self.assertIn("VSE", cli("simulate", "--trials", "10", "--methods", "irv,score")[1])
        self.assertIn("schulze", cli("methods")[1])
        with tempfile.TemporaryDirectory() as d:
            png = os.path.join(d, "y.png")
            self.assertEqual(cli("yee", "-o", png, "--res", "8", "--scale", "2")[0], 0)
            with open(png, "rb") as f:
                self.assertEqual(f.read(4), b"\x89PNG")
            html = os.path.join(d, "r.html")
            self.assertEqual(cli("report", tn, "-o", html, "--audit", "irv,schulze")[0], 0)
            self.assertIn("Fairness audit", open(html, encoding="utf-8").read())

    def test_errors_exit_2_with_message(self):
        code, _, err = cli("count", "missing.txt")
        self.assertEqual(code, 2)
        self.assertIn("file not found", err)
        code, _, err = cli("count", os.path.join(EX, "tennessee.txt"), "-m", "bogus")
        self.assertEqual(code, 2)
        self.assertIn("unknown method", err)
        code, _, err = cli("apportion", os.path.join(EX, "alabama.txt"), "--seats", "10", "--alabama", "9:3")
        self.assertEqual(code, 2)
        code, _, err = cli("yee", "-c", "A@0.5")
        self.assertEqual(code, 2)


class Server(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def post(self, path, body, raw=None):
        req = urllib.request.Request(self.base + path, data=raw if raw is not None else json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_pages_and_endpoints(self):
        with urllib.request.urlopen(self.base + "/") as r:
            self.assertIn(b"Agora studio", r.read())
        with urllib.request.urlopen(self.base + "/api/examples") as r:
            self.assertTrue(json.loads(r.read())["examples"])
        tn = open(os.path.join(EX, "tennessee.txt")).read()
        s, j = self.post("/api/count", {"text": tn})
        self.assertEqual(s, 200)
        self.assertEqual(j["results"]["irv"]["winners"], ["Knoxville"])
        s, j = self.post("/api/audit", {"text": tn, "method": "irv", "criteria": ["condorcet"]})
        self.assertEqual(j["findings"][0]["status"], "violated")
        s, j = self.post("/api/stv", {"text": open(os.path.join(EX, "stv_dessert.txt")).read(), "seats": 3})
        self.assertEqual(sorted(j["winners"]), ["Chocolate", "Oranges", "Strawberries"])
        s, j = self.post("/api/committee", {"text": open(os.path.join(EX, "committee.txt")).read(), "seats": 3})
        self.assertFalse(j["rules"][0]["axioms"]["JR"]["ok"])
        s, j = self.post("/api/apportion", {"text": "A: 6\nB: 6\nC: 2\n", "seats": 10, "method": "hamilton",
                                            "alabama": True})
        self.assertTrue(j["methods"][0]["alabama"])
        s, j = self.post("/api/yee", {"candidates": [{"name": "A", "x": .3, "y": .5}, {"name": "B", "x": .7, "y": .5}],
                                      "method": "irv", "res": 8})
        self.assertTrue(j["png"].startswith("data:image/png;base64,"))
        s, j = self.post("/api/simulate", {"trials": 5})
        self.assertEqual(s, 200)

    def test_errors(self):
        self.assertEqual(self.post("/api/count", {"text": ""})[0], 400)
        s, j = self.post("/api/count", {"text": "candidates: A\nA > B\n"})
        self.assertEqual(s, 400)
        self.assertIn("line 2", j["error"])
        self.assertEqual(self.post("/api/count", None, raw=b"{nope")[0], 400)
        self.assertEqual(self.post("/api/count", None, raw=b"[1]")[0], 400)
        self.assertEqual(self.post("/api/yee", {"candidates": "x"})[0], 400)
        self.assertEqual(self.post("/api/yee", {"candidates": [], "res": 9999})[0], 400)
        self.assertEqual(self.post("/api/audit", {"text": "A > B\n", "method": "zzz"})[0], 400)
        self.assertEqual(self.post("/api/nope", {})[0], 404)
        import http.client
        c = http.client.HTTPConnection("127.0.0.1", self.httpd.server_address[1], timeout=10)
        c.putrequest("POST", "/api/count")
        c.putheader("Content-Length", "5000000")     # declared too large: refused before reading
        c.endheaders()
        self.assertEqual(c.getresponse().status, 413)
        c.close()


class Report(unittest.TestCase):
    def test_escapes_hostile_names(self):
        p = parse_text("title: <script>alert(1)</script>\ncandidates: <img src, B&B\n3: <img src > B&B\n")
        html = build_report(p, ["plurality"], 100)
        self.assertNotIn("<script>alert", html)
        self.assertNotIn("<img src", html)
        self.assertIn("&lt;script&gt;", html)
        self.assertIn("B&amp;B", html)


if __name__ == "__main__":
    unittest.main()
