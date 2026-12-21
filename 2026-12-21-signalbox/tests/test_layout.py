import pytest
from helpers import ex
from signalbox.layout import LayoutError, load_layout, parse_layout

BASE = """layout "Mini"
track A len=100
track B len=100
link A.b B.a
boundary W at A.a
boundary E at B.b
signal S1 at A.b
"""


def test_examples_parse():
    a = load_layout(ex("ashby.sbx"))
    assert a.name == "Ashby Loop"
    assert len(a.elements) == 6 and a.points == ["P1", "P2"]
    assert len(a.signals) == 6 and a.signal_at[("T1", "b")] == "S1"
    k = load_layout(ex("kelby.sbx"))
    assert ("BAY", "b") in k.buffers
    assert k.can_exit("DE") and not k.can_enter("DE")


def test_quoted_hash_and_comments():
    L = parse_layout('layout "Line #1"  # trailing comment\n' + BASE.split("\n", 1)[1])
    assert L.name == "Line #1"


@pytest.mark.parametrize("bad,msg,line", [
    ("frobnicate X", "unknown statement", 8),
    ("track A len=5", "duplicate name 'A'", 8),
    ("track C len=-3", "positive finite", 8),
    ("track C len=abc", "len must be a number", 8),
    ("track C len=nan", "positive finite", 8),
    ("track C", "needs len=", 8),
    ("track C len=5 colour=red", "unknown attribute", 8),
    ("signal S2 at A.c", "has no end 'c'", 8),
    ("signal S2 at Z.a", "unknown element 'Z'", 8),
    ("signal S2 at A.b", "already has signal", 8),
    ("signal S2 at B.b", "faces boundary", 8),
    ("link A.b B.a", "already linked", 8),
    ('layout "unclosed', "cannot tokenise", 8),
    ("boundary X at A.a sideways", "entry, exit or both", 8),
])
def test_errors_have_positions(bad, msg, line):
    with pytest.raises(LayoutError) as ei:
        parse_layout(BASE + bad + "\n")
    assert msg in ei.value.message
    assert ei.value.line == line
    assert "^" in ei.value.format()


def test_dangling_end():
    with pytest.raises(LayoutError, match="not connected"):
        parse_layout("track A len=10\nboundary W at A.a\n")


def test_buffer_signal_and_empty():
    with pytest.raises(LayoutError, match="buffer"):
        parse_layout("track A len=10\nboundary W at A.a\nbuffer A.b\nsignal S at A.b\n")
    with pytest.raises(LayoutError, match="no track"):
        parse_layout("# nothing\n")
    with pytest.raises(LayoutError, match="cannot read"):
        load_layout("/nonexistent/x.sbx")


def test_warnings_disconnected():
    L = parse_layout(BASE + "track Z len=10\nboundary Z1 at Z.a\nboundary Z2 at Z.b\n")
    assert any("not connected" in w for w in L.warnings)


def test_entry_block():
    L = load_layout(ex("ashby.sbx"))
    assert L.entry_block("WEST") == ["T1"]
    L2 = parse_layout("track A len=10\ntrack B len=10\ntrack C len=10\nlink A.b B.a\nlink B.b C.a\n"
                      "boundary W at A.a\nboundary E at C.b\nsignal S at B.b\n")
    assert sorted(L2.entry_block("W")) == ["A", "B"]
