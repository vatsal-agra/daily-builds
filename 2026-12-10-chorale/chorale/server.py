"""Local web studio: `python3 -m chorale serve` then open http://127.0.0.1:8765

Stdlib only. JSON API:
  GET  /api/examples                      -> [{name, mode, text}]
  POST /api/harmonize   {text, chromatic, k}
  POST /api/check       {text}
  POST /api/figured     {text}
  POST /api/counterpoint {text, below}
Every success returns {results: [{svg, text, summary, violations, events, midi, musicxml, ...}]};
failures return HTTP 400 {error}.
"""
from __future__ import annotations

import base64
import json
from fractions import Fraction
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .counterpoint import CounterpointError, check_species, solve_piece
from .export import to_midi, to_musicxml
from .figured import FiguredError, realize
from .harmonize import HarmonizeError, harmonize, melody_issues
from .notation import NotationError, Piece, format_piece, format_voice, parse
from .rules import check, summary
from .score import render
from .theory import TheoryError

WEB = Path(__file__).parent / "web"
EXAMPLES = Path(__file__).parent.parent / "examples"
MAX_BODY = 200_000
MAX_NOTES = 400


def events(piece: Piece) -> list[dict]:
    """Playback schedule in seconds (fermatas held 1.5x)."""
    spb = 60.0 / piece.tempo
    out, t = [], 0.0
    for i, d in enumerate(piece.durations):
        L = float(d * (Fraction(3, 2) if piece.fermatas[i] else 1)) * spb
        for v, ps in piece.voices.items():
            out.append({"t": round(t, 4), "d": round(L * 0.96, 4), "midi": ps[i].midi, "v": v, "i": i})
        t += L
    return out


def _bundle(piece: Piece, vs, extra=None) -> dict:
    return {"svg": render(piece, vs, legend=False), "text": _text(piece), "summary": summary(vs),
            "violations": [v.to_dict() for v in vs], "events": events(piece),
            "midi": base64.b64encode(to_midi(piece)).decode(), "musicxml": to_musicxml(piece), **(extra or {})}


def _text(piece: Piece) -> str:
    if set(piece.voices) >= set("SATB"):
        return format_piece(piece)
    lines = [f"title: {piece.title}", f"key: {piece.key.name()}", f"meter: {piece.meter[0]}/{piece.meter[1]}"]
    for v, ps in piece.voices.items():
        lines.append(f"{v}: " + format_voice(ps, piece.durations, piece.fermatas, piece.bar_starts))
    return "\n".join(lines) + "\n"


def api(path: str, body: dict) -> dict:
    text = body.get("text", "")
    if not isinstance(text, str) or not text.strip():
        raise ValueError("the editor is empty — type a melody or pick an example")
    if path == "/api/harmonize":
        piece = parse(text, kind="melody")
        if len(piece) > MAX_NOTES:
            raise ValueError(f"melody too long for the studio ({len(piece)} notes, max {MAX_NOTES})")
        k = max(1, min(6, int(body.get("k", 1))))
        out = []
        for r in harmonize(piece, chromatic=bool(body.get("chromatic")), k=k):
            vs, _ = check(r.piece)
            own = melody_issues(vs)
            rest = [v for v in vs if v not in own]
            out.append(_bundle(r.piece, rest, {"cost": r.cost, "explain": r.explain(),
                                                "melody_issues": [v.to_dict() for v in own]}))
        return {"results": out}
    if path == "/api/check":
        piece = parse(text, kind="satb")
        vs, chords = check(piece)
        if piece.romans is None:
            piece.romans = [c.numeral if c else "?" for c in chords]
        return {"results": [_bundle(piece, vs)]}
    if path == "/api/figured":
        piece = parse(text, kind="figured")
        out = realize(piece)
        vs, _ = check(out)
        return {"results": [_bundle(out, vs)]}
    if path == "/api/counterpoint":
        piece = parse(text, kind="cf")
        above = not body.get("below")
        if "CP" in piece.voices:
            vs = check_species(piece.voices["CF"], piece.voices["CP"], piece.key, above)
            if not above:
                piece.voices = {"CF": piece.voices["CF"], "CP": piece.voices["CP"]}
            res = _bundle(piece, vs)
            res["summary"] = {"errors": len(vs), "warnings": 0, "score": max(0, 100 - 8 * len(vs))}
            return {"results": [res]}
        out = solve_piece(piece, above)
        res = _bundle(out, [])
        res["summary"] = {"errors": 0, "warnings": 0, "score": 100}
        return {"results": [res]}
    raise LookupError(path)


def examples() -> list[dict]:
    out = []
    for f in sorted(EXAMPLES.glob("*.txt")):
        text = f.read_text(encoding="utf-8")
        mode = "counterpoint" if "CF:" in text else "figured" if "(" in text.split("B:")[-1] and "S:" not in text \
            else "check" if "A:" in text else "harmonize"
        title = next((l.split(":", 1)[1].strip() for l in text.splitlines() if l.startswith("title:")), f.stem)
        out.append({"name": title, "mode": mode, "text": text})
    return out


class Handler(BaseHTTPRequestHandler):
    server_version = "Chorale/1.0"

    def log_message(self, fmt, *args):   # quiet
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
        if self.path in ("/", "/index.html"):
            return self._send(200, (WEB / "index.html").read_bytes(), "text/html; charset=utf-8")
        if self.path == "/api/examples":
            return self._send(200, examples())
        self._send(404, {"error": "not found"})

    def do_POST(self):
        try:
            n = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            n = -1
        if not 0 < n <= MAX_BODY:
            return self._send(413 if n > MAX_BODY else 400, {"error": "request body missing or too large"})
        try:
            body = json.loads(self.rfile.read(n).decode("utf-8"))
            if not isinstance(body, dict):
                raise ValueError("expected a JSON object")
            return self._send(200, api(self.path, body))
        except LookupError:
            return self._send(404, {"error": f"unknown endpoint {self.path}"})
        except (NotationError, HarmonizeError, FiguredError, CounterpointError, TheoryError, ValueError) as e:
            return self._send(400, {"error": str(e)})
        except Exception as e:   # never leak a traceback page; report and keep serving
            return self._send(500, {"error": f"internal error: {type(e).__name__}: {e}"})


def serve(host: str = "127.0.0.1", port: int = 8765) -> None:
    httpd = ThreadingHTTPServer((host, port), Handler)
    print(f"Chorale studio on http://{host}:{port}  (Ctrl-C to stop)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
