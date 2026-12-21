import pytest
from helpers import ex, fx, run, table
from signalbox.interlocking import Interlocking
from signalbox.sim import ScenarioError, Simulator, load_scenario


def test_crossing_scenario():
    sim = run(ex("ashby.sbx"), ex("ashby_cross.scn"))
    assert not sim.violations
    assert {t.name: (t.state, t.exit_boundary) for t in sim.trains.values()} == {
        "W1": ("exited", "WEST"), "E1": ("exited", "EAST")}
    assert all(v is None for v in sim.ixl.path_lock.values())  # everything released


def test_approach_locking_prevents_accident_and_fault_causes_one():
    ok = run(ex("ashby.sbx"), ex("ashby_approach.scn"))
    assert [v.kind for v in ok.violations] == ["spad"] and not ok.accidents
    bad = run(ex("ashby.sbx"), ex("ashby_approach.scn"), faults=["no_approach_lock"])
    assert {v.kind for v in bad.accidents} >= {"derailment"}


def test_braking_obeys_red_signal():
    t = table("ashby.sbx")
    sim = Simulator(Interlocking(t))
    sim.add_train("X", "WEST", "EAST", vmax=40)
    sim.run(120)
    tr = sim.trains["X"]
    assert tr.v == 0 and tr.trail[-1][0] == "T1" and not sim.violations
    assert 380 <= tr.head_off <= 400                # stopped just short of S1


@pytest.mark.parametrize("dt", [0.1, 0.5, 2.0, 5.0])
def test_substeps_keep_release_working(dt):
    t = table("ashby.sbx")
    sim = Simulator(Interlocking(t), dt=dt)
    load_scenario(sim, "train X from WEST to EAST length=10 speed=40\nat 0 set S1-S2\nat 0 set S2-EAST\n")
    sim.run(200)
    assert sim.trains["X"].state == "exited" and not sim.violations
    assert not sim.ixl.routes


def test_reverse_at_buffer():
    sim = run(ex("kelby.sbx"), ex("kelby_bay.scn"))
    b1 = sim.trains["B1"]
    assert b1.state == "exited" and b1.exit_boundary == "DW" and not sim.violations
    assert any("B1 reverses" in m for _, m in sim.events)


def test_reverse_refusals():
    t = table("ashby.sbx")
    sim = Simulator(Interlocking(t))
    sim.add_train("X", "WEST", "EAST")
    assert sim.reverse("X") == (False, "train X is waiting")
    assert not sim.reverse("nope")[0]


def test_scenario_errors():
    t = table("ashby.sbx")
    for bad, msg in [("train X from NOWHERE", "unknown boundary"), ("at 5 set S9-S9", "no such route"),
                     ("at -1 set S1-S2", "non-negative"), ("ars maybe", "ars on|off"),
                     ('at 0 set "S1', "cannot tokenise"), ("teleport X", "unknown command"),
                     ("train X from WEST speed=fast", "speed must be a number"),
                     ("train X from WEST\ntrain X from EAST", "duplicate train")]:
        with pytest.raises(ScenarioError, match=msg):
            load_scenario(Simulator(Interlocking(t)), bad)
    with pytest.raises(ScenarioError, match="exit-only"):
        load_scenario(Simulator(Interlocking(table("kelby.sbx"))), "train X from DE")


def test_stored_route_call():
    t = table("ashby.sbx")
    sim = Simulator(Interlocking(t))
    load_scenario(sim, "at 0 set S1-S2\nat 1 call S4-S5\nat 5 cancel S1-S2\n")
    sim.run(4)
    assert sim.stored == ["S4-S5"]
    sim.run(4)
    assert sim.stored == [] and "S4-S5" in sim.ixl.routes
