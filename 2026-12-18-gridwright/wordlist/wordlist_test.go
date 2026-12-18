package wordlist

import (
	"strings"
	"testing"
)

func TestNormalize(t *testing.T) {
	cases := map[string]string{"ice cream": "ICECREAM", "Café au lait": "CAFEAULAIT", "straße": "STRASSE", "rock'n'roll": "ROCKNROLL", "e-mail": "EMAIL"}
	for in, want := range cases {
		if got, ok := Normalize(in); !ok || got != want {
			t.Errorf("Normalize(%q) = %q,%v want %q", in, got, ok, want)
		}
	}
	for _, bad := range []string{"R2D2", "日本", "", "  "} {
		if _, ok := Normalize(bad); ok {
			t.Errorf("Normalize(%q) should fail", bad)
		}
	}
}

func TestLoad(t *testing.T) {
	src := "# comment\nhello;\nworld;999\nWORLD;20\ncat;-5\ndog;abc\nice cream;60\n\nzzzzzzzzzzzzzzzzzzzzzzzz;10\n"
	l, err := Load(strings.NewReader(src))
	if err != nil {
		t.Fatal(err)
	}
	check := func(w string, score int) {
		t.Helper()
		got, ok := l.Lookup(w)
		if !ok || got.Score != score {
			t.Errorf("%s: got %+v %v, want score %d", w, got, ok, score)
		}
	}
	check("HELLO", DefaultScore) // empty score -> default
	check("WORLD", 100)          // clamped, and duplicate keeps the max
	check("CAT", 0)
	check("ICECREAM", 60)
	check(strings.Repeat("Z", 24), 10) // up to 25 letters are kept
	if _, ok := l.Lookup("DOG"); ok {
		t.Error("bad score line should be skipped")
	}
	if l.Stats.Duplicates != 1 || l.Stats.Skipped != 1 {
		t.Errorf("stats %+v", l.Stats)
	}
	if _, err := Load(strings.NewReader("# nothing\n")); err == nil {
		t.Error("empty list should error")
	}
}

func TestMatch(t *testing.T) {
	l, _ := Load(strings.NewReader("CROSS;90\nCROPS;60\nCHOPS;40\nCLOTS;20\nCRAB;50\n"))
	got, total, err := l.Match("c?o?s", 30, 0)
	if err != nil || total != 3 || got[0].Text != "CROSS" || got[2].Text != "CHOPS" {
		t.Fatalf("got %v %d %v", got, total, err)
	}
	if _, _, err := l.Match("c o s", 0, 0); err == nil {
		t.Error("spaces are not wildcards")
	}
	if got, total, _ := l.Match("?????????", 0, 0); total != 0 || got != nil {
		t.Error("no 9-letter words expected")
	}
}

func TestBitset(t *testing.T) {
	b := PrefixBitset(130, 70)
	if b.Count() != 70 || !b.Has(69) || b.Has(70) || b.NextFrom(70) != -1 || b.CountUpTo(5) < 5 {
		t.Fatal("prefix bitset wrong")
	}
	c := NewBitset(130)
	c.Set(129)
	c.Set(3)
	if c.First() != 3 || c.NextFrom(4) != 129 || b.AndCount(c) != 1 {
		t.Fatal("iteration wrong")
	}
}
