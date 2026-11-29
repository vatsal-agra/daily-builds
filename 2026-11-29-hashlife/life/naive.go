package life

// Naive is a straightforward sparse-set Life simulator used as an oracle to
// verify Hashlife. It is deliberately simple and shares no code with it.
type Naive struct {
	Rule  Rule
	Cells map[Point]struct{}
	Gen   uint64
}

// NewNaive builds a reference simulator.
func NewNaive(rule Rule, cells []Point) *Naive {
	n := &Naive{Rule: rule, Cells: make(map[Point]struct{}, len(cells))}
	for _, c := range cells {
		n.Cells[c] = struct{}{}
	}
	return n
}

// Step advances one generation.
func (n *Naive) Step() {
	counts := make(map[Point]int, len(n.Cells)*8)
	for c := range n.Cells {
		for dy := int64(-1); dy <= 1; dy++ {
			for dx := int64(-1); dx <= 1; dx++ {
				if dx != 0 || dy != 0 {
					counts[Point{c.X + dx, c.Y + dy}]++
				}
			}
		}
	}
	// Live cells with no live neighbours never appear in counts but may
	// still survive under rules containing S0.
	for c := range n.Cells {
		if _, ok := counts[c]; !ok {
			counts[c] = 0
		}
	}
	next := make(map[Point]struct{}, len(n.Cells))
	for p, k := range counts {
		_, alive := n.Cells[p]
		if n.Rule.next(alive, k) {
			next[p] = struct{}{}
		}
	}
	n.Cells = next
	n.Gen++
}
