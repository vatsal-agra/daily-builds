"""Layout language: parser, model and topology validation.

A layout is a set of *elements* (each one is a track-circuit section):

* ``track NAME len=L``   ends ``a`` and ``b``
* ``points NAME len=L``  ends ``toe``, ``n`` (normal leg) and ``r`` (reverse leg)

joined by ``link X.e Y.f``. Every end must be linked, or declared a
``boundary NAME at X.e`` (trains enter/leave the modelled area) or a
``buffer X.e`` (dead end). ``signal S at X.e`` places a signal that protects
the movement *leaving element X through end e*.
"""
from __future__ import annotations

import re
import shlex
from dataclasses import dataclass, field

ENDS = {"track": ("a", "b"), "points": ("toe", "n", "r")}
NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class LayoutError(Exception):
    """A parse or validation error with a source position."""

    def __init__(self, message: str, line: int = 0, col: int = 0, source_line: str = ""):
        self.message = message
        self.line = line
        self.col = col
        self.source_line = source_line
        super().__init__(self.format())

    def format(self) -> str:
        if not self.line:
            return f"error: {self.message}"
        out = f"line {self.line}:{self.col}: error: {self.message}"
        if self.source_line:
            out += f"\n  {self.source_line}\n  {' ' * max(self.col - 1, 0)}^"
        return out


@dataclass
class Element:
    name: str
    kind: str  # "track" | "points"
    length: float
    lane: int | None = None
    line: int = 0

    @property
    def ends(self) -> tuple[str, ...]:
        return ENDS[self.kind]

    def exits_from(self, entry: str) -> list[str]:
        """Ends a train can leave through after entering via ``entry``."""
        if self.kind == "track":
            return ["b" if entry == "a" else "a"]
        if entry == "toe":
            return ["n", "r"]
        return ["toe"]


def required_position(el: Element, entry: str, exit_: str) -> str | None:
    """Point position needed to traverse ``el`` from ``entry`` to ``exit_``."""
    if el.kind != "points":
        return None
    leg = exit_ if entry == "toe" else entry
    return "N" if leg == "n" else "R"


@dataclass
class Signal:
    name: str
    element: str
    end: str
    line: int = 0

    @property
    def at(self) -> tuple[str, str]:
        return (self.element, self.end)


@dataclass
class Layout:
    name: str = "untitled"
    elements: dict[str, Element] = field(default_factory=dict)
    links: dict[tuple[str, str], tuple[str, str]] = field(default_factory=dict)
    boundaries: dict[tuple[str, str], str] = field(default_factory=dict)  # end -> name
    boundary_mode: dict[str, str] = field(default_factory=dict)  # name -> entry|exit|both
    buffers: set[tuple[str, str]] = field(default_factory=set)
    signals: dict[str, Signal] = field(default_factory=dict)
    signal_at: dict[tuple[str, str], str] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    source: str = ""

    def boundary_end(self, name: str) -> tuple[str, str]:
        for end, n in self.boundaries.items():
            if n == name:
                return end
        raise KeyError(name)

    def can_enter(self, boundary: str) -> bool:
        return self.boundary_mode.get(boundary, "both") in ("entry", "both")

    def can_exit(self, boundary: str) -> bool:
        return self.boundary_mode.get(boundary, "both") in ("exit", "both")

    def entry_block(self, boundary: str) -> list[str]:
        """Sections from a boundary up to the first signal: the block the fringe signal
        (in the neighbouring area) protects. A train may enter only when all are clear."""
        el, end = self.boundary_end(boundary)
        out, stack = [], [(el, end)]
        while stack and len(out) < 64:
            e, entry = stack.pop()
            if e in out:
                continue
            out.append(e)
            for ex in self.elements[e].exits_from(entry):
                if (e, ex) in self.signal_at or (e, ex) not in self.links:
                    continue
                stack.append(self.links[(e, ex)])
        return out

    def neighbour(self, end: tuple[str, str]) -> tuple[str, str] | None:
        return self.links.get(end)

    @property
    def points(self) -> list[str]:
        return [e.name for e in self.elements.values() if e.kind == "points"]

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "elements": [
                {"name": e.name, "kind": e.kind, "length": e.length, "lane": e.lane}
                for e in self.elements.values()
            ],
            "links": sorted(
                {tuple(sorted([f"{a[0]}.{a[1]}", f"{b[0]}.{b[1]}"])) for a, b in self.links.items()}
            ),
            "boundaries": {n: f"{e[0]}.{e[1]}" for e, n in self.boundaries.items()},
            "boundary_mode": dict(self.boundary_mode),
            "buffers": sorted(f"{e[0]}.{e[1]}" for e in self.buffers),
            "signals": {s.name: f"{s.element}.{s.end}" for s in self.signals.values()},
        }


