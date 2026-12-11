"""Web studio: a stdlib HTTP server with a JSON API and a single-page UI."""
from __future__ import annotations

import base64
import json
import os
import sys
import traceback
from fractions import Fraction
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import apportion as ap
from .audit import Auditor
from .committee import RULES as CRULES, check_axioms, committee
from .profile import ProfileError, parse
from .result import jsonable
from .single import METHODS, MethodError, run_all
from .spatial import Cand, simulate, yee_png
from .stv import stv_meek, stv_wigm

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web", "index.html")
EXAMPLES = os.path.join(os.path.dirname(HERE), "examples")
MAX_BODY = 1_000_000


class ApiError(ValueError):
    pass


def _profile(body):
    text = body.get("text", "")
    if not isinstance(text, str) or not text.strip():
        raise ApiError("paste some ballots first")
    return parse(text, body.get("format", "text"))


def _int(body, key, default, lo, hi):
    v = body.get(key, default)
    try:
        v = int(v)
    except (TypeError, ValueError):
        raise ApiError(f"{key} must be an integer") from None
    if not lo <= v <= hi:
        raise ApiError(f"{key} must be between {lo} and {hi}")
    return v


def api_count(body):
    p = _profile(body)
    res = run_all(p)
    cw, cl = p.condorcet_winner(), p.condorcet_loser()
    return {"profile": p.summary(), "pairwise": p.pairwise(),
            "condorcet_winner": p.candidates[cw] if cw is not None else None,
            "condorcet_loser": p.candidates[cl] if cl is not None else None,
            "smith": [p.candidates[c] for c in p.smith_set()],
            "empty": not any(b.weight and (b.ranking or (b.scores and any(b.scores))) for b in p.ballots),
            "results": {k: ({"label": METHODS[k][1], "family": METHODS[k][2], **r.to_dict(),
                             "explain": r.explain()} if not isinstance(r, str)
                            else {"label": METHODS[k][1], "family": METHODS[k][2], "error": r})
                        for k, r in res.items()}}


def api_audit(body):
    p = _profile(body)
    method = body.get("method", "irv")
    budget = _int(body, "budget", 4000, 10, 20000)
    a = Auditor(p, method, budget)
    crits = body.get("criteria") or None
    fs = a.audit(crits)
    return {"method": a.method_name, "label": METHODS[a.method_name][1], "winner": a.C[a.W],
            "winner_by_tiebreak": a.base_tie, "evaluations": a.evals, "findings": [f.to_dict() for f in fs]}


def api_stv(body):
    p = _profile(body)
    seats = _int(body, "seats", p.seats, 1, max(1, p.n))
    rule = body.get("rule", "wigm")
    r = (stv_meek if rule == "meek" else stv_wigm)(p, seats)
    return {**r.to_dict(), "explain": r.explain()}


def api_committee(body):
    p = _profile(body)
    k = _int(body, "seats", p.seats, 1, max(1, p.n))
    rules = CRULES if body.get("rule", "all") == "all" else [body["rule"]]
    out = []
    for rule in rules:
        r = committee(p, k, rule)
        ax = check_axioms(p, r.winners, k)
        out.append({"rule": rule, "label": r.method, "winners": [p.candidates[c] for c in r.winners],
                    "tiebreaks": r.tiebreaks, "notes": r.notes,
                    "axioms": {a: {"ok": v[0], "witness": v[1]} for a, v in ax.items() if a != "note"}})
    return {"k": k, "rules": out}


def api_apportion(body):
    parties, votes = ap.parse_votes(body.get("text", ""))
    seats = _int(body, "seats", 10, 0, 100000)
    thr = body.get("threshold", 0) or 0
    try:
        thr = Fraction(str(thr)).limit_denominator(10 ** 6)
    except (ValueError, ZeroDivisionError):
        raise ApiError("threshold must be a number like 0.05") from None
    methods = list(ap.METHODS) if body.get("method", "all") == "all" else [body["method"]]
    rows = []
    for m in methods:
        try:
            a = ap.apportion(parties, votes, seats, m, thr)
            d = a.to_dict()
            if body.get("alabama"):
                d["alabama"] = ap.alabama_scan(parties, votes, m, max(1, seats - 10) if m not in
                                               ("adams", "dean", "huntington-hill") else max(len(parties), seats - 10),
                                               seats + 10, thr)
            rows.append(d)
        except ap.ApportionError as e:
            rows.append({"method": m, "label": ap.METHODS.get(m, m), "error": str(e)})
    return {"parties": parties, "votes": votes, "seats": seats, "methods": rows}


