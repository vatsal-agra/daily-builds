"""Command-line interface: ``python -m signalbox <command> ...``"""
from __future__ import annotations

import argparse
import math
import json
import sys

from .interlocking import FAULTS, Interlocking
from .layout import LayoutError, load_layout
from .sim import ScenarioError, Simulator, load_scenario
from .tablegen import format_table, generate_table


def _load(path):
    layout = load_layout(path)
    for w in layout.warnings:
        print(f"warning: {w}", file=sys.stderr)
    return layout


def cmd_check(a):
    layout = _load(a.layout)
    table = generate_table(layout)
    n_pts = len(layout.points)
    print(
        f"{layout.name}: OK. {len(layout.elements)} sections ({n_pts} points), "
        f"{len(layout.signals)} signals, {len(layout.boundaries)} boundaries, "
        f"{len(layout.buffers)} buffer stops, {len(table.routes)} routes"
    )
    dead = [s for s in layout.signals if not table.routes_from(s)]
    if dead:
        print(f"warning: signal(s) with no routes: {', '.join(dead)}", file=sys.stderr)
    return 0


def cmd_table(a):
    table = generate_table(_load(a.layout))
    if a.format == "json":
        print(json.dumps(table.to_dict(), indent=2))
    else:
        sys.stdout.write(format_table(table, a.format))
    if a.reasons and a.format == "text":
        print("\nConflict reasons:")
        for r in table.routes.values():
            for o, why in r.conflict_reasons.items():
                if r.id < o:
                    print(f"  {r.id} x {o}: {why}")
    return 0


def cmd_run(a):
    table = generate_table(_load(a.layout))
    ixl = Interlocking(table, set(a.fault or []))
    sim = Simulator(ixl, dt=a.dt)
    try:
        with open(a.scenario, encoding="utf-8") as fh:
            text = fh.read()
    except OSError as exc:
        raise ScenarioError(f"cannot read scenario '{a.scenario}': {exc.strerror}") from None
    run_for = load_scenario(sim, text)
    if a.ars:
        from .ars import ARS

        sim.ars = ARS(table)
    if a.seconds is not None:
        if not (math.isfinite(a.seconds) and 0 < a.seconds <= 86_400):
            raise ScenarioError("--seconds must be a number in (0, 86400]")
        run_for = a.seconds
    if run_for <= 0:
        run_for = 300.0
    if not sim.trains:
        print("note: the scenario defines no trains; only signaller commands will run", file=sys.stderr)
    sim.run(run_for)
    if a.json:
        print(json.dumps(sim.snapshot(), indent=2))
    else:
        for t, m in sim.events:
            if a.quiet and not (m.startswith("!!") or m.startswith("train") or m.startswith("REFUSED")
                                or m.startswith("ARS")):
                continue
            print(f"{t:8.1f}s  {m}")
        print("-" * 60)
        for tr in sim.trains.values():
            where = tr.exit_boundary if tr.state == "exited" else (tr.trail[-1][0] if tr.trail else tr.origin)
            ok = "" if tr.state != "exited" or not tr.dest or tr.dest == tr.exit_boundary else "  (MISROUTED)"
            print(f"train {tr.name:6s} {tr.state:9s} {where:8s} held at boundary {tr.held:5.0f}s  "
                  f"at a stand {tr.stood:5.0f}s{ok}")
        if sim.ars:
            for line in sim.ars.report():
                print(line)
        if sim.violations:
            print(f"{len(sim.accidents)} accident(s), {len(sim.violations) - len(sim.accidents)} incident(s):")
            for v in sim.violations:
                print(f"  {v}")
        else:
            print("no accidents or incidents")
    return 1 if sim.accidents else 0


