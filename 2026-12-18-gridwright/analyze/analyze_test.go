package analyze

import (
	"strings"
	"testing"

	"gridwright/grid"
	"gridwright/wordlist"
)

func TestAnalyze(t *testing.T) {
	wl, _ := wordlist.Load(strings.NewReader("SOFT;80\nHYDRO;40\nARDEN;20\nRILEY;30\nDAYS;90\nHARD;70\nSYRIA;60\nODLE;10\nFRENZY;5\nTOYS;50\nFIRE;50\nCAMPFIRE;50"))
	g, _ := grid.Parse("#SOFT\nHYDRO\nARDEN\nRILEY\nDAYS#")
	r := Analyze(g, wl, 3)
	if r.Entries != 10 || r.Total != 10 {
		t.Fatalf("entries %d/%d", r.Entries, r.Total)
	}
	if r.NotInList == 0 || len(r.Weakest) != 3 || r.Weakest[0].Score > r.Weakest[2].Score {
		t.Fatalf("weakest %+v notInList %d", r.Weakest, r.NotInList)
	}
	if r.Pangram || len(r.Missing) == 0 || len(r.Letters) != 26 {
		t.Fatal("letter stats")
	}
	sum := 0
	for _, b := range r.Histogram {
		sum += b.Count
	}
	if sum != r.Entries {
		t.Fatalf("histogram covers %d of %d", sum, r.Entries)
	}
	// stems
	st := stems([]Entry{{Word: "FIRE"}, {Word: "CAMPFIRE"}, {Word: "RACED"}, {Word: "RACERS"}, {Word: "CAT"}, {Word: "CATS"}})
	if len(st) != 2 {
		t.Fatalf("stems %v", st)
	}
	empty, _ := grid.Parse("....\n....")
	if e := Analyze(empty, wl, 3); e.Entries != 0 || e.Stems == nil || e.Weakest == nil {
		t.Fatalf("empty grid report %+v", e)
	}
}
