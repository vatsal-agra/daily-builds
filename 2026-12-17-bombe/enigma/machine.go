package enigma

import (
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// Key is a complete daily key + message setting.
// Index 0 is the leftmost (slow) wheel, 2 the rightmost (fast) wheel.
type Key struct {
	Reflector string
	Greek     string // "" for 3-rotor machines, else BETA or GAMMA (M4)
	GreekRing int
	GreekPos  int
	Rotors    [3]string
	Rings     [3]int // Ringstellung, 0 = A / 01
	Positions [3]int // Grundstellung / message key as shown in the windows
	Plugboard Plugboard
}

// Plugboard is the Steckerbrett as an involution on 0..25.
type Plugboard [26]int

// IdentityPlugboard returns a plugboard with no cables.
func IdentityPlugboard() Plugboard {
	var p Plugboard
	for i := range p {
		p[i] = i
	}
	return p
}

// ParsePlugboard parses "AV BS CG" (pairs separated by spaces or commas).
func ParsePlugboard(s string) (Plugboard, error) {
	p := IdentityPlugboard()
	s = strings.ToUpper(strings.TrimSpace(s))
	if s == "" || s == "-" {
		return p, nil
	}
	fields := strings.FieldsFunc(s, func(r rune) bool { return r == ' ' || r == ',' || r == '\t' })
	for _, f := range fields {
		if len(f) != 2 || f[0] < 'A' || f[0] > 'Z' || f[1] < 'A' || f[1] > 'Z' {
			return p, fmt.Errorf("plugboard pair %q must be two letters A-Z", f)
		}
		a, b := int(f[0]-'A'), int(f[1]-'A')
		if a == b {
			return p, fmt.Errorf("plugboard pair %q connects a letter to itself", f)
		}
		if p[a] != a || p[b] != b {
			return p, fmt.Errorf("plugboard letter reused in pair %q", f)
		}
		p[a], p[b] = b, a
	}
	return p, nil
}

// Pairs returns the cables as sorted two-letter strings.
func (p Plugboard) Pairs() []string {
	var out []string
	for a := 0; a < 26; a++ {
		if b := p[a]; b > a {
			out = append(out, string(rune('A'+a))+string(rune('A'+b)))
		}
	}
	sort.Strings(out)
	return out
}

// String formats the plugboard as "AB CD ..." (or "-" when empty).
func (p Plugboard) String() string {
	pr := p.Pairs()
	if len(pr) == 0 {
		return "-"
	}
	return strings.Join(pr, " ")
}

// Valid reports whether p is an involution on 0..25.
func (p Plugboard) Valid() bool {
	for a := 0; a < 26; a++ {
		if p[a] < 0 || p[a] > 25 || p[p[a]] != a {
			return false
		}
	}
	return true
}

type wheel struct {
	fwd, bwd [26]int
	notch    uint32 // bit set of window positions that carry the next wheel
}

func makeWheel(wiring string, notches string) wheel {
	var w wheel
	for i := 0; i < 26; i++ {
		o := int(wiring[i] - 'A')
		w.fwd[i] = o
		w.bwd[o] = i
	}
	for _, c := range notches {
		w.notch |= 1 << uint(c-'A')
	}
	return w
}

// Machine is a configured Enigma. It is not safe for concurrent use.
type Machine struct {
	key    Key
	wheels [3]wheel
	greek  *wheel
	refl   [26]int
	pos    [3]int
	greekP int
}

// New validates k and builds a machine set to its start positions.
func New(k Key) (*Machine, error) {
	m := &Machine{key: k}
	r, ok := Reflectors[strings.ToUpper(k.Reflector)]
	if !ok {
		return nil, fmt.Errorf("unknown reflector %q (have A, B, C, B-THIN, C-THIN)", k.Reflector)
	}
	thin := strings.HasSuffix(strings.ToUpper(k.Reflector), "THIN")
	if k.Greek != "" {
		if spec, ok := Rotors[strings.ToUpper(k.Greek)]; !ok || !spec.Greek {
			return nil, fmt.Errorf("the first of four wheels must be a Greek wheel (BETA or GAMMA), not %q", k.Greek)
		}
	}
	if k.Greek == "" && thin {
		return nil, errors.New("thin reflectors need a Greek wheel (BETA or GAMMA): use an M4 key")
	}
	if k.Greek != "" && !thin {
		return nil, errors.New("a Greek wheel requires a thin reflector (B-THIN or C-THIN)")
	}
	for i := 0; i < 26; i++ {
		m.refl[i] = int(r[i] - 'A')
	}
	seen := map[string]bool{}
	for i, name := range k.Rotors {
		spec, ok := Rotors[strings.ToUpper(name)]
		if !ok || spec.Greek {
			return nil, fmt.Errorf("unknown wheel %q (have I-VIII)", name)
		}
		if seen[spec.Name] {
			return nil, fmt.Errorf("wheel %s used twice", spec.Name)
		}
		seen[spec.Name] = true
		m.wheels[i] = makeWheel(spec.Wiring, spec.Notches)
	}
	if k.Greek != "" {
		spec, ok := Rotors[strings.ToUpper(k.Greek)]
		if !ok || !spec.Greek {
			return nil, fmt.Errorf("unknown Greek wheel %q (have BETA, GAMMA)", k.Greek)
		}
		g := makeWheel(spec.Wiring, "")
		m.greek = &g
	}
	for i := 0; i < 3; i++ {
		if k.Rings[i] < 0 || k.Rings[i] > 25 || k.Positions[i] < 0 || k.Positions[i] > 25 {
			return nil, errors.New("ring settings and positions must be in 0..25")
		}
	}
	if k.GreekRing < 0 || k.GreekRing > 25 || k.GreekPos < 0 || k.GreekPos > 25 {
		return nil, errors.New("greek ring/position must be in 0..25")
	}
	if !k.Plugboard.Valid() {
		return nil, errors.New("plugboard is not a valid set of pairs")
	}
	m.Reset()
	return m, nil
}

// MustNew is New that panics on error (for tests and fixed configurations).
func MustNew(k Key) *Machine {
	m, err := New(k)
	if err != nil {
		panic(err)
	}
	return m
}

// Reset returns the wheels to the key's start positions.
func (m *Machine) Reset() {
	m.pos = m.key.Positions
	m.greekP = m.key.GreekPos
}

// Key returns the configuration the machine was built with.
func (m *Machine) Key() Key { return m.key }

// Positions returns the current window letters (left, middle, right).
func (m *Machine) Positions() [3]int { return m.pos }

// SetPositions moves the wheels to the given window positions.
func (m *Machine) SetPositions(p [3]int) { m.pos = p }

// Step advances the wheels exactly as one key press does, including the
// double-stepping anomaly of the middle wheel.
func (m *Machine) Step() {
	midAtNotch := m.wheels[1].notch&(1<<uint(m.pos[1])) != 0
	rightAtNotch := m.wheels[2].notch&(1<<uint(m.pos[2])) != 0
	if midAtNotch {
		m.pos[0] = (m.pos[0] + 1) % 26
		m.pos[1] = (m.pos[1] + 1) % 26
	} else if rightAtNotch {
		m.pos[1] = (m.pos[1] + 1) % 26
	}
	m.pos[2] = (m.pos[2] + 1) % 26
}

func mod26(x int) int {
	x %= 26
	if x < 0 {
		x += 26
	}
	return x
}

func through(w *wheel, c, off int, fwd bool) int {
	if fwd {
		return mod26(w.fwd[mod26(c+off)] - off)
	}
	return mod26(w.bwd[mod26(c+off)] - off)
}

// Scramble maps a letter through the wheels and reflector at the current
// positions WITHOUT stepping and without the plugboard.
func (m *Machine) Scramble(c int) int {
	var off [3]int
	for i := 0; i < 3; i++ {
		off[i] = m.pos[i] - m.key.Rings[i]
	}
	c = through(&m.wheels[2], c, off[2], true)
	c = through(&m.wheels[1], c, off[1], true)
	c = through(&m.wheels[0], c, off[0], true)
	if m.greek != nil {
		goff := m.greekP - m.key.GreekRing
		c = through(m.greek, c, goff, true)
		c = m.refl[c]
		c = through(m.greek, c, goff, false)
	} else {
		c = m.refl[c]
	}
	c = through(&m.wheels[0], c, off[0], false)
	c = through(&m.wheels[1], c, off[1], false)
	c = through(&m.wheels[2], c, off[2], false)
	return c
}

// PressKey steps the wheels and enciphers one letter 0..25.
func (m *Machine) PressKey(c int) int {
	m.Step()
	p := m.key.Plugboard
	return p[m.Scramble(p[c])]
}

// Encrypt enciphers (or deciphers — Enigma is reciprocal) text. Letters are
// upper-cased; every non-letter is dropped, as an operator would.
func (m *Machine) Encrypt(text string) string {
	var b strings.Builder
	for _, r := range text {
		if r >= 'a' && r <= 'z' {
			r -= 'a' - 'A'
		}
		if r < 'A' || r > 'Z' {
			continue
		}
		b.WriteByte(byte('A' + m.PressKey(int(r-'A'))))
	}
	return b.String()
}

// Clean upper-cases text and keeps only A-Z.
func Clean(text string) string {
	var b strings.Builder
	for _, r := range text {
		if r >= 'a' && r <= 'z' {
			r -= 'a' - 'A'
		}
		if r >= 'A' && r <= 'Z' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// ---- key text format -------------------------------------------------------

// String formats a key as e.g. "B I-II-III rings AAA pos AAA plug AB CD".
// M4 keys are "B-THIN BETA-I-II-III rings AAAA pos AAAA plug ...".
func (k Key) String() string {
	letters := func(g int, a [3]int, withG bool) string {
		s := ""
		if withG {
			s += string(rune('A' + g))
		}
		for _, x := range a {
			s += string(rune('A' + x))
		}
		return s
	}
	rot := strings.Join(k.Rotors[:], "-")
	if k.Greek != "" {
		rot = k.Greek + "-" + rot
	}
	return fmt.Sprintf("%s %s rings %s pos %s plug %s", k.Reflector, rot,
		letters(k.GreekRing, k.Rings, k.Greek != ""), letters(k.GreekPos, k.Positions, k.Greek != ""),
		k.Plugboard.String())
}

func parseLetters(s string, n int, what string) ([]int, error) {
	s = strings.ToUpper(strings.TrimSpace(s))
	// Accept numeric form "01-21-12" / "1 21 12".
	if strings.ContainsAny(s, "0123456789") {
		parts := strings.FieldsFunc(s, func(r rune) bool { return r == '-' || r == ' ' || r == ',' || r == '.' })
		if len(parts) != n {
			return nil, fmt.Errorf("%s needs %d values, got %q", what, n, s)
		}
		out := make([]int, n)
		for i, p := range parts {
			v, err := strconv.Atoi(p)
			if err != nil || v < 1 || v > 26 {
				return nil, fmt.Errorf("%s value %q must be 1..26 or a letter", what, p)
			}
			out[i] = v - 1
		}
		return out, nil
	}
	if len(s) != n {
		return nil, fmt.Errorf("%s needs %d letters, got %q", what, n, s)
	}
	out := make([]int, n)
	for i := 0; i < n; i++ {
		if s[i] < 'A' || s[i] > 'Z' {
			return nil, fmt.Errorf("%s %q must be letters A-Z", what, s)
		}
		out[i] = int(s[i] - 'A')
	}
	return out, nil
}

// ParseKey parses the fields of a key. rotors is "I-II-III" or
// "BETA-I-II-III" (M4). rings/pos are letters ("AAA") or numbers ("01-01-01").
func ParseKey(reflector, rotors, rings, pos, plug string) (Key, error) {
	var k Key
	k.Reflector = strings.ToUpper(strings.TrimSpace(reflector))
	if k.Reflector == "" {
		k.Reflector = "B"
	}
	names := strings.FieldsFunc(strings.ToUpper(rotors), func(r rune) bool { return r == '-' || r == ' ' || r == ',' })
	n := 3
	switch len(names) {
	case 3:
	case 4:
		k.Greek = names[0]
		names = names[1:]
		n = 4
	default:
		return k, fmt.Errorf("wheel order %q must name 3 wheels (or 4 for M4, Greek first)", rotors)
	}
	copy(k.Rotors[:], names)
	if strings.TrimSpace(rings) == "" {
		rings = strings.Repeat("A", n)
	}
	if strings.TrimSpace(pos) == "" {
		pos = strings.Repeat("A", n)
	}
	rv, err := parseLetters(rings, n, "ring setting")
	if err != nil {
		return k, err
	}
	pv, err := parseLetters(pos, n, "start position")
	if err != nil {
		return k, err
	}
	if n == 4 {
		k.GreekRing, k.GreekPos = rv[0], pv[0]
		rv, pv = rv[1:], pv[1:]
	}
	copy(k.Rings[:], rv)
	copy(k.Positions[:], pv)
	k.Plugboard, err = ParsePlugboard(plug)
	if err != nil {
		return k, err
	}
	if _, err := New(k); err != nil {
		return k, err
	}
	return k, nil
}

// ---- helpers for cryptanalysis ----------------------------------------------

// NotchMask returns the carry-window bit set of a (non-Greek) wheel.
func NotchMask(name string) uint32 {
	var m uint32
	for _, c := range Rotors[strings.ToUpper(name)].Notches {
		m |= 1 << uint(c-'A')
	}
	return m
}

// StepPositions is the pure stepping function: the window positions after
// one key press, given the notch masks of the middle and right wheels.
func StepPositions(midNotch, rightNotch uint32, p [3]int) [3]int {
	if midNotch&(1<<uint(p[1])) != 0 {
		p[0] = (p[0] + 1) % 26
		p[1] = (p[1] + 1) % 26
	} else if rightNotch&(1<<uint(p[2])) != 0 {
		p[1] = (p[1] + 1) % 26
	}
	p[2] = (p[2] + 1) % 26
	return p
}

// PrevPositions returns every window state that steps into p in one key
// press (usually one; the double-step makes some states have two
// predecessors and some none).
func PrevPositions(midNotch, rightNotch uint32, p [3]int) [][3]int {
	var out [][3]int
	for dl := 0; dl <= 1; dl++ {
		for dm := 0; dm <= 1; dm++ {
			q := [3]int{mod26(p[0] - dl), mod26(p[1] - dm), mod26(p[2] - 1)}
			if StepPositions(midNotch, rightNotch, q) == p {
				out = append(out, q)
			}
		}
	}
	return out
}

// ReflectorWiring returns the permutation of a reflector name, or of a thin
// reflector combined with a Greek wheel at a fixed core offset (the M4's
// fourth wheel never moves, so Greek+thin reflector act as one reflector).
func ReflectorWiring(reflector, greek string, greekCore int) ([26]int, error) {
	var out [26]int
	r, ok := Reflectors[strings.ToUpper(reflector)]
	if !ok {
		return out, fmt.Errorf("unknown reflector %q", reflector)
	}
	for i := 0; i < 26; i++ {
		out[i] = int(r[i] - 'A')
	}
	if greek == "" {
		return out, nil
	}
	spec, ok := Rotors[strings.ToUpper(greek)]
	if !ok || !spec.Greek {
		return out, fmt.Errorf("unknown Greek wheel %q", greek)
	}
	g := makeWheel(spec.Wiring, "")
	var comb [26]int
	for c := 0; c < 26; c++ {
		comb[c] = through(&g, out[through(&g, c, greekCore, true)], greekCore, false)
	}
	return comb, nil
}

// ScramblerTable computes, for one wheel order and reflector permutation,
// the scrambler (wheels + reflector, no plugboard) at every one of the
// 17,576 core offsets. Entry ((l*26+m)*26+r)*26+c is the image of c when the
// wheels' core offsets (window position minus ring setting) are l, m, r.
func ScramblerTable(order [3]string, refl [26]int) ([]byte, error) {
	var w [3]wheel
	for i, n := range order {
		spec, ok := Rotors[strings.ToUpper(n)]
		if !ok || spec.Greek {
			return nil, fmt.Errorf("unknown wheel %q", n)
		}
		w[i] = makeWheel(spec.Wiring, spec.Notches)
	}
	// shifted[i][o][c] = wheel i forward at offset o; inv for backward.
	var fw, bw [3][26][26]int
	for i := 0; i < 3; i++ {
		for o := 0; o < 26; o++ {
			for c := 0; c < 26; c++ {
				fw[i][o][c] = through(&w[i], c, o, true)
				bw[i][o][c] = through(&w[i], c, o, false)
			}
		}
	}
	t := make([]byte, 17576*26)
	idx := 0
	for l := 0; l < 26; l++ {
		for m := 0; m < 26; m++ {
			// Combine left+reflector+left^-1 once per (l, m)? Only l matters for
			// the inner part; compute inner per l, then per m.
			var inner [26]int
			for c := 0; c < 26; c++ {
				inner[c] = bw[1][m][bw[0][l][refl[fw[0][l][fw[1][m][c]]]]]
			}
			for r := 0; r < 26; r++ {
				f, b := &fw[2][r], &bw[2][r]
				for c := 0; c < 26; c++ {
					t[idx] = byte(b[inner[f[c]]])
					idx++
				}
			}
		}
	}
	return t, nil
}
