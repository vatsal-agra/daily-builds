package fill

import (
	"math/rand"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"gridwright/data"
	"gridwright/grid"
	"gridwright/wordlist"
)

var (
	wlOnce sync.Once
	wlBig  *wordlist.List
)

func big(t *testing.T) *wordlist.List {
	wlOnce.Do(func() {
		var err error
		wlBig, err = wordlist.Load(strings.NewReader(data.Words))
		if err != nil {
			panic(err)
		}
	})
	return wlBig
}

func mustParse(t *testing.T, s string) *grid.Grid {
	t.Helper()
	g, err := grid.Parse(s)
	if err != nil {
		t.Fatal(err)
	}
	return g
}

// validFill asserts every entry is a listed word, entries are distinct and
// every letter of the input grid survived.
func validFill(t *testing.T, in *grid.Grid, r *Result, wl *wordlist.List) {
	t.Helper()
	if r.Status != Filled {
		t.Fatalf("status %s: %s", r.Status, r.Message)
	}
	for i, c := range in.Cells {
		if in.IsLetter(i) && r.Grid.Cells[i] != c {
			t.Fatalf("pre-placed letter at %d overwritten", i)
		}
	}
	seen := map[string]bool{}
	for _, s := range r.Grid.Layout().Slots {
		w := r.Grid.Pattern(s)
		if strings.Contains(w, "?") {
			t.Fatalf("%s left incomplete", s.Name())
		}
		if _, ok := wl.Lookup(w); !ok && !in.Complete(s) {
			t.Fatalf("%s = %s not in list", s.Name(), w)
		}
		if seen[w] {
			t.Fatalf("duplicate %s", w)
		}
		seen[w] = true
	}
}

func TestFillStandard(t *testing.T) {
	wl := big(t)
	for _, f := range []string{"mini5.txt", "standard15.txt", "seeded15.txt"} {
		b, err := os.ReadFile("../examples/" + f)
		if err != nil {
			t.Fatal(err)
		}
		g := mustParse(t, string(b))
		r, err := Fill(g, wl, Options{MinScore: 35, Timeout: 30 * time.Second})
		if err != nil {
			t.Fatal(err)
		}
		validFill(t, g, r, wl)
		if r.MinScore < 35 {
			t.Errorf("%s: autofilled entry below min score: %d", f, r.MinScore)
		}
		t.Logf("%s: %s avg %.1f", f, r.Message, r.AvgScore)
	}
}

func TestStuckDiagnosis(t *testing.T) {
	b, _ := os.ReadFile("../examples/stuck15.txt")
	r, err := Fill(mustParse(t, string(b)), big(t), Options{MinScore: 40})
	if err != nil {
		t.Fatal(err)
	}
	if r.Status != Unfillable || len(r.Dead) != 1 || r.Dead[0].Name != "3-Down" || r.Dead[0].Pattern != "???Z" {
		t.Fatalf("%s %+v", r.Status, r.Dead)
	}
}

// Regression (review #3): filling a subset must not complete a duplicate
// through a non-target slot.
func TestOnlyNoDuplicates(t *testing.T) {
	wl, _ := wordlist.Load(strings.NewReader("TOE;90\nEVE;80\nTOT;70\nEVA;60\nTOA;50"))
	g := mustParse(t, "T#T\nO#O\n.V.\n")
	r, err := Fill(g, wl, Options{Only: []int{0}})
	if err != nil {
		t.Fatal(err)
	}
	if r.Status == Filled {
		ws := map[string]bool{}
		for _, e := range r.Entries {
			if ws[e.Word] && !strings.Contains(e.Word, "?") {
				t.Fatalf("duplicate %s in %+v", e.Word, r.Entries)
			}
			ws[e.Word] = true
		}
	}
}

// Regression (review #6): a dead slot elsewhere must not block a subset fill
// or the candidate panel.
func TestDeadSlotIsolation(t *testing.T) {
	wl := big(t)
	g := mustParse(t, ".....\n.....\n.....\n.....\nXQZ..")
	rep, err := Candidates(g, wl, 0, Options{MinScore: 30}, 10)
	if err != nil {
		t.Fatal(err)
	}
	if rep.ViableN == 0 || !rep.Consistent || len(rep.Excluded) == 0 {
		t.Fatalf("candidates blocked: viable=%d consistent=%v excluded=%v", rep.ViableN, rep.Consistent, rep.Excluded)
	}
	r, _ := Fill(g, wl, Options{MinScore: 30, Only: []int{0}})
	if r.Status != Filled || len(r.Excluded) == 0 {
		t.Fatalf("only-fill blocked: %s %s", r.Status, r.Message)
	}
	// The dead slot itself is reported as such.
	dead := g.Layout().CellSlots[20][0]
	rep, _ = Candidates(g, wl, dead, Options{MinScore: 30}, 10)
	if rep.ViableN != 0 || rep.Total != 0 {
		t.Fatalf("dead slot reported viable: %+v", rep)
	}
}

// Brute-force oracle: on random tiny wordlists, Fill's verdict must agree with
// exhaustive enumeration over an open 3x3 grid.
func TestBruteForceOracle(t *testing.T) {
	rng := rand.New(rand.NewSource(7))
	g := mustParse(t, "...\n...\n...")
	for trial := 0; trial < 300; trial++ {
		set := map[string]bool{}
		n := 8 + rng.Intn(25)
		for len(set) < n {
			set[string([]byte{"AEOST"[rng.Intn(5)], "AEINRT"[rng.Intn(6)], "ADEST"[rng.Intn(5)]})] = true
		}
		var words []string
		var src strings.Builder
		for w := range set {
			words = append(words, w)
			src.WriteString(w + "\n")
		}
		wl, _ := wordlist.Load(strings.NewReader(src.String()))
		want := false
	outer:
		for _, a := range words {
			for _, b := range words {
				for _, c := range words {
					if a == b || b == c || a == c {
						continue
					}
					d := []string{string([]byte{a[0], b[0], c[0]}), string([]byte{a[1], b[1], c[1]}), string([]byte{a[2], b[2], c[2]})}
					all := map[string]bool{a: true, b: true, c: true}
					ok := true
					for _, x := range d {
						if !set[x] || all[x] {
							ok = false
							break
						}
						all[x] = true
					}
					if ok {
						want = true
						break outer
					}
				}
			}
		}
		r, err := Fill(g, wl, Options{Timeout: 10 * time.Second, Seed: int64(trial)})
		if err != nil {
			t.Fatal(err)
		}
		if got := r.Status == Filled; got != want {
			t.Fatalf("trial %d: fill says %s, brute force says %v (words %v)", trial, r.Status, want, words)
		}
		if r.Status == GaveUp {
			t.Fatalf("trial %d gave up", trial)
		}
		if want {
			validFill(t, g, r, wl)
		}
	}
}

func TestCancel(t *testing.T) {
	g, _ := grid.New(15, 15) // wide open: hopeless, so only cancel stops it
	ch := make(chan struct{})
	go func() { time.Sleep(150 * time.Millisecond); close(ch) }()
	start := time.Now()
	r, err := Fill(g, big(t), Options{MinScore: 60, Cancel: ch, Timeout: time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	if time.Since(start) > 5*time.Second || (r.Status != GaveUp && r.Status != Unfillable) {
		t.Fatalf("cancel ignored: %s after %v", r.Status, time.Since(start))
	}
}

func TestOnlyBadSlot(t *testing.T) {
	if _, err := Fill(mustParse(t, "...\n...\n..."), big(t), Options{Only: []int{99}}); err == nil {
		t.Fatal("expected error")
	}
}
