import json

from helpers import table, table_from
from signalbox.tablegen import format_table


def test_ashby_routes():
    t = table("ashby.sbx")
    assert sorted(t.routes) == sorted(["S1-S2", "S1-S3", "S2-EAST", "S3-EAST", "S4-S5", "S4-S6", "S5-WEST", "S6-WEST"])
    r = t.routes["S1-S3"]
    assert r.sections == ["P1", "T3"] and r.points == {"P1": "R"}
    # overlap through trailing points P2 is fixed for the leg the train runs in on
    assert r.overlap_sections == ["P2"] and r.overlap_points == {"P2": "R"}
    assert r.approach == ["T1"]
    assert t.routes["S2-EAST"].approach == ["T2", "P1", "T1"]


def test_conflicts_symmetric_and_reasoned():
    t = table("ashby.sbx")
    for r in t.routes.values():
        for o in r.conflicts:
            assert r.id in t.routes[o].conflicts
            assert r.conflict_reasons[o] == t.routes[o].conflict_reasons[r.id]
    assert "S4-S5" in t.routes["S1-S2"].conflicts           # head-on in T2
    assert "S2-EAST" not in t.routes["S1-S2"].conflicts     # same train continuing
    assert "share section T2" in t.routes["S1-S2"].conflict_reasons["S4-S5"]


def test_kelby_flank_buffer_and_facing_overlap():
    t = table("kelby.sbx")
    r = t.routes["S10-S12"]
    assert r.flank == {"PB": "N"} and r.flank_for == {"PB": "PA"}
    assert r.overlap_points == {"PC": None}  # facing: locked as found
    b = t.routes["S12-BAY.b"]
    assert b.exit_kind == "buffer" and b.overlap == []
    # exit-only boundaries never start routes into them backwards
    assert not any(x.exit == "DW" and x.exit_kind == "boundary" and x.entry == "S10" for x in t.routes.values())
    assert set(t.routes["S20-UW"].flank) == {"PA"}


def test_parallel_paths_get_suffixes():
    t = table_from("""track A len=100
points P len=10
points Q len=10
track M len=100
track N len=100 lane=1
track B len=100
link A.b P.toe
link P.n M.a
link P.r N.a
link M.b Q.n
link N.b Q.r
link Q.toe B.a
boundary W at A.a
boundary E at B.b
signal S1 at A.b
""")
    assert sorted(t.routes) == ["S1-E(A)", "S1-E(B)"]
    assert "same entry signal" in t.routes["S1-E(A)"].conflict_reasons["S1-E(B)"]


def test_formats():
    t = table("ashby.sbx")
    assert format_table(t).startswith("Interlocking table: Ashby Loop (8 routes)")
    md = format_table(t, "md")
    assert md.splitlines()[0].startswith("| Route |") and len(md.splitlines()) == 10
    csv = format_table(t, "csv")
    assert csv.splitlines()[0].startswith("Route,Entry,Exit")
    json.dumps(t.to_dict())
    no_sig = table_from("track A len=10\nboundary W at A.a\nboundary E at A.b\n")
    assert "no routes" in format_table(no_sig)


def test_circle_terminates():
    t = table_from("track A len=300\ntrack B len=300\nlink A.b B.a\nlink B.b A.a\nsignal S1 at A.b\n")
    assert list(t.routes) == ["S1-S1"]
