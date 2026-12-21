"""Web signal-box panel: a stdlib HTTP server around a live simulator.

A background thread advances the simulation in real time (times a speed factor).
The browser polls ``/api/state`` and posts signaller commands.
"""
from __future__ import annotations

import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .ars import ARS
from .geometry import schematic
from .interlocking import FAULTS, Interlocking
from .layout import LayoutError, load_layout
from .sim import ScenarioError, Simulator, load_scenario
from .tablegen import generate_table

WEB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web")
STATIC = {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js", "/style.css": "style.css"}
CTYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8"}
MAX_BODY = 64 * 1024


class Panel:
    """Holds the live simulator and serialises access to it."""

    def __init__(self, layout_path: str, scenario: str | None = None, ars: bool = False):
        self.layout_path = layout_path
        self.scenario_path = scenario
        self.lock = threading.RLock()
        self.speed = 4.0
        self.paused = False
        self.faults: set[str] = set()
        self.layout = load_layout(layout_path)
        self.table = generate_table(self.layout)
        self.geometry = schematic(self.layout)
        self.verify_job = None
        self._train_seq = 0
        self.reset(ars=ars)

    def reset(self, ars: bool | None = None):
        with self.lock:
            had_ars = self.sim.ars is not None if hasattr(self, "sim") else False
            ixl = Interlocking(self.table, self.faults)
            self.sim = Simulator(ixl)
            if self.scenario_path:
                with open(self.scenario_path, encoding="utf-8") as fh:
                    load_scenario(self.sim, fh.read())
            use_ars = had_ars if ars is None else ars
            if use_ars and self.sim.ars is None:
                self.sim.ars = ARS(self.table)

    def tick(self, wall_dt: float):
        with self.lock:
            if self.paused:
                return
            self._carry = getattr(self, "_carry", 0.0) + wall_dt * self.speed
            n = 0
            while self._carry >= self.sim.dt and n < 400:
                self.sim.step()
                self._carry -= self.sim.dt
                n += 1
            if n == 400:
                self._carry = 0.0

    # ---- API ---------------------------------------------------------------------------
    def layout_payload(self) -> dict:
        return {
            "layout": self.layout.to_dict(),
            "table": self.table.to_dict(),
            "geometry": self.geometry,
            "faults": FAULTS,
            "boundaries_in": [b for b in self.layout.boundaries.values() if self.layout.can_enter(b)],
            "destinations": [b for b in self.layout.boundaries.values() if self.layout.can_exit(b)]
            + [f"{e}.{x}" for e, x in sorted(self.layout.buffers)],
        }

    def state(self) -> dict:
        with self.lock:
            snap = self.sim.snapshot()
            snap["speed"] = self.speed
            snap["paused"] = self.paused
            snap["faults"] = sorted(self.faults)
            snap["covered"] = {tr.name: self.sim.covered(tr) for tr in self.sim.trains.values()}
            snap["verify"] = self.verify_job
            return snap

    def command(self, path: str, body: dict) -> tuple[int, dict]:
        with self.lock:
            sim, ixl = self.sim, self.sim.ixl
            if path == "/api/route":
                rid = str(body.get("route", ""))
                res = ixl.request(rid)
                if not res:
                    sim.log(f"REFUSED set {rid}: {res.reason}")
                return 200, {"ok": res.ok, "reason": res.reason}
            if path == "/api/cancel":
                rid = str(body.get("route", ""))
                res = ixl.cancel(rid)
                if not res:
                    sim.log(f"REFUSED cancel {rid}: {res.reason}")
                return 200, {"ok": res.ok, "reason": res.reason}
            if path == "/api/points":
                res = ixl.move_points(str(body.get("points", "")), str(body.get("pos", "")))
                if not res:
                    sim.log(f"REFUSED points: {res.reason}")
                return 200, {"ok": res.ok, "reason": res.reason}
            if path == "/api/train":
                origin = str(body.get("origin", ""))
                dest = body.get("dest") or None
                # railway-style headcodes: 1A01, 1A02, ...
                self._train_seq += 1
                name = str(body.get("name") or f"1A{self._train_seq:02d}")
                while name in sim.trains:
                    self._train_seq += 1
                    name = f"1A{self._train_seq:02d}"
                try:
                    length = float(body.get("length", 120))
                    speed = float(body.get("speed", 25))
                    tr = sim.add_train(name, origin, dest, length=length, vmax=speed, depart=sim.t)
                except (TypeError, ValueError) as exc:
                    return 200, {"ok": False, "reason": str(exc)}
                return 200, {"ok": True, "reason": f"train {tr.name} waiting at {origin}"}
            if path == "/api/reverse":
                ok, why = sim.reverse(str(body.get("train", "")), body.get("dest") or None)
                return 200, {"ok": ok, "reason": why}
            if path == "/api/ars":
                on = bool(body.get("on"))
                sim.ars = ARS(self.table) if on else None
                sim.log(f"ARS switched {'on' if on else 'off'}")
                return 200, {"ok": True, "reason": ""}
            if path == "/api/speed":
                try:
                    sp = float(body.get("speed", 1))
                except (TypeError, ValueError):
                    return 200, {"ok": False, "reason": "speed must be a number"}
                if not (0.25 <= sp <= 64):
                    return 200, {"ok": False, "reason": "speed must be between 0.25 and 64"}
                self.speed = sp
                return 200, {"ok": True, "reason": ""}
            if path == "/api/pause":
                self.paused = bool(body.get("paused"))
                return 200, {"ok": True, "reason": ""}
            if path == "/api/fault":
                f = str(body.get("fault", ""))
                if f not in FAULTS:
                    return 200, {"ok": False, "reason": f"unknown fault '{f}'"}
                if body.get("on"):
                    self.faults.add(f)
                else:
                    self.faults.discard(f)
                self.reset()
                self.sim.log(f"interlocking reset with faults: {', '.join(sorted(self.faults)) or 'none'}")
                return 200, {"ok": True, "reason": ""}
            if path == "/api/reset":
                self.reset()
                return 200, {"ok": True, "reason": ""}
            if path == "/api/verify":
                return self._start_verify(body)
        return 404, {"ok": False, "reason": f"unknown endpoint {path}"}

    def _start_verify(self, body):
        from .verify import verify

        if self.verify_job and self.verify_job.get("running"):
            return 200, {"ok": False, "reason": "a verification is already running"}
        try:
            trains = int(body.get("trains", 2))
        except (TypeError, ValueError):
            return 200, {"ok": False, "reason": "trains must be an integer"}
        if not 0 <= trains <= 3:
            return 200, {"ok": False, "reason": "trains must be 0 to 3 from the panel"}
        faults = sorted(self.faults)
        self.verify_job = {"running": True, "trains": trains, "faults": faults}

        def run():
            try:
                res = verify(self.table, trains, faults, max_states=200_000)
                out = res.to_dict()
                out["summary"] = res.summary()
            except Exception as exc:  # noqa: BLE001 - reported to the panel
                out = {"error": str(exc)}
            with self.lock:
                self.verify_job = {"running": False, "trains": trains, "faults": faults, "result": out}

        threading.Thread(target=run, daemon=True).start()
        return 200, {"ok": True, "reason": "verification started"}


def make_handler(panel: Panel):
    class Handler(BaseHTTPRequestHandler):
        server_version = "Signalbox/1.0"

        def log_message(self, fmt, *args):  # quiet
            pass

        def _send(self, code: int, payload, ctype="application/json"):
            data = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            path = self.path.split("?", 1)[0]
            if path in STATIC:
                fn = os.path.join(WEB, STATIC[path])
                with open(fn, "rb") as fh:
                    self._send(200, fh.read(), CTYPES[os.path.splitext(fn)[1]])
            elif path == "/api/layout":
                self._send(200, panel.layout_payload())
            elif path == "/api/state":
                self._send(200, panel.state())
            else:
                self._send(404, {"ok": False, "reason": "not found"})

        def do_POST(self):
            path = self.path.split("?", 1)[0]
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = -1
            if n < 0 or n > MAX_BODY:
                self._send(413, {"ok": False, "reason": "bad request body size"})
                return
            raw = self.rfile.read(n) if n else b"{}"
            try:
                body = json.loads(raw or b"{}")
                if not isinstance(body, dict):
                    raise ValueError
            except ValueError:
                self._send(400, {"ok": False, "reason": "body must be a JSON object"})
                return
            code, out = panel.command(path, body)
            self._send(code, out)

    return Handler


def serve(layout_path: str, host: str = "127.0.0.1", port: int = 8765, scenario: str | None = None,
          ars: bool = False, block: bool = True):
    try:
        panel = Panel(layout_path, scenario, ars)
    except OSError as exc:
        raise ScenarioError(f"cannot read scenario: {exc}") from None
    try:
        httpd = ThreadingHTTPServer((host, port), make_handler(panel))
    except OSError as exc:
        raise ScenarioError(f"cannot listen on {host}:{port}: {exc.strerror}") from None
    stop = threading.Event()

    def loop():
        last = time.time()
        while not stop.is_set():
            time.sleep(0.05)
            now = time.time()
            panel.tick(now - last)
            last = now

    threading.Thread(target=loop, daemon=True).start()
    if not block:
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        return httpd, panel, stop
    print(f"Signalbox panel for {panel.layout.name}: http://{host}:{httpd.server_address[1]}/  (Ctrl-C to stop)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        httpd.server_close()
    return None


__all__ = ["serve", "Panel", "LayoutError"]