def cmd_verify(a):
    from .verify import fault_matrix, verify

    table = generate_table(_load(a.layout))
    if a.fault_matrix:
        rows = fault_matrix(table, a.trains, a.max_states, strict=not a.physical)
        if a.json:
            print(json.dumps(rows, indent=2))
            return 0
        print(f"Fault-injection matrix for {table.layout.name} ({a.trains} train(s)):")
        for r in rows:
            verdict = "CAUGHT " if r["caught"] else ("masked " if r["complete"] else "unknown")
            print(f"  {verdict} {r['fault']:20s} {r['violation'] or 'no violation reachable: other locks cover it'}")
        return 0
    res = verify(table, a.trains, a.fault or [], a.max_states, manual_points=not a.no_manual_points,
                 strict=not a.physical)
    if a.json:
        print(json.dumps(res.to_dict(), indent=2))
    else:
        print(res.summary())
    if not res.safe:
        return 1
    return 0 if res.complete else 3


def cmd_audit(a):
    from .audit import audit, format_audit, load_hand_table

    table = generate_table(_load(a.layout))
    hand = load_hand_table(a.table)
    findings = audit(table, hand)
    print(format_audit(findings, table))
    return 1 if any(f.severity == "unsafe" for f in findings) else 0


def cmd_serve(a):
    from .server import serve

    serve(a.layout, a.host, a.port, scenario=a.scenario, ars=a.ars)
    return 0


def build_parser():
    p = argparse.ArgumentParser(prog="signalbox", description="Railway interlocking: tables, simulation, verification.")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("check", help="parse and validate a layout")
    s.add_argument("layout")
    s.set_defaults(fn=cmd_check)

    s = sub.add_parser("table", help="print the generated interlocking table")
    s.add_argument("layout")
    s.add_argument("--format", choices=["text", "md", "csv", "json"], default="text")
    s.add_argument("--reasons", action="store_true", help="explain every conflict")
    s.set_defaults(fn=cmd_table)

    s = sub.add_parser("run", help="run a scenario through the interlocking and train simulator")
    s.add_argument("layout")
    s.add_argument("scenario")
    s.add_argument("--seconds", type=float, help="override the scenario's run time")
    s.add_argument("--dt", type=float, default=0.5, help="simulation step in seconds (default 0.5)")
    s.add_argument("--ars", action="store_true", help="enable automatic route setting")
    s.add_argument("--fault", action="append", choices=sorted(FAULTS), help="inject an interlocking fault")
    s.add_argument("--quiet", action="store_true", help="only train events, refusals and violations")
    s.add_argument("--json", action="store_true")
    s.set_defaults(fn=cmd_run)

    s = sub.add_parser("verify", help="exhaustively check that no reachable state is unsafe")
    s.add_argument("layout")
    s.add_argument("--trains", type=int, default=2)
    s.add_argument("--fault", action="append", choices=sorted(FAULTS), help="inject an interlocking fault")
    s.add_argument("--fault-matrix", action="store_true", help="inject each fault in turn")
    s.add_argument("--max-states", type=int, default=300_000)
    s.add_argument("--physical", action="store_true", help="only report collisions/derailments, not unprotected moves")
    s.add_argument("--no-manual-points", action="store_true", help="signaller never swings points by hand")
    s.add_argument("--json", action="store_true")
    s.set_defaults(fn=cmd_verify)

    s = sub.add_parser("audit", help="compare a hand-written interlocking table (CSV) with the derived one")
    s.add_argument("layout")
    s.add_argument("table")
    s.set_defaults(fn=cmd_audit)

    s = sub.add_parser("serve", help="web signal-box panel")
    s.add_argument("layout")
    s.add_argument("--scenario", help="preload trains/commands from a scenario file")
    s.add_argument("--ars", action="store_true")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8765)
    s.set_defaults(fn=cmd_serve)
    return p


def main(argv=None):
    p = build_parser()
    a = p.parse_args(argv)
    if getattr(a, "trains", 1) is not None and getattr(a, "trains", 1) < 0:
        p.error("--trains must be >= 0")
    if getattr(a, "max_states", 1) is not None and getattr(a, "max_states", 1) < 1:
        p.error("--max-states must be >= 1")
    if getattr(a, "dt", 1) is not None and not (0 < getattr(a, "dt", 1) <= 5):
        p.error("--dt must be in (0, 5]")
    try:
        return a.fn(a)
    except (LayoutError, ScenarioError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    except BrokenPipeError:  # pragma: no cover
        return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
