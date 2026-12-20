"""Local web server: JSON API over the catalog + the static mission-control UI."""

from __future__ import annotations

import json
import math
import os
import threading
import time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

from .catalog import Catalog
from .frames import Observer, footprint
from .passes import state, ground_track, PassFinder
from .sgp4 import SGP4Error
from .sun import terminator, subsolar_point
from .timeutil import unix_to_jd, check_unix_range

WEB_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web")
MAX_BODY = 2_000_000
STATIC_TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                ".css": "text/css; charset=utf-8", ".json": "application/json",
                ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon"}


class ApiError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


def _float(q, key, default=None, lo=None, hi=None):
    if key not in q or q[key][0] == "":
        if default is None:
            raise ApiError(f"missing parameter '{key}'")
        return default
    try:
        v = float(q[key][0])
    except ValueError:
        raise ApiError(f"parameter '{key}' must be a number, got {q[key][0]!r}") from None
    if not math.isfinite(v):
        raise ApiError(f"parameter '{key}' must be finite")
    if (lo is not None and v < lo) or (hi is not None and v > hi):
        raise ApiError(f"parameter '{key}'={v:g} is outside {lo:g}..{hi:g}")
    return v


def _time(q):
    t = _float(q, "t", time.time())
    try:
        return check_unix_range(t, "parameter 't'")
    except ValueError as e:
        raise ApiError(str(e)) from None


def _bool(body, key):
    v = body.get(key, False)
    if isinstance(v, bool):
        return v
    if v in (0, 1, None):
        return bool(v)
    if isinstance(v, str) and v.lower() in ("true", "false", "1", "0", ""):
        return v.lower() in ("true", "1")
    raise ApiError(f"'{key}' must be true or false, got {v!r}")


def _observer(q, required=True):
    if "lat" not in q and not required:
        return None
    try:
        return Observer(_float(q, "lat"), _float(q, "lon"), _float(q, "alt", 0.0),
                        q.get("name", [""])[0])
    except ValueError as e:
        raise ApiError(str(e)) from None


def _clean(x):
    """JSON-safe: round floats, drop tuples to lists."""
    if isinstance(x, float):
        return round(x, 6) if math.isfinite(x) else None
    if isinstance(x, (list, tuple)):
        return [_clean(v) for v in x]
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items()}
    return x


class App:
    def __init__(self, catalog: Catalog):
        self.catalog = catalog
        self.lock = threading.Lock()

    def _sat(self, q):
        if "sat" not in q:
            raise ApiError("missing parameter 'sat'")
        try:
            return self.catalog.get(q["sat"][0])
        except KeyError as e:
            raise ApiError(str(e.args[0]), 404) from None

    # GET /api/catalog
    def catalog_list(self, q):
        now = _time(q)
        return {"satellites": [self.catalog.summary(s, now) for s in self.catalog]}

    # POST /api/catalog  {text, replace}
    def catalog_load(self, body):
        text = body.get("text")
        if not isinstance(text, str):
            raise ApiError("body must be JSON with a 'text' field containing TLEs")
        with self.lock:
            res = self.catalog.load_text(text, replace=_bool(body, "replace"),
                                         verify_checksum=not _bool(body, "ignore_checksum"))
        return res

    # DELETE /api/catalog?sat=N
    def catalog_remove(self, q):
        sat = self._sat(q)
        with self.lock:
            self.catalog.remove(sat.satnum)
        return {"removed": sat.satnum}

    # GET /api/positions?t=&lat=&lon=&alt=
    def positions(self, q):
        t = _time(q)
        jd, fr = unix_to_jd(t)
        obs = _observer(q, required=False)
        out = []
        for s in self.catalog:
            item = {"satnum": s.satnum, "name": s.name}
            try:
                st = state(s, jd, fr, obs)
                item.update({k: st[k] for k in ("lat", "lon", "alt_km", "speed_km_s", "illumination")})
                if obs:
                    item.update(az=st["az"], el=st["el"], range_km=st["range_km"],
                                range_rate_km_s=st["range_rate_km_s"])
            except SGP4Error as e:
                item["error"] = str(e)
            if any(isinstance(v, float) and not math.isfinite(v) for v in item.values()):
                item = {"satnum": s.satnum, "name": s.name, "error": "propagation produced non-finite values"}
            out.append(item)
        sub = subsolar_point(jd, fr)
        return {"t": t, "subsolar": sub, "satellites": out}

    # GET /api/track?sat=&t=&lat..&mask=
    def track(self, q):
        s = self._sat(q)
        t = _time(q)
        jd, fr = unix_to_jd(t)
        obs = _observer(q, required=False)
        period = s.period_minutes
        before = min(period * 0.5, 720.0)
        after = min(period * 1.5, 1440.0)
        step = max(15.0, min(300.0, period * 60.0 / 200.0))
        res = {"satnum": s.satnum, "name": s.name, "summary": self.catalog.summary(s, t)}
        try:
            st = state(s, jd, fr, obs)
            res["state"] = st
            mask = _float(q, "mask", 0.0, -5, 89)
            res["footprint_deg"], res["footprint"] = footprint(st["lat"], st["lon"], st["alt_km"], mask)
        except SGP4Error as e:
            res["error"] = str(e)
        res["track"] = ground_track(s, jd, fr, before, after, step)
        return res

    # GET /api/passes?sat=&t=&days=&min_el=&lat=&lon=&alt=&freq=
    def passes(self, q):
        s = self._sat(q)
        obs = _observer(q)
        t = _time(q)
        days = _float(q, "days", 2.0, 0.01, 30.0)
        min_el = _float(q, "min_el", 0.0, -5.0, 89.0)
        freq = _float(q, "freq", 0.0, 0.0, 1e12)
        jd, fr = unix_to_jd(t)
        try:
            finder = PassFinder(s, obs, min_el)
            found = finder.find(jd, fr, days)
        except ValueError as e:
            raise ApiError(str(e)) from None
        note = finder.stopped
        return {"satnum": s.satnum, "name": s.name, "observer": obs.to_dict(), "min_el": min_el,
                "days": days, "note": note,
                "passes": [p.to_dict(freq * 1e6 if freq else None) for p in found]}

    # GET /api/conjunctions?sat=&t=&days=&threshold=
    def conjunctions(self, q):
        from .conjunction import screen
        s = self._sat(q)
        t = _time(q)
        days = _float(q, "days", 3.0, 0.01, 14.0)
        thr = _float(q, "threshold", 25.0, 0.01, 5000.0)
        jd, fr = unix_to_jd(t)
        try:
            found, report = screen(s, list(self.catalog), jd, fr, days, thr)
        except ValueError as e:
            raise ApiError(str(e)) from None
        from .conjunction import primary_age_days
        return {"satnum": s.satnum, "name": s.name, "days": days, "threshold_km": thr,
                "primary_age_days": round(primary_age_days(s, jd, fr, days), 2),
                "conjunctions": [c.to_dict() for c in found], "report": report}

    # GET /api/sun?t=
    def sun(self, q):
        t = _time(q)
        jd, fr = unix_to_jd(t)
        sub, pts = terminator(jd, fr)
        return {"subsolar": sub, "terminator": pts}


