package life

import (
	"fmt"
	"strconv"
	"strings"
)

// Pattern is a parsed RLE file.
type Pattern struct {
	Name     string
	Comments []string
	Rule     Rule
	HasRule  bool
	W, H     int64   // from header (0 if absent)
	Cells    []Point // top-left origin at (0,0)
}

const maxRLEDim = 1 << 40

// ParseRLE parses the Run Length Encoded Life format.
func ParseRLE(text string) (*Pattern, error) {
	p := &Pattern{Rule: Conway}
	var body strings.Builder
	sawHeader := false
	for ln, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		t := strings.TrimSpace(line)
		switch {
		case t == "":
			continue
		case t[0] == '#':
			if len(t) > 2 && (t[1] == 'N') {
				p.Name = strings.TrimSpace(t[2:])
			}
			p.Comments = append(p.Comments, t)
		case !sawHeader && (t[0] == 'x' || t[0] == 'X'):
			sawHeader = true
			for _, f := range strings.Split(t, ",") {
				kv := strings.SplitN(f, "=", 2)
				if len(kv) != 2 {
					return nil, fmt.Errorf("line %d: malformed header field %q", ln+1, f)
				}
				k, v := strings.ToLower(strings.TrimSpace(kv[0])), strings.TrimSpace(kv[1])
				switch k {
				case "x", "y":
					n, err := strconv.ParseInt(v, 10, 64)
					if err != nil || n < 0 || n > maxRLEDim {
						return nil, fmt.Errorf("line %d: bad %s %q", ln+1, k, v)
					}
					if k == "x" {
						p.W = n
					} else {
						p.H = n
					}
				case "rule":
					r, err := ParseRule(v)
					if err != nil {
						return nil, fmt.Errorf("line %d: %w", ln+1, err)
					}
					p.Rule, p.HasRule = r, true
				}
			}
		default:
			body.WriteString(t)
			if strings.Contains(t, "!") {
				goto parse
			}
		}
	}
parse:
	var x, y, run int64
	runSet := false
	done := false
	for i := 0; i < body.Len() && !done; i++ {
		c := body.String()[i]
		switch {
		case c >= '0' && c <= '9':
			run = run*10 + int64(c-'0')
			runSet = true
			if run > maxRLEDim {
				return nil, fmt.Errorf("run length too large")
			}
		case c == 'b' || c == '.':
			x += runOr1(run, runSet)
			if x > maxRLEDim {
				return nil, fmt.Errorf("pattern row too wide")
			}
			run, runSet = 0, false
		case c == 'o':
			n := runOr1(run, runSet)
			if len(p.Cells)+int(n) > 50_000_000 || n > 50_000_000 {
				return nil, fmt.Errorf("pattern too large to load")
			}
			for j := int64(0); j < n; j++ {
				p.Cells = append(p.Cells, Point{x + j, y})
			}
			x += n
			run, runSet = 0, false
		case c == '$':
			y += runOr1(run, runSet)
			if y > maxRLEDim {
				return nil, fmt.Errorf("pattern too tall")
			}
			x = 0
			run, runSet = 0, false
		case c == '!':
			done = true
		case c == ' ' || c == '\t':
		default:
			return nil, fmt.Errorf("unexpected character %q in pattern body", c)
		}
	}
	if !done && body.Len() == 0 && !sawHeader {
		return nil, fmt.Errorf("no RLE data found")
	}
	return p, nil
}

func runOr1(run int64, set bool) int64 {
	if set {
		return run
	}
	return 1
}

// FormatRLE writes cells (any order) as RLE with a header and rule.
func FormatRLE(cells []Point, rule Rule, name string) string {
	var sb strings.Builder
	if name != "" {
		fmt.Fprintf(&sb, "#N %s\n", name)
	}
	if len(cells) == 0 {
		fmt.Fprintf(&sb, "x = 0, y = 0, rule = %s\n!\n", rule)
		return sb.String()
	}
	minX, minY, maxX, maxY := cells[0].X, cells[0].Y, cells[0].X, cells[0].Y
	for _, c := range cells {
		minX, maxX = min(minX, c.X), max(maxX, c.X)
		minY, maxY = min(minY, c.Y), max(maxY, c.Y)
	}
	rows := map[int64][]int64{}
	for _, c := range cells {
		rows[c.Y] = append(rows[c.Y], c.X)
	}
	fmt.Fprintf(&sb, "x = %d, y = %d, rule = %s\n", maxX-minX+1, maxY-minY+1, rule)
	var body strings.Builder
	emit := func(n int64, ch byte) {
		if n > 1 {
			body.WriteString(strconv.FormatInt(n, 10))
		}
		body.WriteByte(ch)
	}
	pendingRows := int64(0)
	for y := minY; y <= maxY; y++ {
		xs := rows[y]
		if len(xs) == 0 {
			pendingRows++
			continue
		}
		if y > minY {
			emit(pendingRows+1, '$')
		}
		pendingRows = 0
		sortInt64(xs)
		cur := minX
		for i := 0; i < len(xs); {
			j := i
			for j+1 < len(xs) && xs[j+1] == xs[j]+1 {
				j++
			}
			if xs[i] > cur {
				emit(xs[i]-cur, 'b')
			}
			emit(int64(j-i+1), 'o')
			cur = xs[j] + 1
			i = j + 1
		}
	}
	body.WriteByte('!')
	s := body.String()
	for len(s) > 70 {
		cut := 70
		// do not split in the middle of a number
		for cut > 1 && s[cut-1] >= '0' && s[cut-1] <= '9' {
			cut--
		}
		sb.WriteString(s[:cut] + "\n")
		s = s[cut:]
	}
	sb.WriteString(s + "\n")
	return sb.String()
}

func sortInt64(a []int64) {
	// insertion for tiny rows, otherwise stdlib
	if len(a) > 32 {
		quick(a)
		return
	}
	for i := 1; i < len(a); i++ {
		for j := i; j > 0 && a[j] < a[j-1]; j-- {
			a[j], a[j-1] = a[j-1], a[j]
		}
	}
}

func quick(a []int64) {
	if len(a) < 2 {
		return
	}
	p := a[len(a)/2]
	i, j := 0, len(a)-1
	for i <= j {
		for a[i] < p {
			i++
		}
		for a[j] > p {
			j--
		}
		if i <= j {
			a[i], a[j] = a[j], a[i]
			i++
			j--
		}
	}
	quick(a[:j+1])
	quick(a[i:])
}

// Load places a parsed pattern into a universe, centring its bounding box on
// the origin (plus the given offset).
func (u *Universe) Load(p *Pattern, dx, dy int64) error {
	ox := dx - p.W/2
	oy := dy - p.H/2
	if p.W == 0 || p.H == 0 {
		var mx, my int64
		for _, c := range p.Cells {
			mx, my = max(mx, c.X), max(my, c.Y)
		}
		ox, oy = dx-mx/2, dy-my/2
	}
	return u.Place(p.Cells, ox, oy)
}
