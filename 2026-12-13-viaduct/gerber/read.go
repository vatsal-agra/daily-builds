package gerber

import (
	"bufio"
	"fmt"
	"io"
	"math"
	"regexp"
	"strconv"
	"strings"

	"viaduct/geom"
)

// Layer is copper read back from a Gerber file (coordinates in mm, y-up).
type Layer struct {
	Shapes []geom.Shape
}

// Hole is a drill hit read back from an Excellon file.
type Hole struct {
	P   geom.Pt
	Dia float64
}

var (
	reFS = regexp.MustCompile(`^%FS([LT])([AI])X(\d)(\d)Y(\d)(\d)\*%$`)
	reAD = regexp.MustCompile(`^%ADD(\d+)([CRO]),([0-9.]+)(?:X([0-9.]+))?\*%$`)
	reXY = regexp.MustCompile(`^(?:G0?1)?(?:X(-?\d+))?(?:Y(-?\d+))?(D0?[123])?\*$`)
	reD  = regexp.MustCompile(`^(?:G54)?D(\d+)\*$`)
)

// ReadGerber parses the RS-274X subset Viaduct (and most CAD tools) use for
// copper: FS/MO, C/R/O apertures, linear draws and flashes. Regions, arcs
// and macros are rejected with a clear error rather than mis-read.
func ReadGerber(r io.Reader) (*Layer, error) {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 1<<20), 1<<24)
	lay := &Layer{}
	aps := map[int]aperture{}
	cur := -1
	intD, decD := -1, -1
	scale := 1.0 // mm per unit
	unitsSet := false
	var x, y float64
	line := 0
	for sc.Scan() {
		line++
		s := strings.TrimSpace(sc.Text())
		if s == "" || strings.HasPrefix(s, "G04") {
			continue
		}
		fail := func(f string, a ...any) error {
			return fmt.Errorf("gerber line %d: %s", line, fmt.Sprintf(f, a...))
		}
		switch {
		case reFS.MatchString(s):
			m := reFS.FindStringSubmatch(s)
			if m[1] != "L" || m[2] != "A" {
				return nil, fail("only leading-zero-omitted absolute coordinates are supported")
			}
			intD, _ = strconv.Atoi(m[3])
			decD, _ = strconv.Atoi(m[4])
			if m[3] != m[5] || m[4] != m[6] {
				return nil, fail("X and Y formats differ")
			}
		case s == "%MOMM*%":
			scale, unitsSet = 1, true
		case s == "%MOIN*%":
			scale, unitsSet = 25.4, true
		case strings.HasPrefix(s, "%LP"):
			if s != "%LPD*%" {
				return nil, fail("clear polarity is not supported")
			}
		case reAD.MatchString(s):
			m := reAD.FindStringSubmatch(s)
			code, _ := strconv.Atoi(m[1])
			w, _ := strconv.ParseFloat(m[3], 64)
			h := w
			if m[4] != "" {
				h, _ = strconv.ParseFloat(m[4], 64)
			}
			if !unitsSet {
				return nil, fail("aperture defined before units (%%MO)")
			}
			aps[code] = aperture{m[2][0], w * scale, h * scale}
		case strings.HasPrefix(s, "%"):
			return nil, fail("unsupported extended command %q", s)
		case s == "G01*" || s == "G75*" || s == "G90*" || s == "G71*":
			// linear mode / defaults
		case s == "M02*" || s == "M00*":
			return lay, nil
		case reD.MatchString(s) && !strings.ContainsAny(s, "XY"):
			c, _ := strconv.Atoi(reD.FindStringSubmatch(s)[1])
			if c < 10 {
				return nil, fail("bare operation code D%02d", c)
			}
			if _, ok := aps[c]; !ok {
				return nil, fail("aperture D%d used but never defined", c)
			}
			cur = c
		case reXY.MatchString(s):
			if intD < 0 {
				return nil, fail("coordinates before %%FS")
			}
			m := reXY.FindStringSubmatch(s)
			nx, ny := x, y
			conv := func(v string) float64 {
				n, _ := strconv.ParseInt(v, 10, 64)
				return float64(n) / math.Pow10(decD) * scale
			}
			if m[1] != "" {
				nx = conv(m[1])
			}
			if m[2] != "" {
				ny = conv(m[2])
			}
			d := strings.TrimPrefix(strings.TrimPrefix(m[3], "D"), "0")
			if d == "" {
				return nil, fail("coordinate without D01/D02/D03 (deprecated modal operation)")
			}
			if (d == "1" || d == "3") && cur < 0 {
				return nil, fail("draw/flash with no aperture selected")
			}
			ap := aps[cur]
			switch d {
			case "1":
				if ap.kind != 'C' {
					return nil, fail("only circular apertures may draw")
				}
				lay.Shapes = append(lay.Shapes, geom.Seg(geom.Pt{X: x, Y: y}, geom.Pt{X: nx, Y: ny}, ap.w))
			case "3":
				p := geom.Pt{X: nx, Y: ny}
				switch ap.kind {
				case 'C':
					lay.Shapes = append(lay.Shapes, geom.Disc(p, ap.w/2))
				case 'R':
					lay.Shapes = append(lay.Shapes, geom.Box(p, ap.w, ap.h))
				case 'O':
					lay.Shapes = append(lay.Shapes, geom.Oval(p, ap.w, ap.h))
				}
			}
			x, y = nx, ny
		case strings.HasPrefix(s, "G02") || strings.HasPrefix(s, "G03") || strings.HasPrefix(s, "G36"):
			return nil, fail("arcs and regions are not supported")
		default:
			return nil, fail("cannot parse %q", s)
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	return nil, fmt.Errorf("gerber: missing M02 end-of-file")
}

var (
	reTool = regexp.MustCompile(`^T(\d+)C([0-9.]+)$`)
	reSel  = regexp.MustCompile(`^T(\d+)$`)
	reHit  = regexp.MustCompile(`^X(-?[0-9]*\.[0-9]+)Y(-?[0-9]*\.[0-9]+)$`)
)

// ReadDrill parses an Excellon drill file with decimal coordinates.
func ReadDrill(r io.Reader) ([]Hole, error) {
	sc := bufio.NewScanner(r)
	tools := map[int]float64{}
	scale := 1.0
	cur := -1
	header := false
	var out []Hole
	line := 0
	for sc.Scan() {
		line++
		s := strings.TrimSpace(sc.Text())
		if s == "" || strings.HasPrefix(s, ";") {
			continue
		}
		fail := func(f string, a ...any) error {
			return fmt.Errorf("drill line %d: %s", line, fmt.Sprintf(f, a...))
		}
		switch {
		case s == "M48":
			header = true
		case strings.HasPrefix(s, "METRIC"):
			scale = 1
		case strings.HasPrefix(s, "INCH"):
			scale = 25.4
		case header && reTool.MatchString(s):
			m := reTool.FindStringSubmatch(s)
			t, _ := strconv.Atoi(m[1])
			d, _ := strconv.ParseFloat(m[2], 64)
			tools[t] = d * scale
		case s == "%" || s == "M95":
			header = false
		case s == "G90" || s == "G05":
		case reSel.MatchString(s):
			t, _ := strconv.Atoi(reSel.FindStringSubmatch(s)[1])
			if _, ok := tools[t]; !ok {
				return nil, fail("tool T%d used but not defined", t)
			}
			cur = t
		case reHit.MatchString(s):
			if cur < 0 {
				return nil, fail("hole before any tool selection")
			}
			m := reHit.FindStringSubmatch(s)
			xv, _ := strconv.ParseFloat(m[1], 64)
			yv, _ := strconv.ParseFloat(m[2], 64)
			out = append(out, Hole{geom.Pt{X: xv * scale, Y: yv * scale}, tools[cur]})
		case s == "M30":
			return out, nil
		default:
			return nil, fail("cannot parse %q (only decimal coordinates are supported)", s)
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	return nil, fmt.Errorf("drill: missing M30 end-of-file")
}