def make_handler(app: App):
    routes_get = {"/api/catalog": app.catalog_list, "/api/positions": app.positions,
                  "/api/track": app.track, "/api/passes": app.passes, "/api/sun": app.sun,
                  "/api/conjunctions": app.conjunctions}

    extra = getattr(app, "extra_get", {})
    routes_get.update(extra)

    class Handler(BaseHTTPRequestHandler):
        server_version = "Perigee/1.0"

        def log_message(self, fmt, *args):
            if os.environ.get("PERIGEE_LOG"):
                super().log_message(fmt, *args)

        def _send(self, status, payload, ctype="application/json"):
            body = payload if isinstance(payload, bytes) else json.dumps(_clean(payload)).encode()
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _api(self, fn, *args):
            try:
                self._send(200, fn(*args))
            except ApiError as e:
                self._send(e.status, {"error": str(e)})
            except Exception as e:  # never kill the server on a bad request
                self._send(500, {"error": f"internal error: {type(e).__name__}: {e}"})

        def do_GET(self):
            u = urlparse(self.path)
            q = parse_qs(u.query, keep_blank_values=True)
            if u.path in routes_get:
                return self._api(routes_get[u.path], q)
            if u.path.startswith("/api/"):
                return self._send(404, {"error": f"unknown endpoint {u.path}"})
            rel = "index.html" if u.path in ("/", "") else u.path.lstrip("/")
            full = os.path.realpath(os.path.join(WEB_DIR, rel))
            if not full.startswith(os.path.realpath(WEB_DIR) + os.sep) or not os.path.isfile(full):
                return self._send(404, b"not found", "text/plain")
            with open(full, "rb") as f:
                data = f.read()
            self._send(200, data, STATIC_TYPES.get(os.path.splitext(full)[1], "application/octet-stream"))

        def _body(self):
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                raise ApiError("Content-Length must be a non-negative integer") from None
            if n < 0:
                raise ApiError("Content-Length must be a non-negative integer")
            if n > MAX_BODY:
                raise ApiError(f"request body too large ({n} bytes, max {MAX_BODY})", 413)
            raw = self.rfile.read(n) if n else b""
            try:
                return json.loads(raw or b"{}")
            except json.JSONDecodeError as e:
                raise ApiError(f"body is not valid JSON: {e}") from None

        def do_POST(self):
            u = urlparse(self.path)
            if u.path != "/api/catalog":
                return self._send(404, {"error": f"unknown endpoint {u.path}"})
            try:
                body = self._body()
            except ApiError as e:
                return self._send(e.status, {"error": str(e)})
            if not isinstance(body, dict):
                return self._send(400, {"error": "body must be a JSON object"})
            self._api(app.catalog_load, body)

        def do_DELETE(self):
            u = urlparse(self.path)
            if u.path != "/api/catalog":
                return self._send(404, {"error": f"unknown endpoint {u.path}"})
            self._api(app.catalog_remove, parse_qs(u.query))

    return Handler


def serve(catalog: Catalog, host="127.0.0.1", port=8642, ready=None):
    app = App(catalog)
    httpd = ThreadingHTTPServer((host, port), make_handler(app))
    if ready:
        ready(httpd)
    try:
        httpd.serve_forever()
    finally:
        httpd.server_close()
