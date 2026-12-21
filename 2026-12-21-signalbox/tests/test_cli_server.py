import json
import subprocess
import sys
import urllib.request

from conftest import ROOT
from helpers import ex, fx


def cli(*args):
    p = subprocess.run([sys.executable, "-m", "signalbox", *args], cwd=ROOT, capture_output=True, text=True, timeout=300)
    return p.returncode, p.stdout, p.stderr


def test_cli_commands():
    assert cli("check", ex("ashby.sbx"))[0] == 0
    rc, out, _ = cli("table", ex("kelby.sbx"), "--format", "json")
    assert rc == 0 and len(json.loads(out)["routes"]) == 8
    rc, out, _ = cli("run", ex("ashby.sbx"), ex("ashby_cross.scn"), "--quiet")
    assert rc == 0 and "no accidents" in out
    rc, out, _ = cli("run", ex("ashby.sbx"), ex("ashby_approach.scn"), "--fault", "no_approach_lock")
    assert rc == 1 and "DERAILMENT" in out
    rc, out, _ = cli("verify", ex("ashby.sbx"), "--fault", "early_release", "--physical")
    assert rc == 1 and "UNSAFE" in out
    rc, out, _ = cli("verify", ex("ashby.sbx"), "--max-states", "100")
    assert rc == 3 and "bounded" in out
    rc, out, _ = cli("audit", ex("kelby.sbx"), ex("kelby_hand.csv"))
    assert rc == 1 and "COLLISION" in out


def test_cli_errors_are_clean():
    for args in [("check", "/nonexistent.sbx"), ("run", ex("ashby.sbx"), "/nonexistent.scn"),
                 ("run", ex("ashby.sbx"), ex("ashby_cross.scn"), "--seconds", "nan"),
                 ("audit", ex("ashby.sbx"), ex("ashby.sbx"))]:
        rc, out, err = cli(*args)
        assert rc == 2 and "Traceback" not in err, (args, err)
    rc, _, err = cli("verify", ex("ashby.sbx"), "--trains", "-1")
    assert rc == 2 and "Traceback" not in err


def _post(base, path, body):
    req = urllib.request.Request(base + path, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    return json.loads(urllib.request.urlopen(req).read())


def test_server_api():
    from signalbox.server import serve
    httpd, panel, stop = serve(ex("ashby.sbx"), port=0, block=False)
    base = f"http://127.0.0.1:{httpd.server_address[1]}"
    try:
        lay = json.loads(urllib.request.urlopen(base + "/api/layout").read())
        assert lay["layout"]["name"] == "Ashby Loop" and "T1.a" in lay["geometry"]["ends"]
        html = urllib.request.urlopen(base + "/").read().decode()
        assert "<svg id=\"panel\"" in html
        assert _post(base, "/api/route", {"route": "S1-S2"})["ok"]
        r = _post(base, "/api/route", {"route": "S4-S5"})
        assert not r["ok"] and "S1-S2" in r["reason"]
        assert _post(base, "/api/train", {"origin": "WEST", "dest": "EAST", "length": 100, "speed": 20})["ok"]
        assert not _post(base, "/api/train", {"origin": "WEST", "length": -5})["ok"]
        assert not _post(base, "/api/speed", {"speed": 1000})["ok"]
        assert not _post(base, "/api/fault", {"fault": "bogus", "on": True})["ok"]
        st = json.loads(urllib.request.urlopen(base + "/api/state").read())
        assert "S1-S2" in st["interlocking"]["routes"] and st["trains"][0]["name"] == "1A01"
        assert _post(base, "/api/verify", {"trains": 1})["ok"]
        req = urllib.request.Request(base + "/api/route", data=b"[1,2]")
        try:
            urllib.request.urlopen(req)
            raise AssertionError("expected 400")
        except urllib.error.HTTPError as e:
            assert e.code == 400
    finally:
        stop.set()
        httpd.shutdown()
