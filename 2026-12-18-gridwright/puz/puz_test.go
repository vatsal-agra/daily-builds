package puz

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"gridwright/grid"
)

func sample(t *testing.T) *Puzzle {
	g, err := grid.Parse("#SOFT\nHYDRO\nARDEN\nRILEY\nDAYS#")
	if err != nil {
		t.Fatal(err)
	}
	n := len(g.Layout().Slots)
	clues := make([]string, n)
	for i := range clues {
		clues[i] = "Clue número " + string(rune('A'+i)) + " — “quoted”"
	}
	return &Puzzle{Grid: g, Clues: clues, Title: "Mini", Author: "Gridwright", Copyright: "© 2026", Notes: "A note"}
}

func TestPuzRoundTrip(t *testing.T) {
	p := sample(t)
	b, err := p.MarshalPuz()
	if err != nil {
		t.Fatal(err)
	}
	q, err := UnmarshalPuz(b)
	if err != nil {
		t.Fatal(err)
	}
	if q.Grid.String() != p.Grid.String() || q.Title != "Mini" || q.Notes != "A note" || q.Copyright != "© 2026" {
		t.Fatalf("round trip mismatch: %+v", q)
	}
	if q.Clues[0] != `Clue número A - "quoted"` {
		t.Fatalf("clue 0 = %q", q.Clues[0])
	}
	// Corrupting a clue byte must trip the checksum.
	bad := append([]byte{}, b...)
	bad[len(bad)-20] ^= 1
	if _, err := UnmarshalPuz(bad); err == nil || !strings.Contains(err.Error(), "checksum") {
		t.Fatalf("expected checksum error, got %v", err)
	}
}

// TestPuzpyOracle cross-checks our writer against the independent puzpy library
// (skipped when python3 or puzpy is unavailable).
func TestPuzpyOracle(t *testing.T) {
	if exec.Command("python3", "-c", "import puz").Run() != nil {
		t.Skip("puzpy not installed")
	}
	b, err := sample(t).MarshalPuz()
	if err != nil {
		t.Fatal(err)
	}
	f := filepath.Join(t.TempDir(), "x.puz")
	os.WriteFile(f, b, 0o644)
	script := `import puz,sys
p=puz.read(sys.argv[1])
assert p.solution=='.SOFTHYDROARDENRILEYDAYS.', p.solution
n=p.clue_numbering()
print(len(n.across), len(n.down), p.title, p.clues[0])
`
	out, err := exec.Command("python3", "-c", script, f).CombinedOutput()
	if err != nil {
		t.Fatalf("puzpy rejected our file: %v\n%s", err, out)
	}
	if !strings.HasPrefix(string(out), "5 5 Mini") {
		t.Fatalf("puzpy read: %s", out)
	}
}

func TestIpuzRoundTrip(t *testing.T) {
	p := sample(t)
	b, err := p.MarshalIpuz()
	if err != nil {
		t.Fatal(err)
	}
	q, err := UnmarshalIpuz(b)
	if err != nil {
		t.Fatal(err)
	}
	if q.Grid.String() != p.Grid.String() || strings.Join(q.Clues, "|") != strings.Join(p.Clues, "|") {
		t.Fatalf("ipuz mismatch:\n%s\n%v", q.Grid, q.Clues)
	}
}

func TestValidate(t *testing.T) {
	g, _ := grid.Parse("#SO.T\nHYDRO\nARDEN\nRILEY\nDAYS#")
	if _, err := (&Puzzle{Grid: g}).MarshalPuz(); err == nil {
		t.Fatal("expected error for incomplete grid")
	}
	if _, err := UnmarshalPuz([]byte("garbage")); err == nil {
		t.Fatal("expected error for garbage")
	}
}
