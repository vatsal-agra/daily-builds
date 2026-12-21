"""One test per REVIEW.md finding that a scenario can show."""
from helpers import ex, fx, run, table, table_from
from signalbox.layout import load_layout, parse_layout
from signalbox.tablegen import generate_table
from signalbox.verify import verify


def test_r1_long_approach_is_approach_locked():
    sim = run(fx("appr.sbx"), fx("appr2.scn"))
    assert not sim.accidents
    assert any("approach locked" in m for _, m in sim.events)


def test_r2_no_swing_in_front_of_train():
    sim = run(ex("ashby.sbx"), fx("swing.scn"))
    assert not sim.violations


def test_r4_overlaps_matter_to_the_verifier():
    t = table("ashby.sbx")
    for r in t.routes.values():
        r.overlap, r.overlap_points, r.flank, r.flank_for = [], {}, {}, {}
    assert not verify(t, 2).safe
    assert not verify(t, 2, strict=False).safe


def test_r5_r6_long_approach_verifies_safe():
    res = verify(generate_table(load_layout(fx("appr.sbx"))), 2)
    assert res.safe and res.complete


def test_r7_same_tick_entry():
    sim = run(fx("short.sbx"), fx("twin.scn"))
    assert not sim.violations


def test_r8_entry_speed_respects_red_signal():
    sim = run(fx("short.sbx"), fx("short.scn"))
    assert not sim.violations


def test_r9_entry_on_points_leg_waits():
    sim = run(fx("legb.sbx"), fx("legb.scn"))
    assert not sim.violations and sim.trains["A"].state == "waiting"


def test_r13_parser_hash_in_quotes():
    assert parse_layout('layout "Line #1"\ntrack T len=5\nboundary A at T.a\nboundary B at T.b\n').name == "Line #1"


def test_r15_vacuous_warning():
    t = table_from("track A len=300\ntrack B len=300\nlink A.b B.a\nlink B.b A.a\nsignal S1 at A.b\n")
    assert "vacuous" in verify(t, 2).summary()
