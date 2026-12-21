import pytest
from helpers import settle, table
from signalbox.interlocking import Interlocking


@pytest.fixture
def ixl():
    return Interlocking(table("ashby.sbx"))


def test_route_setting_and_aspects(ixl):
    assert ixl.request("S1-S2")
    assert ixl.aspects["S1"] == "Y"          # exit S2 at danger
    assert ixl.request("S2-EAST")
    assert ixl.aspects == {**ixl.aspects, "S1": "G", "S2": "G"}
    r = ixl.request("S4-S5")
    assert not r and "locked by route" in r.reason
    assert not ixl.request("nope")
    assert not ixl.request("S1-S2")


def test_points_move_then_detect(ixl):
    assert ixl.request("S1-S3")
    assert ixl.moving["P1"] == "R" and ixl.routes["S1-S3"].state == "setting"
    assert ixl.aspects["S1"] == "R"
    settle(ixl)
    assert ixl.pos["P1"] == "R" and ixl.routes["S1-S3"].state == "set" and ixl.aspects["S1"] == "Y"
    # locked points refuse a manual swing; free ones move
    assert not ixl.move_points("P1", "N")
    assert ixl.pos["P2"] == "R" and ixl.plocks["P2"] == {"S1-S3": "R"}  # trailing overlap set + locked
    assert not ixl.move_points("P2", "N")
    free = Interlocking(table("ashby.sbx"))
    assert free.move_points("P2", "R") and free.moving["P2"] == "R"
    free.occupy("P2", True)
    free.point_arrived("P2")
    assert not free.move_points("P2", "N")     # occupied points cannot move


def test_clear_check_and_replacement_and_sectional_release(ixl):
    ixl.occupy("T2", True)
    r = ixl.request("S1-S2")
    assert not r and "occupied" in r.reason
    ixl.occupy("T2", False)
    assert ixl.request("S1-S2")
    ixl.occupy("T1", True)
    ixl.occupy("P1", True)                    # train passes S1
    assert ixl.aspects["S1"] == "R" and ixl.routes["S1-S2"].entered
    ixl.occupy("T1", False)
    ixl.occupy("T2", True)
    ixl.occupy("P1", False)                   # P1 released behind the train
    assert ixl.path_lock["P1"] is None and "S1-S2" not in ixl.plocks["P1"]
    assert ixl.path_lock["T2"] == "S1-S2"
    assert ("S1-S2", "overlap") in ixl.timers
    ixl.timer_expired("S1-S2", "overlap")
    assert ixl.ov_lock["P2"] == {}
    ixl.occupy("P2", True)
    ixl.occupy("T2", False)
    assert "S1-S2" not in ixl.routes


def test_approach_locking(ixl):
    assert ixl.request("S1-S2")
    ixl.occupy("T1", True)                    # train approaching a cleared signal
    res = ixl.cancel("S1-S2")
    assert res and res.reason == "approach locked"
    assert ixl.aspects["S1"] == "R" and ixl.path_lock["P1"] == "S1-S2"
    assert not ixl.request("S1-S3")
    ixl.timer_expired("S1-S2", "approach")
    assert "S1-S2" not in ixl.routes and ixl.request("S1-S3")


def test_cancel_without_train_releases(ixl):
    assert ixl.request("S1-S2")
    assert ixl.cancel("S1-S2").reason == "released"
    assert all(v is None for v in ixl.path_lock.values())
    assert not ixl.cancel("S1-S2")


def test_overlap_swing_only_without_approaching_train():
    k = Interlocking(table("kelby.sbx"))
    assert k.request("S10-S12")
    settle(k)
    assert k.plocks["PC"] == {"S10-S12": "N"}            # facing overlap: as found
    assert k.request("S12-BAY.b")                       # swings PC
    assert k.plocks["PC"]["S10-S12"] == "R"
    k2 = Interlocking(table("kelby.sbx"))
    k2.request("S10-S12"); settle(k2)
    k2.occupy("D1", True)                               # train approaching cleared S10
    r = k2.request("S12-BAY.b")
    assert not r and "locked N by route S10-S12" in r.reason


def test_flank_lock_released_with_points():
    k = Interlocking(table("kelby.sbx"))
    k.request("S10-S12"); settle(k)
    assert k.plocks["PB"] == {"S10-S12": "N"}
    k.occupy("D1", True); k.occupy("PA", True); k.occupy("D1", False); k.occupy("D2", True); k.occupy("PA", False)
    assert "S10-S12" not in k.plocks["PB"]


def test_berth_release_into_buffer():
    k = Interlocking(table("kelby.sbx"))
    k.request("S12-BAY.b"); settle(k)
    k.occupy("D2", True); k.occupy("PC", True); k.occupy("D2", False); k.occupy("BAY", True); k.occupy("PC", False)
    assert ("S12-BAY.b", "berth") in k.timers
    k.timer_expired("S12-BAY.b", "berth")
    assert "S12-BAY.b" not in k.routes


def test_clone_and_key(ixl):
    ixl.request("S1-S3")
    c = ixl.clone()
    assert c.key() == ixl.key()
    settle(c)
    assert c.key() != ixl.key() and ixl.moving["P1"] == "R"


def test_unknown_fault():
    with pytest.raises(ValueError):
        Interlocking(table("ashby.sbx"), {"bogus"})


def test_hand_table_mode():
    t = table("ashby.sbx")
    ixl = Interlocking(t, conflict_table={r: set() for r in t.routes})
    assert ixl.request("S1-S2") and ixl.request("S4-S5")  # trusting an empty table is dangerous
