import os

from helpers import ex, run, table
from signalbox.audit import audit, format_audit, parse_hand_table
from signalbox.layout import LayoutError
from signalbox.tablegen import format_table
import pytest


def test_ars_runs_ashby_timetable():
    sim = run(ex("ashby.sbx"), ex("ashby_ars.scn"))
    assert not sim.violations
    assert all(t.state == "exited" and t.exit_boundary == t.dest for t in sim.trains.values())
    assert not sim.ars.deadlocks


def test_ars_detects_deadlock():
    sim = run(ex("ashby.sbx"), ex("ashby_deadlock.scn"))
    assert not sim.violations
    assert sim.ars.deadlocks and set(sim.ars.deadlocks[-1][1]) == {"E1", "E2", "W1", "W2"}
    assert any("DEADLOCK" in line for line in sim.ars.report())


def test_ars_plans():
    from signalbox.ars import ARS
    a = ARS(table("ashby.sbx"))
    assert a.plans("S1", "EAST")[0] in (["S1-S2", "S2-EAST"], ["S1-S3", "S3-EAST"])
    assert a.plans("S1", "WEST") == []


def test_audit_exact_table_is_clean():
    t = table("kelby.sbx")
    hand = parse_hand_table(format_table(t, "csv"))
    assert audit(t, hand) == []
    assert "no findings" in format_audit([], t)


def test_audit_proves_missing_conflict():
    t = table("kelby.sbx")
    with open(ex("kelby_hand.csv")) as fh:
        hand = parse_hand_table(fh.read())
    f = audit(t, hand)
    sev = [x.severity for x in f]
    assert sev == ["unsafe", "restrictive"]
    assert "S10-S12 x S16-S13" in f[0].message
    assert f[0].trace[0].startswith("verifier: COLLISION")


def test_audit_one_way_and_unknown_and_points():
    t = table("ashby.sbx")
    rows = format_table(t, "csv").splitlines()
    out = [rows[0]]
    for line in rows[1:]:
        cells = line.split(",")
        if cells[0] == "S1-S2":
            cells[8] = cells[8].replace("S4-S5", "")       # one-way omission
            cells[4] = "P1R"                               # wrong points
        out.append(",".join(cells))
    out.append("S9-S9,,,,,,,,")
    f = audit(t, parse_hand_table("\n".join(out)), prove=False)
    msgs = " | ".join(x.message for x in f)
    assert "listed only one way" in msgs and "does not exist" in msgs and "topology needs P1N" in msgs


def test_hand_table_errors():
    for bad in ["", "a,b\n1,2", "Route,Conflicts\nX,\nX,", "Route,Points,Conflicts\nX,P1Q,"]:
        with pytest.raises(LayoutError):
            parse_hand_table(bad)
