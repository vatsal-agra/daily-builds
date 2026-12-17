// Package menu does crib dragging and builds Turing "menus": the letter graph
// formed by aligning a guessed plaintext (crib) under the ciphertext.
package menu

import (
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
)

// Edge says: at message index Offset, plaintext letter A enciphered to B
// (equivalently B to A — the Enigma scrambler is an involution).
type Edge struct {
	A, B   int
	Offset int
}

// Menu is a set of crib edges from one window of the crib.
type Menu struct {
	CribPos    int    // message index where the crib starts
	Start      int    // message index of the first edge in the window
	Len        int    // number of edges (window length)
	Edges      []Edge // one per window letter, in message order
	TestLetter int    // letter whose cable feeds the test register
	Letters    int    // distinct letters in the menu
	Components int    // connected components of the letter graph
	Loops      int    // cycle rank = edges - letters + components
	TestLoops  int    // loops in the test letter's own component
	TestSize   int    // letters in the test letter's own component
	EstStops   float64
}

// Clean upper-cases and keeps A-Z.
func Clean(s string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(s) {
		if r >= 'A' && r <= 'Z' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// Positions returns every crib position not ruled out by the Enigma's
// fundamental flaw: no letter ever enciphers to itself.
func Positions(cipher, crib string) []int {
	var out []int
	for p := 0; p+len(crib) <= len(cipher); p++ {
		ok := true
		for i := 0; i < len(crib); i++ {
			if cipher[p+i] == crib[i] {
				ok = false
				break
			}
		}
		if ok {
			out = append(out, p)
		}
	}
	return out
}

// Crash returns the crib indices that collide with the ciphertext at pos.
func Crash(cipher, crib string, pos int) []int {
	var out []int
	for i := 0; i < len(crib) && pos+i < len(cipher); i++ {
		if cipher[pos+i] == crib[i] {
			out = append(out, i)
		}
	}
	return out
}

// Build makes a menu from crib letters [from, from+length) of a crib placed
// at message index pos.
func Build(cipher, crib string, pos, from, length int) (Menu, error) {
	if pos < 0 || pos+len(crib) > len(cipher) {
		return Menu{}, fmt.Errorf("crib of %d letters does not fit at position %d of a %d-letter message", len(crib), pos, len(cipher))
	}
	if from < 0 || length < 1 || from+length > len(crib) {
		return Menu{}, errors.New("menu window outside the crib")
	}
	if c := Crash(cipher, crib, pos); len(c) > 0 {
		return Menu{}, fmt.Errorf("crib crashes at position %d: letter %c would encipher to itself (crib index %d)", pos, crib[c[0]], c[0])
	}
	m := Menu{CribPos: pos, Start: pos + from, Len: length}
	for i := from; i < from+length; i++ {
		m.Edges = append(m.Edges, Edge{A: int(crib[i] - 'A'), B: int(cipher[pos+i] - 'A'), Offset: pos + i})
	}
	m.analyse()
	return m, nil
}

func (m *Menu) analyse() {
	parent := make([]int, 26)
	for i := range parent {
		parent[i] = i
	}
	var find func(int) int
	find = func(x int) int {
		for parent[x] != x {
			parent[x] = parent[parent[x]]
			x = parent[x]
		}
		return x
	}
	deg := make([]int, 26)
	used := make([]bool, 26)
	for _, e := range m.Edges {
		used[e.A], used[e.B] = true, true
		deg[e.A]++
		deg[e.B]++
		parent[find(e.A)] = find(e.B)
	}
	compSize := map[int]int{}
	compEdges := map[int]int{}
	m.Letters = 0
	for l := 0; l < 26; l++ {
		if used[l] {
			m.Letters++
			compSize[find(l)]++
		}
	}
	for _, e := range m.Edges {
		compEdges[find(e.A)]++
	}
	m.Components = len(compSize)
	m.Loops = len(m.Edges) - m.Letters + m.Components
	// Test letter: highest degree inside the strongest component (most
	// edges, loops counted twice), as Bletchley operators chose it.
	best, bestKey := -1, [3]int{-1, -1, -1}
	for l := 0; l < 26; l++ {
		if !used[l] {
			continue
		}
		r := find(l)
		key := [3]int{compEdges[r] - compSize[r] + 1, compSize[r], deg[l]}
		str := func(k [3]int) int { return k[1] - 1 + 2*k[0] }
		if bestKey[0] < 0 || str(key) > str(bestKey) || (str(key) == str(bestKey) && (key[0] > bestKey[0] || (key[0] == bestKey[0] && key[2] > bestKey[2]))) {
			best, bestKey = l, key
		}
	}
	m.TestLetter = best
	// Turing's rule of thumb: of the 26 stecker hypotheses for the test
	// letter, each independent loop survives with probability ~1/26, so the
	// expected number of (false) stops per wheel order per turnover
	// hypothesis without the diagonal board is 17576 · 26 · 26^-loops,
	// capped at one stop per position.
	loops := bestKey[0]
	m.TestLoops = loops
	m.TestSize = bestKey[1]
	m.EstStops = 17576 * math.Min(1, 26*math.Pow(26, -float64(loops)))
}

// DefaultLen is the default longest menu window; MaxLen is the longest the
// Bombe's wheel-motion model supports (one revolution of the fast wheel).
const (
	DefaultLen = 20
	MaxLen     = 26
)

// Best picks the menu window (at most maxLen letters) with the most loops in
// the test letter's component, then the most letters, then the shortest
// window (fewer middle-wheel turnover hypotheses).
func Best(cipher, crib string, pos, maxLen int) (Menu, error) {
	if len(crib) == 0 {
		return Menu{}, errors.New("empty crib")
	}
	if maxLen <= 0 {
		maxLen = DefaultLen
	}
	if maxLen > MaxLen {
		maxLen = MaxLen
	}
	if maxLen > len(crib) {
		maxLen = len(crib)
	}
	var best Menu
	found := false
	for from := 0; from < len(crib); from++ {
		for l := 1; l <= maxLen && from+l <= len(crib); l++ {
			m, err := Build(cipher, crib, pos, from, l)
			if err != nil {
				return Menu{}, err
			}
			if !found || better(m, best) {
				best, found = m, true
			}
		}
	}
	return best, nil
}

// Strength is the ranking score of a menu: the constraints that reach the
// test register directly — edges in the test letter's component, with every
// closed loop counted again because a loop is what lets the Bombe reject a
// position outright. (A lone double edge T-V is one loop but only two
// edges; a ten-letter tree touching the test letter beats it easily.)
func (m Menu) Strength() int {
	return (m.TestSize - 1 + m.TestLoops) + m.TestLoops
}

// better ranks menus the way the Bombe experiences them: strength first,
// then loops elsewhere (they still help through the diagonal board), then
// letters, and finally a shorter window (fewer turnover hypotheses).
func better(a, b Menu) bool {
	if a.Strength() != b.Strength() {
		return a.Strength() > b.Strength()
	}
	if a.Loops != b.Loops {
		return a.Loops > b.Loops
	}
	if a.Letters != b.Letters {
		return a.Letters > b.Letters
	}
	return a.Len < b.Len
}

// Candidate is a crib position with the quality of its best menu.
type Candidate struct {
	Pos  int
	Menu Menu
}

// Drag returns all non-crashing crib positions, best menus first.
func Drag(cipher, crib string, maxLen int) []Candidate {
	var out []Candidate
	for _, p := range Positions(cipher, crib) {
		m, err := Best(cipher, crib, p, maxLen)
		if err == nil {
			out = append(out, Candidate{p, m})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return better(out[i].Menu, out[j].Menu) })
	return out
}

// Describe renders the menu as text: edges and statistics.
func (m Menu) Describe() string {
	var b strings.Builder
	fmt.Fprintf(&b, "menu: %d edges (message %d..%d), %d letters, %d component(s), %d loop(s) (%d in the test letter's component), test letter %c\n",
		m.Len, m.Start, m.Start+m.Len-1, m.Letters, m.Components, m.Loops, m.TestLoops, 'A'+m.TestLetter)
	for _, e := range m.Edges {
		fmt.Fprintf(&b, "  %3d  %c-%c\n", e.Offset, 'A'+e.A, 'A'+e.B)
	}
	fmt.Fprintf(&b, "Turing estimate (no diagonal board): ~%.0f false stops per wheel order per wheel-motion hypothesis\n", m.EstStops)
	return b.String()
}
