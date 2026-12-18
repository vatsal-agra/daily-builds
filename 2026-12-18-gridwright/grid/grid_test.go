package grid

import (
	"encoding/json"
	"strings"
	"testing"
)

func codes(r Report) string {
	var c []string
	for _, is := range r.Issues {
		c = append(c, is.Code)
	}
	return strings.Join(c, ",")
}

func TestParse(t *testing.T) {
	g, err := Parse("; comment\r\n#a.\r\n...\r\n.B#\r\n")
	if err != nil || g.W != 3 || g.H != 3 || g.String() != "#A.\n...\n.B#\n" {
		t.Fatalf("%v %v", g, err)
	}
	for _, bad := range []string{"", "...\n..", "..x\n%..", strings.Repeat(".", 30)} {
		if _, err := Parse(bad); err == nil {
			t.Errorf("Parse(%q) should fail", bad)
		}
	}
}

func TestLayoutNumbering(t *testing.T) {
	g, _ := Parse("#....\n.....\n.....\n.....\n....#")
	L := g.Layout()
	if len(L.Slots) != 10 {
		t.Fatalf("slots %d", len(L.Slots))
	}
	want := []int{0, 1, 2, 3, 4, 5, 0, 0, 0, 0}
	for i, n := range want {
		if L.Numbers[i] != n {
			t.Fatalf("numbers %v", L.Numbers[:10])
		}
	}
	if L.Slots[0].Name() != "1-Across" || L.Slots[5].Name() != "1-Down" || L.Slots[5].Len != 5 {
		t.Fatalf("%+v", L.Slots[5])
	}
}

func TestCheck(t *testing.T) {
	ok, _ := Parse("#....\n.....\n.....\n.....\n....#")
	if r := ok.Check(DefaultRules); len(r.Issues) != 0 {
		t.Fatalf("mini should be clean (no density warnings on minis): %v", r.Issues)
	}
	bad, _ := Parse("#...#\n....#\n##.##\n.#...\n.#...")
	got := codes(bad.Check(DefaultRules))
	for _, c := range []string{"symmetry", "connectivity", "short-entry", "unchecked"} {
		if !strings.Contains(got, c) {
			t.Errorf("missing %s in %s", c, got)
		}
	}
	dup, _ := Parse("CAT\nA.A\nTAC")
	if !strings.Contains(codes(dup.Check(DefaultRules)), "duplicate") {
		// CAT across and CAT down
		t.Error("duplicate entries not reported")
	}
	open15, _ := New(15, 15)
	r := open15.Check(DefaultRules)
	if r.Stats.MaxWords != 78 || !r.OK() {
		t.Errorf("open 15x15: %+v", r)
	}
	b, _ := json.Marshal(r.Stats)
	if !strings.Contains(string(b), `"width":15`) {
		t.Errorf("stats json: %s", b)
	}
	none, _ := Parse("###\n###")
	if codes(none.Check(DefaultRules)) != "no-white" {
		t.Error("all-block grid")
	}
}

