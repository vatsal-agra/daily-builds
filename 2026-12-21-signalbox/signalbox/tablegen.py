"""Automatic interlocking-table generation from layout topology.

For every signal we search forward through the track graph. A route runs from its entry
signal to the next signal in the same direction, or to a boundary or buffer stop. Its
*overlap* is the element just beyond the exit signal: the safety margin a train that
overruns the exit signal runs into. Conflicts and flank protection follow from shared
sections and point positions.
"""
from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field

from .layout import Layout, required_position

MAX_ROUTE_ELEMENTS = 64


@dataclass(frozen=True)
class Step:
    element: str
    entry: str
    exit: str

    def __str__(self):
        return f"{self.element}({self.entry}>{self.exit})"


@dataclass
class Route:
    id: str
    entry: str
    exit_kind: str  # signal | boundary | buffer
    exit: str
    path: list[Step]
    points: dict[str, str]
    overlap: list[Step]
    flank: dict[str, str]
    approach: list[str]  # sections in rear of the entry signal (approach-locking area)
    overlap_points: dict[str, str | None] = field(default_factory=dict)  # None = locked as found
    flank_for: dict[str, str] = field(default_factory=dict)  # flank points -> points they protect
    conflicts: list[str] = field(default_factory=list)
    conflict_reasons: dict[str, str] = field(default_factory=dict)

    @property
    def sections(self) -> list[str]:
        return [s.element for s in self.path]

    @property
    def overlap_sections(self) -> list[str]:
        return [s.element for s in self.overlap]

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "entry": self.entry,
            "exit_kind": self.exit_kind,
            "exit": self.exit,
            "path": [s.element for s in self.path],
            "steps": [[s.element, s.entry, s.exit] for s in self.path],
            "points": self.points,
            "overlap": [s.element for s in self.overlap],
            "overlap_steps": [[s.element, s.entry, s.exit] for s in self.overlap],
            "flank": self.flank,
            "approach": self.approach,
            "overlap_points": self.overlap_points,
            "conflicts": self.conflicts,
            "conflict_reasons": self.conflict_reasons,
        }


@dataclass
class InterlockingTable:
    layout: Layout
    routes: dict[str, Route]

    def routes_from(self, signal: str) -> list[Route]:
        return [r for r in self.routes.values() if r.entry == signal]

    def find(self, entry: str, exit_: str) -> list[Route]:
        return [r for r in self.routes.values() if r.entry == entry and r.exit == exit_]

    def to_dict(self) -> dict:
        return {"routes": [r.to_dict() for r in self.routes.values()]}


def _search(layout: Layout, sig) -> list[tuple[list[Step], str, str]]:
    """All forward paths from a signal: (steps, exit_kind, exit_name)."""
    results = []
    start = layout.neighbour(sig.at)
    if start is None:
        return results

    def walk(end, steps, visited):
        el = layout.elements[end[0]]
        if el.name in visited or len(steps) >= MAX_ROUTE_ELEMENTS:
            return
        for ex in el.exits_from(end[1]):
            st = steps + [Step(el.name, end[1], ex)]
            out = (el.name, ex)
            if out in layout.signal_at:
                results.append((st, "signal", layout.signal_at[out]))
            elif out in layout.boundaries:
                if layout.can_exit(layout.boundaries[out]):
                    results.append((st, "boundary", layout.boundaries[out]))
            elif out in layout.buffers:
                results.append((st, "buffer", f"{el.name}.{ex}"))
            else:
                walk(layout.links[out], st, visited | {el.name})

    walk(start, [], frozenset())
    return results


def _overlap(layout: Layout, exit_signal: str) -> list[Step]:
    sig = layout.signals[exit_signal]
    nb = layout.neighbour(sig.at)
    if nb is None:
        return []
    el = layout.elements[nb[0]]
    # Facing points in the overlap may lie either way (the interlocking locks them
    # "as found"); trailing points must be set for the leg the train runs in on.
    if el.kind == "track" or nb[1] != "toe":
        return [Step(el.name, nb[1], el.exits_from(nb[1])[0])]
    return [Step(el.name, nb[1], "*")]


APPROACH_LENGTH = 1500.0  # metres in rear of a signal that count as "approaching" it


def _approach(layout: Layout, sig) -> list[str]:
    """Sections in rear of a signal, back to the previous signal in the same direction,
    a boundary or buffer, or APPROACH_LENGTH metres, whichever comes first."""
    out = [sig.element]
    frontier = [(sig.element, sig.end, layout.elements[sig.element].length)]
    while frontier:
        el_name, exit_end, dist = frontier.pop()
        el = layout.elements[el_name]
        # ends a train could have entered el through, to leave via exit_end
        if el.kind == "track":
            entries = ["b" if exit_end == "a" else "a"]
        elif exit_end == "toe":
            entries = ["n", "r"]
        else:
            entries = ["toe"]
        for en in entries:
            nb = layout.links.get((el_name, en))
            if nb is None or dist >= APPROACH_LENGTH:
                continue
            prev = layout.elements[nb[0]]
            if prev.name in out:
                continue
            out.append(prev.name)
            if nb in layout.signal_at:
                continue  # the previous signal: a train behind it is not yet approaching
            frontier.append((prev.name, nb[1], dist + prev.length))
    return out


