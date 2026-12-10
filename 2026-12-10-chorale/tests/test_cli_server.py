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

from helpers import ROOT, example
from chorale.export import read_midi_notes
from chorale.server import Handler


def run(*args, stdin=None):
    p = subprocess.run([sys.executable, "-m", "chorale", *args], cwd=ROOT, input=stdin,
                       capture_output=True, text=True, timeout=120)
    return p.returncode, p.stdout, p.stderr


class TestCLI(unittest.TestCase):
    def test_harmonize_with_outputs(self):
        with tempfile.TemporaryDirectory() as d:
            svg, mid, xml, out = (os.path.join(d, n) for n in ("a.svg", "a.mid", "a.musicxml", "a.txt"))
            code, so, se = run("harmonize", "examples/old_hundredth.txt", "--svg", svg, "--midi", mid,
                               "--xml", xml, "--out", out, "--explain")
            self.assertEqual(code, 0, se)
            self.assertIn("R: I", so)
            self.assertIn("per-chord cost breakdown", so)
            self.assertIn("'errors': 0", so)
            for f in (svg, mid, xml, out):
                self.assertGreater(os.path.getsize(f), 100)
            with open(mid, "rb") as f:
                self.assertEqual(len(read_midi_notes(f.read())), 5)
            # the written SATB file grades clean
            code, so, _ = run("check", out)
            self.assertEqual(code, 0, so)
            self.assertIn("no voice-leading problems", so)

    def test_harmonize_json_and_k(self):
        code, so, _ = run("harmonize", "examples/ode_to_joy.txt", "--json", "-k", "2", "--explain")
        self.assertEqual(code, 0)
        data = json.loads(so)
        self.assertEqual(len(data), 2)
        self.assertEqual(data[0]["summary"]["errors"], 0)
        self.assertIn("explain", data[0])

    def test_stdin_and_melody_issue_label(self):
        code, so, _ = run("harmonize", "-", stdin="key: C major\nS: E4 F4 B4 C5\n")
        self.assertEqual(code, 0)
        self.assertIn("(in the given melody)", so)

    def test_check_exit_codes(self):
        code, so, _ = run("check", "examples/student_exercise.txt")
        self.assertEqual(code, 1)
        self.assertIn("errors: 9", so)
        code, so, _ = run("check", "examples/student_exercise.txt", "--json")
        self.assertEqual(json.loads(so)["summary"]["errors"], 9)

    def test_figured_counterpoint_render_rules(self):
        code, so, se = run("figured", "examples/figured_bass.txt")
        self.assertEqual(code, 0, se)
        self.assertIn("'errors': 0", so)
        code, so, _ = run("counterpoint", "examples/cantus_dorian.txt", "--below")
        self.assertEqual(code, 0)
        self.assertIn("0 errors", so)
        code, so, _ = run("counterpoint", "-", stdin="key: D minor\nCF: D4:w F4:w E4:w D4:w\nCP: A4:w A4:w C5:w D5:w\n")
        self.assertEqual(code, 1)
        self.assertIn("REPEATED", so)
        with tempfile.TemporaryDirectory() as d:
            code, _, se = run("render", "examples/student_exercise.txt", "--svg", os.path.join(d, "x.svg"))
            self.assertEqual(code, 0, se)
        code, so, _ = run("rules")
        self.assertIn("PARALLEL_FIFTHS", so)
        self.assertIn("UNRECOVERED_LEAP", so)

    def test_errors_are_one_line_messages(self):
        cases = [
            (("harmonize", "nope.txt"), "no such file"),
            (("harmonize", "examples"), "is a directory"),
            (("harmonize", "examples/ode_to_joy.txt", "--svg", "/nonexistent/x.svg"), "cannot write output"),
            (("harmonize", "-"), "missing 'key:'"),
            (("check", "examples/ode_to_joy.txt"), "needs a four-part file"),
            (("harmonize", "examples/ode_to_joy.txt", "-k", "0"), "-k must be"),
            (("figured", "examples/ode_to_joy.txt"), "no B: line"),
        ]
        for args, msg in cases:
            with self.subTest(args=args):
                code, so, se = run(*args, stdin="")
                self.assertNotEqual(code, 0)
                self.assertIn(msg, se + so)
                self.assertNotIn("Traceback", se)


class TestServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def post(self, path, body):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_index_and_examples(self):
        html = urllib.request.urlopen(self.base + "/").read().decode()
        self.assertIn("Chorale Studio", html)
        ex = json.loads(urllib.request.urlopen(self.base + "/api/examples").read())
        self.assertEqual({e["mode"] for e in ex}, {"harmonize", "check", "figured", "counterpoint"})

    def test_all_modes(self):
        s, d = self.post("/api/harmonize", {"text": example("ode_to_joy.txt"), "k": 2})
        self.assertEqual(s, 200)
        self.assertEqual(len(d["results"]), 2)
        r = d["results"][0]
        self.assertTrue(r["svg"].startswith("<svg"))
        self.assertEqual(r["summary"]["errors"], 0)
        self.assertEqual(len(r["events"]), 4 * 30)            # 30 melody notes x 4 voices
        self.assertIn("explain", r)
        s, d = self.post("/api/check", {"text": example("student_exercise.txt")})
        self.assertEqual((s, d["results"][0]["summary"]["errors"]), (200, 9))
        s, d = self.post("/api/figured", {"text": example("figured_bass.txt")})
        self.assertEqual((s, d["results"][0]["summary"]["errors"]), (200, 0))
        s, d = self.post("/api/counterpoint", {"text": example("cantus_dorian.txt"), "below": True})
        self.assertEqual(s, 200)
        self.assertIn("CP:", d["results"][0]["text"])

    def test_error_statuses(self):
        self.assertEqual(self.post("/api/harmonize", {"text": "key: C major\nS: C4 X"})[0], 400)
        self.assertEqual(self.post("/api/harmonize", {"text": ""})[0], 400)
        self.assertEqual(self.post("/api/check", [1, 2])[0], 400)
        self.assertEqual(self.post("/api/check", b"{not json")[0], 400)
        self.assertEqual(self.post("/api/nope", {"text": "x"})[0], 404)
        self.assertEqual(self.post("/api/harmonize", {"text": "x" * 300_000})[0], 413)
        s, d = self.post("/api/harmonize", {"text": "key: C major\nS: C4 B3"})
        self.assertEqual(s, 400)
        self.assertIn("soprano range", d["error"])


if __name__ == "__main__":
    unittest.main()
