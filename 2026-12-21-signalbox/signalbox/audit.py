"""Audit a hand-written interlocking table against the one derived from topology.

Real interlocking tables are prepared by hand, and a missing conflict is the classic
error that lets two trains be signalled into the same section. The audit compares the
tables line by line. For every unsafe difference it then *proves* the danger: it runs
the exhaustive verifier on a table-driven interlocking that trusts the hand table, and
reports the shortest sequence of events that ends in a collision or derailment.
"""
from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field

from .layout import LayoutError
from .tablegen import InterlockingTable


@dataclass
class Finding:
    severity: str  # unsafe | error | restrictive | info
    route: str
    message: str
    trace: list = field(default_factory=list)


@dataclass
class HandRow:
    route: str
    points: dict | None
    conflicts: set
    line: int


def parse_hand_table(text: str) -> dict[str, HandRow]:
    rows = list(csv.reader(io.StringIO(text)))
    rows = [r for r in rows if any(c.strip() for c in r)]
    if not rows:
        raise LayoutError("hand table is empty")
    header = [h.strip().lower() for h in rows[0]]
    if "route" not in header or "conflicts" not in header:
        raise LayoutError("hand table needs at least 'Route' and 'Conflicts' columns (CSV with a header row)")
    ri, ci = header.index("route"), header.index("conflicts")
    pi = header.index("points") if "points" in header else None
    out: dict[str, HandRow] = {}
    for n, r in enumerate(rows[1:], start=2):
        r = r + [""] * (len(header) - len(r))
        rid = r[ri].strip()
        if not rid:
            raise LayoutError(f"hand table line {n}: empty route name")
        if rid in out:
            raise LayoutError(f"hand table line {n}: route {rid} listed twice")
        conf = {c for c in r[ci].replace(",", " ").split() if c != "-"}
        pts = None
        if pi is not None:
            pts = {}
            for tok in r[pi].replace(",", " ").split():
                if tok == "-":
                    continue
                if len(tok) < 2 or tok[-1] not in "NR":
                    raise LayoutError(f"hand table line {n}: bad points entry '{tok}' (expected e.g. P1N or P2R)")
                pts[tok[:-1]] = tok[-1]
        out[rid] = HandRow(rid, pts, conf, n)
    return out


def load_hand_table(path: str) -> dict[str, HandRow]:
    try:
        with open(path, encoding="utf-8", newline="") as fh:
            return parse_hand_table(fh.read())
    except OSError as exc:
        raise LayoutError(f"cannot read hand table '{path}': {exc.strerror}") from None


def audit(table: InterlockingTable, hand: dict[str, HandRow], prove: bool = True,
          trains: int = 2, max_states: int = 200_000) -> list[Finding]:
    from .verify import verify

    findings: list[Finding] = []
    derived = table.routes
    for rid, row in hand.items():
        if rid not in derived:
            findings.append(Finding("error", rid, f"line {row.line}: route {rid} does not exist in this layout"))
        for o in sorted(row.conflicts):
            if o not in derived and o not in hand:
                findings.append(Finding("error", rid, f"line {row.line}: conflict names unknown route {o}"))
    for rid, r in derived.items():
        if rid not in hand:
            findings.append(Finding("info", rid, f"route {rid} is missing from the hand table (it can never be set)"))
            continue
        row = hand[rid]
        if row.points is not None and row.points != r.points:
            findings.append(
                Finding("error", rid, f"points: hand table says {_fmt(row.points)}, topology needs {_fmt(r.points)}")
            )
    seen = set()
    for rid, r in derived.items():
        for o in r.conflicts:
            pair = tuple(sorted((rid, o)))
            if pair in seen or rid not in hand or o not in hand:
                continue
            seen.add(pair)
            a, b = pair
            in_a, in_b = b in hand[a].conflicts, a in hand[b].conflicts
            why = r.conflict_reasons[o]
            if not in_a and not in_b:
                findings.append(Finding("unsafe", a, f"missing conflict {a} x {b} ({why})"))
            elif in_a != in_b:
                missing_on = a if not in_a else b
                findings.append(
                    Finding("unsafe", missing_on,
                            f"conflict {a} x {b} is listed only one way: {missing_on} does not check "
                            f"{b if missing_on == a else a} ({why})")
                )
    for rid, row in hand.items():
        if rid not in derived:
            continue
        for o in sorted(row.conflicts):
            if o in derived and o not in derived[rid].conflicts and rid < o:
                findings.append(Finding("restrictive", rid, f"{rid} x {o} is listed as a conflict but is "
                                                            "compatible: it only costs capacity"))
    if prove and any(f.severity == "unsafe" for f in findings):
        ct = {rid: set(row.conflicts) for rid, row in hand.items() if rid in derived}
        for rid in derived:
            ct.setdefault(rid, set(derived))  # missing routes: never compatible with anything
        res = verify(table, trains=trains, conflict_table=ct, strict=False, max_states=max_states)
        unsafe = [f for f in findings if f.severity == "unsafe"]
        if not res.safe:
            unsafe[0].trace = [f"verifier: {res.violation}"] + res.trace
        else:
            note = "complete search" if res.complete else "bounded search"
            unsafe[0].trace = [f"verifier ({note}, {res.states:,} states): no accident reachable with this table; "
                               "other locking (points) covers the missing conflicts"]
    order = {"unsafe": 0, "error": 1, "restrictive": 2, "info": 3}
    findings.sort(key=lambda f: (order[f.severity], f.route))
    return findings


def _fmt(d: dict) -> str:
    return " ".join(f"{k}{v}" for k, v in sorted(d.items())) or "none"


def format_audit(findings: list[Finding], table: InterlockingTable) -> str:
    if not findings:
        return f"Hand table matches the derived interlocking for {table.layout.name}: no findings."
    counts = {}
    for f in findings:
        counts[f.severity] = counts.get(f.severity, 0) + 1
    out = [f"Audit of hand table for {table.layout.name}: "
           + ", ".join(f"{n} {k}" for k, n in sorted(counts.items()))]
    for f in findings:
        out.append(f"  [{f.severity.upper():11s}] {f.message}")
        if f.trace:
            out.append(f"      {f.trace[0]}")
            out += [f"        {i}. {s}" for i, s in enumerate(f.trace[1:], start=1)]
    return "\n".join(out)