def _flank(layout: Layout, path: list[Step], points: dict[str, str], protects: dict | None = None) -> dict[str, str]:
    """Flank protection: neighbouring points set to lead away from the unused leg."""
    flank: dict[str, str] = {}
    protects = protects if protects is not None else {}
    for st in path:
        el = layout.elements[st.element]
        if el.kind != "points":
            continue
        unused = "r" if points[el.name] == "N" else "n"
        nb = layout.neighbour((el.name, unused))
        if nb is None:
            continue
        q = layout.elements[nb[0]]
        if q.kind == "points" and nb[1] in ("n", "r") and q.name not in points:
            # q's leg nb[1] leads straight into our unused leg: set q the other way.
            flank[q.name] = "R" if nb[1] == "n" else "N"
            protects[q.name] = el.name
    return flank


def generate_table(layout: Layout) -> InterlockingTable:
    routes: dict[str, Route] = {}
    for sig in layout.signals.values():
        found = _search(layout, sig)
        by_exit: dict[str, list] = {}
        for steps, kind, name in found:
            by_exit.setdefault(name, []).append((steps, kind))
        for exit_name, variants in by_exit.items():
            variants.sort(key=lambda v: (len(v[0]), [s.exit for s in v[0]]))
            for i, (steps, kind) in enumerate(variants):
                rid = f"{sig.name}-{exit_name}"
                if len(variants) > 1:
                    rid += f"({chr(ord('A') + i)})"
                pts = {}
                for s in steps:
                    pos = required_position(layout.elements[s.element], s.entry, s.exit)
                    if pos:
                        pts[s.element] = pos
                overlap = _overlap(layout, exit_name) if kind == "signal" else []
                flank_for: dict[str, str] = {}
                flank = _flank(layout, steps, pts, flank_for)
                routes[rid] = Route(
                    id=rid,
                    entry=sig.name,
                    exit_kind=kind,
                    exit=exit_name,
                    path=steps,
                    points=pts,
                    overlap=overlap,
                    flank=flank,
                    flank_for=flank_for,
                    approach=_approach(layout, sig),
                    overlap_points={
                        s.element: (None if s.entry == "toe" else ("N" if s.entry == "n" else "R"))
                        for s in overlap if layout.elements[s.element].kind == "points"
                    },
                )
    _conflicts(routes)
    return InterlockingTable(layout, routes)


def conflict_reason(a: Route, b: Route) -> str | None:
    """Why routes a and b may not be set together (None if they may)."""
    if a.entry == b.entry:
        return f"same entry signal {a.entry}"
    sa, sb = set(a.sections), set(b.sections)
    shared = sa & sb
    if shared:
        return "share section " + ", ".join(sorted(shared))
    # A path may run through another route's overlap only when it starts where that
    # route ends (the same train continuing onward).
    if set(a.overlap_sections) & sb and b.entry != a.exit:
        return f"{b.id} path runs through {a.id} overlap " + ", ".join(sorted(set(a.overlap_sections) & sb))
    if set(b.overlap_sections) & sa and a.entry != b.exit:
        return f"{a.id} path runs through {b.id} overlap " + ", ".join(sorted(set(b.overlap_sections) & sa))
    for oa in a.overlap:
        for ob in b.overlap:
            if oa.element == ob.element and oa.entry != ob.entry:
                return f"opposing overlaps in {oa.element}"
    def fixed(r):
        return {**{p: v for p, v in r.overlap_points.items() if v}, **r.flank, **r.points}

    need_a, need_b = fixed(a), fixed(b)
    for p in sorted(set(need_a) & set(need_b)):
        if need_a[p] != need_b[p]:
            return f"need {p} {need_a[p]} vs {need_b[p]}"
    return None


def _conflicts(routes: dict[str, Route]) -> None:
    ids = list(routes)
    for i, x in enumerate(ids):
        for y in ids[i + 1:]:
            why = conflict_reason(routes[x], routes[y])
            if why:
                routes[x].conflicts.append(y)
                routes[y].conflicts.append(x)
                routes[x].conflict_reasons[y] = why
                routes[y].conflict_reasons[x] = why


# ---- formatting -------------------------------------------------------
def _pts(d: dict[str, str]) -> str:
    return " ".join(f"{p}{v}" for p, v in sorted(d.items())) or "-"


def _rows(table: InterlockingTable):
    for r in table.routes.values():
        yield [
            r.id,
            r.entry,
            f"{r.exit} ({r.exit_kind})",
            " ".join(r.sections),
            _pts(r.points),
            " ".join(r.overlap_sections) or "-",
            _pts(r.flank),
            " ".join(r.approach),
            " ".join(r.conflicts) or "-",
        ]


HEADERS = ["Route", "Entry", "Exit", "Path", "Points", "Overlap", "Flank", "Approach", "Conflicts"]


def format_table(table: InterlockingTable, fmt: str = "text") -> str:
    rows = list(_rows(table))
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf, lineterminator="\n")
        w.writerow(HEADERS)
        w.writerows(rows)
        return buf.getvalue()
    if fmt == "md":
        out = ["| " + " | ".join(HEADERS) + " |", "|" + "---|" * len(HEADERS)]
        out += ["| " + " | ".join(c.replace("|", "\\|") for c in row) + " |" for row in rows]
        return "\n".join(out) + "\n"
    if fmt != "text":
        raise ValueError(f"unknown format '{fmt}' (use text, md or csv)")
    if not rows:
        return "(no routes: the layout has no signals with track beyond them)\n"
    widths = [max(len(h), *(len(r[i]) for r in rows)) for i, h in enumerate(HEADERS)]
    line = "  ".join(h.ljust(w) for h, w in zip(HEADERS, widths))
    out = [f"Interlocking table: {table.layout.name} ({len(rows)} routes)", line, "-" * len(line)]
    out += ["  ".join(c.ljust(w) for c, w in zip(row, widths)).rstrip() for row in rows]
    return "\n".join(out) + "\n"