def api_yee(body):
    cands_in = body.get("candidates")
    if not isinstance(cands_in, list):
        raise ApiError("candidates must be a list of {name, x, y}")
    try:
        cands = [Cand(str(c["name"]), float(c["x"]), float(c["y"])) for c in cands_in]
    except (KeyError, TypeError, ValueError):
        raise ApiError("each candidate needs a name and numeric x, y") from None
    res = _int(body, "res", 48, 4, 128)
    voters = _int(body, "voters", 100, 5, 600)
    try:
        sigma = float(body.get("sigma", 0.2))
    except (TypeError, ValueError):
        raise ApiError("sigma must be a number") from None
    png, stats = yee_png(cands, body.get("method", "plurality"), res=res, sigma=sigma, voters=voters,
                         seed=_int(body, "seed", 1, 0, 10 ** 9), scale=max(1, 384 // res),
                         markers=False)        # the page draws draggable markers itself
    return {"png": "data:image/png;base64," + base64.b64encode(png).decode(), **stats}


def api_simulate(body):
    return simulate(body.get("model", "spatial"), _int(body, "trials", 100, 1, 2000),
                    _int(body, "voters", 51, 1, 1001), _int(body, "candidates", 4, 2, 8),
                    seed=_int(body, "seed", 1, 0, 10 ** 9))


def api_examples(_body=None):
    out = []
    if os.path.isdir(EXAMPLES):
        for f in sorted(os.listdir(EXAMPLES)):
            if f.endswith(".txt"):
                with open(os.path.join(EXAMPLES, f), encoding="utf-8") as fh:
                    out.append({"name": f, "text": fh.read()})
    return {"examples": out}


ROUTES = {"/api/count": api_count, "/api/audit": api_audit, "/api/stv": api_stv,
          "/api/committee": api_committee, "/api/apportion": api_apportion, "/api/yee": api_yee,
          "/api/simulate": api_simulate}


class Handler(BaseHTTPRequestHandler):
    server_version = "Agora/1.0"

    def log_message(self, fmt, *args):     # quiet by default
        if os.environ.get("AGORA_LOG"):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _send(self, code, body: bytes, ctype: str):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code, obj):
        self._send(code, json.dumps(jsonable(obj)).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/", "/index.html"):
            with open(WEB, "rb") as f:
                self._send(200, f.read(), "text/html; charset=utf-8")
        elif path == "/api/examples":
            self._json(200, api_examples())
        elif path == "/api/methods":
            self._json(200, {"methods": [{"key": k, "label": v[1], "family": v[2]} for k, v in METHODS.items()],
                             "criteria": Auditor.CHECKS, "apportion": ap.METHODS, "committee": CRULES})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        fn = ROUTES.get(path)
        if fn is None:
            return self._json(404, {"error": "not found"})
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return self._json(400, {"error": "bad Content-Length"})
        if n > MAX_BODY:
            return self._json(413, {"error": "request too large (1 MB max)"})
        try:
            body = json.loads(self.rfile.read(n) or b"{}")
            if not isinstance(body, dict):
                raise ApiError("request body must be a JSON object")
            self._json(200, fn(body))
        except (json.JSONDecodeError, UnicodeDecodeError):
            self._json(400, {"error": "request body is not valid JSON"})
        except (ApiError, ProfileError, MethodError, ap.ApportionError) as e:
            self._json(400, {"error": str(e)})
        except Exception as e:  # pragma: no cover - last resort, keep the server alive
            traceback.print_exc()
            self._json(500, {"error": f"internal error: {type(e).__name__}: {e}"})


def serve(host: str = "127.0.0.1", port: int = 8765) -> None:
    httpd = ThreadingHTTPServer((host, port), Handler)
    print(f"Agora studio on http://{host}:{httpd.server_address[1]}/  (Ctrl-C to stop)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
