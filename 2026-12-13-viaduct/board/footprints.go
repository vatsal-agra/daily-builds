package board

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// Generated footprint library. Names are parsed, so DIP8, DIP28, SOIC14,
// QFP44, HDR1x6, HDR2x5, R0805, C0603, SOT23 and TO220 all work.

var (
	reDIP  = regexp.MustCompile(`^DIP(\d+)$`)
	reSOIC = regexp.MustCompile(`^SOIC(\d+)$`)
	reQFP  = regexp.MustCompile(`^QFP(\d+)(?:_P(\d+(?:\.\d+)?))?$`)
	reHDR  = regexp.MustCompile(`^HDR([12])[xX](\d+)$`)
	reChip = regexp.MustCompile(`^[RCLD](0402|0603|0805|1206)$`)
)

// LibraryNames lists example names the generator accepts.
func LibraryNames() []string {
	return []string{"DIP4..DIP64", "SOIC8..SOIC28", "QFP32..QFP144 (QFPn_P0.5 for pitch)",
		"HDR1xN, HDR2xN (2.54 mm)", "R/C/L/D 0402 0603 0805 1206", "SOT23", "TO220"}
}

// Generate returns a library footprint by name, or an error explaining why not.
func Generate(name string) (*Footprint, error) {
	up := strings.ToUpper(name)
	fp := &Footprint{Name: up}
	switch {
	case reDIP.MatchString(up):
		n, _ := strconv.Atoi(reDIP.FindStringSubmatch(up)[1])
		if n < 4 || n > 64 || n%2 != 0 {
			return nil, fmt.Errorf("DIP pin count must be even and 4..64, got %d", n)
		}
		dual(fp, n, 2.54, 7.62, func(i int) PadDef {
			sh := ShapeCircle
			if i == 1 {
				sh = ShapeRect
			}
			return PadDef{Shape: sh, W: 1.6, H: 1.6, Drill: 0.8}
		})
	case reSOIC.MatchString(up):
		n, _ := strconv.Atoi(reSOIC.FindStringSubmatch(up)[1])
		if n < 4 || n > 32 || n%2 != 0 {
			return nil, fmt.Errorf("SOIC pin count must be even and 4..32, got %d", n)
		}
		dual(fp, n, 1.27, 5.4, func(int) PadDef { return PadDef{Shape: ShapeRect, W: 1.55, H: 0.6} })
	case reQFP.MatchString(up):
		m := reQFP.FindStringSubmatch(up)
		n, _ := strconv.Atoi(m[1])
		if n < 16 || n > 256 || n%4 != 0 {
			return nil, fmt.Errorf("QFP pin count must be a multiple of 4 in 16..256, got %d", n)
		}
		pitch := 0.8
		if n > 44 {
			pitch = 0.5
		}
		if m[2] != "" {
			pitch, _ = strconv.ParseFloat(m[2], 64)
			if pitch < 0.3 || pitch > 2 {
				return nil, fmt.Errorf("QFP pitch %.2f out of range 0.3..2", pitch)
			}
		}
		quad(fp, n, pitch)
	case reHDR.MatchString(up):
		m := reHDR.FindStringSubmatch(up)
		rows, _ := strconv.Atoi(m[1])
		n, _ := strconv.Atoi(m[2])
		if n < 1 || n > 40 {
			return nil, fmt.Errorf("header length must be 1..40, got %d", n)
		}
		k := 1
		for i := 0; i < n; i++ {
			for r := 0; r < rows; r++ {
				sh := ShapeCircle
				if k == 1 {
					sh = ShapeRect
				}
				x := float64(r)*2.54 - float64(rows-1)*1.27
				y := float64(i)*2.54 - float64(n-1)*1.27
				fp.Pads = append(fp.Pads, PadDef{Name: strconv.Itoa(k), Shape: sh, X: x, Y: y, W: 1.7, H: 1.7, Drill: 1.0})
				k++
			}
		}
	case reChip.MatchString(up):
		var span, w, h float64
		switch up[1:] {
		case "0402":
			span, w, h = 1.0, 0.6, 0.6
		case "0603":
			span, w, h = 1.6, 0.9, 0.95
		case "0805":
			span, w, h = 1.9, 1.0, 1.3
		case "1206":
			span, w, h = 3.0, 1.15, 1.8
		}
		fp.Pads = []PadDef{
			{Name: "1", Shape: ShapeRect, X: -span / 2, W: w, H: h},
			{Name: "2", Shape: ShapeRect, X: span / 2, W: w, H: h},
		}
	case up == "SOT23":
		fp.Pads = []PadDef{
			{Name: "1", Shape: ShapeRect, X: -0.95, Y: 1.1, W: 0.8, H: 0.9},
			{Name: "2", Shape: ShapeRect, X: 0.95, Y: 1.1, W: 0.8, H: 0.9},
			{Name: "3", Shape: ShapeRect, X: 0, Y: -1.1, W: 0.8, H: 0.9},
		}
	case up == "TO220":
		for i := 0; i < 3; i++ {
			fp.Pads = append(fp.Pads, PadDef{Name: strconv.Itoa(i + 1), Shape: ShapeOval, X: float64(i-1) * 2.54, W: 1.8, H: 2.6, Drill: 1.1})
		}
	default:
		return nil, fmt.Errorf("unknown footprint %q (library: %s; or define it with a footprint block)", name, strings.Join(LibraryNames(), ", "))
	}
	return fp, nil
}

// dual lays out a dual-in-line package: pins 1..n/2 down the left column,
// the rest up the right column, centred on the origin.
func dual(fp *Footprint, n int, pitch, rowSpan float64, pad func(int) PadDef) {
	half := n / 2
	for i := 1; i <= n; i++ {
		d := pad(i)
		d.Name = strconv.Itoa(i)
		if i <= half {
			d.X = -rowSpan / 2
			d.Y = float64(i-1)*pitch - float64(half-1)*pitch/2
		} else {
			d.X = rowSpan / 2
			d.Y = float64(n-i)*pitch - float64(half-1)*pitch/2
		}
		fp.Pads = append(fp.Pads, d)
	}
}

// quad lays out a QFP counter-clockwise starting at the top of the left side.
func quad(fp *Footprint, n int, pitch float64) {
	m := n / 4
	span := float64(m-1) * pitch
	off := span/2 + 1.6
	pw := pitch * 0.55
	k := 1
	for side := 0; side < 4; side++ {
		for i := 0; i < m; i++ {
			t := float64(i)*pitch - span/2
			var d PadDef
			switch side {
			case 0: // left, top to bottom
				d = PadDef{X: -off, Y: t, W: 1.5, H: pw}
			case 1: // bottom, left to right
				d = PadDef{X: t, Y: off, W: pw, H: 1.5}
			case 2: // right, bottom to top
				d = PadDef{X: off, Y: -t, W: 1.5, H: pw}
			case 3: // top, right to left
				d = PadDef{X: -t, Y: -off, W: pw, H: 1.5}
			}
			d.Name = strconv.Itoa(k)
			d.Shape = ShapeRect
			fp.Pads = append(fp.Pads, d)
			k++
		}
	}
}
