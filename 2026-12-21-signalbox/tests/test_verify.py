import pytest
from helpers import table
from signalbox.interlocking import FAULTS
from signalbox.verify import fault_matrix, verify


def test_ashby_safe_and_covered():
    res = verify(table("ashby.sbx"), 2)
    assert res.safe and res.complete and res.states > 10_000
    assert len(res.routes_set) == 8 and len(res.signals_cleared) == 6


def test_every_fault_caught_on_ashby():
    rows = fault_matrix(table("ashby.sbx"), 2)
    assert {r["fault"] for r in rows} == set(FAULTS)
    assert all(r["caught"] for r in rows), rows
    phys = fault_matrix(table("ashby.sbx"), 2, strict=False)
    assert all(r["caught"] for r in phys)
    assert any(r["violation"].startswith("COLLISION") for r in phys)


def test_counterexample_is_shortest_and_replayable():
    res = verify(table("ashby.sbx"), 2, ["no_conflict_check"], strict=False)
    assert not res.safe and res.violation.startswith("COLLISION")
    assert res.trace[0].startswith("signaller sets") and len(res.trace) <= 8


def test_bounded_result_is_labelled():
    res = verify(table("ashby.sbx"), 2, max_states=500)
    assert res.safe and not res.complete and "bounded" in res.summary()


def test_one_train_and_zero_trains():
    assert verify(table("ashby.sbx"), 1).safe
    r0 = verify(table("ashby.sbx"), 0)
    assert r0.safe and r0.complete


def test_bad_args():
    with pytest.raises(ValueError):
        verify(table("ashby.sbx"), 2, ["bogus"])
    with pytest.raises(ValueError):
        verify(table("ashby.sbx"), -1)