class _Parser:
    def __init__(self, text: str):
        self.text = text
        self.lines = text.splitlines()
        self.layout = Layout(source=text)
        self.pending_links: list[tuple[int, str, str, str]] = []
        self.pending_ends: list[tuple[int, str, str, str, str]] = []  # (line, kind, name, ref, raw)

    def err(self, msg: str, lineno: int, token: str | None = None) -> LayoutError:
        raw = self.lines[lineno - 1] if 0 < lineno <= len(self.lines) else ""
        col = 1
        if token:
            idx = raw.find(token)
            col = idx + 1 if idx >= 0 else 1
        else:
            col = len(raw) - len(raw.lstrip()) + 1
        return LayoutError(msg, lineno, col, raw.rstrip())

    def parse(self) -> Layout:
        for lineno, raw in enumerate(self.lines, start=1):
            try:
                toks = shlex.split(raw, comments=True)
            except ValueError as exc:
                raise self.err(f"cannot tokenise line ({exc})", lineno) from None
            if not toks:
                continue
            kw = toks[0].lower()
            handler = getattr(self, f"_kw_{kw}", None)
            if handler is None:
                raise self.err(
                    f"unknown statement '{toks[0]}' (expected layout, track, points, link, "
                    "boundary, buffer or signal)",
                    lineno,
                    toks[0],
                )
            handler(toks, lineno)
        self._resolve()
        self._validate()
        return self.layout

    # ---- statements -------------------------------------------------
    def _kw_layout(self, toks, ln):
        if len(toks) != 2:
            raise self.err('usage: layout "Name"', ln)
        self.layout.name = toks[1]

    def _element(self, toks, ln, kind):
        if len(toks) < 2:
            raise self.err(f"usage: {kind} NAME len=METRES [lane=N]", ln)
        name = toks[1]
        if not NAME_RE.match(name):
            raise self.err(f"invalid name '{name}'", ln, name)
        if name in self.layout.elements or name in self.layout.signals:
            raise self.err(f"duplicate name '{name}'", ln, name)
        attrs = self._attrs(toks[2:], ln, {"len", "lane"})
        if "len" not in attrs:
            raise self.err(f"{kind} '{name}' needs len=METRES", ln, name)
        try:
            length = float(attrs["len"])
        except ValueError:
            raise self.err(f"len must be a number, got '{attrs['len']}'", ln, attrs["len"]) from None
        if not (length > 0) or length != length or length == float("inf"):
            raise self.err(f"len must be a positive finite number, got '{attrs['len']}'", ln, "len=")
        lane = None
        if "lane" in attrs:
            try:
                lane = int(attrs["lane"])
            except ValueError:
                raise self.err(f"lane must be an integer, got '{attrs['lane']}'", ln, "lane=") from None
        self.layout.elements[name] = Element(name, kind, length, lane, ln)

    def _kw_track(self, toks, ln):
        self._element(toks, ln, "track")

    def _kw_points(self, toks, ln):
        self._element(toks, ln, "points")

    def _attrs(self, toks, ln, allowed):
        out = {}
        for t in toks:
            if "=" not in t:
                raise self.err(f"expected key=value, got '{t}'", ln, t)
            k, v = t.split("=", 1)
            if k not in allowed:
                raise self.err(f"unknown attribute '{k}' (allowed: {', '.join(sorted(allowed))})", ln, t)
            if k in out:
                raise self.err(f"attribute '{k}' given twice", ln, t)
            out[k] = v
        return out

    def _kw_link(self, toks, ln):
        if len(toks) != 3:
            raise self.err("usage: link ELEMENT.end ELEMENT.end", ln)
        self.pending_links.append((ln, toks[1], toks[2], self.lines[ln - 1]))

    def _kw_boundary(self, toks, ln):
        if len(toks) not in (4, 5) or toks[2].lower() != "at":
            raise self.err("usage: boundary NAME at ELEMENT.end [entry|exit|both]", ln)
        if not NAME_RE.match(toks[1]):
            raise self.err(f"invalid name '{toks[1]}'", ln, toks[1])
        mode = toks[4].lower() if len(toks) == 5 else "both"
        if mode not in ("entry", "exit", "both"):
            raise self.err(f"boundary mode must be entry, exit or both, got '{toks[4]}'", ln, toks[4])
        self.pending_ends.append((ln, "boundary:" + mode, toks[1], toks[3], self.lines[ln - 1]))

    def _kw_buffer(self, toks, ln):
        if len(toks) != 2:
            raise self.err("usage: buffer ELEMENT.end", ln)
        self.pending_ends.append((ln, "buffer", "", toks[1], self.lines[ln - 1]))

    def _kw_signal(self, toks, ln):
        if len(toks) != 4 or toks[2].lower() != "at":
            raise self.err("usage: signal NAME at ELEMENT.end", ln)
        name = toks[1]
        if not NAME_RE.match(name):
            raise self.err(f"invalid name '{name}'", ln, name)
        if name in self.layout.signals or name in self.layout.elements:
            raise self.err(f"duplicate name '{name}'", ln, name)
        self.pending_ends.append((ln, "signal", name, toks[3], self.lines[ln - 1]))

    # ---- resolution -------------------------------------------------
    def _end(self, ref: str, ln: int) -> tuple[str, str]:
        if "." not in ref:
            raise self.err(f"expected ELEMENT.end, got '{ref}'", ln, ref)
        el, end = ref.rsplit(".", 1)
        if el not in self.layout.elements:
            raise self.err(f"unknown element '{el}'", ln, ref)
        e = self.layout.elements[el]
        if end not in e.ends:
            raise self.err(
                f"{e.kind} '{el}' has no end '{end}' (ends: {', '.join(e.ends)})", ln, ref
            )
        return (el, end)

    def _resolve(self):
        L = self.layout
        used: dict[tuple[str, str], str] = {}

        def claim(end, what, ln, ref):
            if end in used:
                raise self.err(f"end {end[0]}.{end[1]} is already {used[end]}", ln, ref)
            used[end] = what

        for ln, r1, r2, _ in self.pending_links:
            e1, e2 = self._end(r1, ln), self._end(r2, ln)
            if e1 == e2:
                raise self.err("cannot link an end to itself", ln, r1)
            claim(e1, f"linked (line {ln})", ln, r1)
            claim(e2, f"linked (line {ln})", ln, r2)
            L.links[e1] = e2
            L.links[e2] = e1
        boundary_names = set()
        for ln, kind, name, ref, _ in self.pending_ends:
            end = self._end(ref, ln)
            if kind.startswith("boundary"):
                if name in boundary_names or name in L.elements:
                    raise self.err(f"duplicate name '{name}'", ln, name)
                boundary_names.add(name)
                claim(end, f"boundary {name} (line {ln})", ln, ref)
                L.boundaries[end] = name
                L.boundary_mode[name] = kind.split(":")[1]
            elif kind == "buffer":
                claim(end, f"a buffer stop (line {ln})", ln, ref)
                L.buffers.add(end)
        for ln, kind, name, ref, _ in self.pending_ends:
            if kind != "signal":
                continue
            end = self._end(ref, ln)
            if name in boundary_names:
                raise self.err(f"duplicate name '{name}'", ln, name)
            if end in L.signal_at:
                raise self.err(f"end {ref} already has signal {L.signal_at[end]}", ln, ref)
            if end in L.buffers:
                raise self.err(f"signal {name} at {ref} faces a buffer stop: it would protect nothing", ln, ref)
            if end in L.boundaries:
                raise self.err(
                    f"signal {name} at {ref} faces boundary {L.boundaries[end]}: there is no "
                    "track beyond it to protect",
                    ln,
                    ref,
                )
            L.signals[name] = Signal(name, end[0], end[1], ln)
            L.signal_at[end] = name

    def _validate(self):
        L = self.layout
        if not L.elements:
            raise LayoutError("layout has no track or points")
        for e in L.elements.values():
            for end in e.ends:
                k = (e.name, end)
                if k not in L.links and k not in L.boundaries and k not in L.buffers:
                    raise self.err(
                        f"end {e.name}.{end} is not connected: link it, or declare it a boundary or buffer",
                        e.line,
                        e.name,
                    )
        # connectivity
        names = list(L.elements)
        seen = {names[0]}
        stack = [names[0]]
        while stack:
            cur = stack.pop()
            for end in L.elements[cur].ends:
                nb = L.links.get((cur, end))
                if nb and nb[0] not in seen:
                    seen.add(nb[0])
                    stack.append(nb[0])
        missing = [n for n in names if n not in seen]
        if missing:
            L.warnings.append(
                "layout is not connected: " + ", ".join(missing) + f" unreachable from {names[0]}"
            )
        if not L.signals:
            L.warnings.append("layout has no signals, so there are no routes")


def parse_layout(text: str) -> Layout:
    return _Parser(text).parse()


def load_layout(path: str) -> Layout:
    try:
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
    except OSError as exc:
        raise LayoutError(f"cannot read layout file '{path}': {exc.strerror}") from None
    return parse_layout(text)
