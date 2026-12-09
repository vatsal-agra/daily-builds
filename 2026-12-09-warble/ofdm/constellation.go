// Package ofdm implements Warble's physical layer: real-valued passband OFDM
// symbols with a cyclic prefix and comb pilots, a Schmidl–Cox preamble,
// training symbols, synchronisation, channel estimation, pilot tracking and
// soft demapping.
package ofdm

import (
	"fmt"
	"math"
)

// Modulation is a square Gray-mapped constellation built from one PAM axis
// (BPSK) or two identical PAM axes (QPSK, 16-QAM).
type Modulation struct {
	Name    string
	BPS     int       // bits per carrier
	axis    []float64 // PAM levels, normalised so the 2-D constellation has unit energy
	labels  [][]byte  // Gray labels per level (bits per axis)
	complex bool      // two axes?
}

var (
	BPSK  = newMod("BPSK", []float64{1, -1}, [][]byte{{0}, {1}}, false, 1)
	QPSK  = newMod("QPSK", []float64{1, -1}, [][]byte{{0}, {1}}, true, math.Sqrt2)
	QAM16 = newMod("16QAM", []float64{3, 1, -1, -3}, [][]byte{{0, 0}, {0, 1}, {1, 1}, {1, 0}}, true, math.Sqrt(10))
)

func newMod(name string, lv []float64, lab [][]byte, cplx bool, norm float64) Modulation {
	a := make([]float64, len(lv))
	for i := range lv {
		a[i] = lv[i] / norm
	}
	bps := len(lab[0])
	if cplx {
		bps *= 2
	}
	return Modulation{Name: name, BPS: bps, axis: a, labels: lab, complex: cplx}
}

// ModulationByName looks a constellation up by name.
func ModulationByName(s string) (Modulation, error) {
	for _, m := range []Modulation{BPSK, QPSK, QAM16} {
		if m.Name == s {
			return m, nil
		}
	}
	return Modulation{}, fmt.Errorf("ofdm: unknown modulation %q", s)
}

func (m Modulation) axisBits() int { return len(m.labels[0]) }

func (m Modulation) mapAxis(bits []byte) float64 {
	for i, lab := range m.labels {
		match := true
		for j := range lab {
			if lab[j] != bits[j]&1 {
				match = false
				break
			}
		}
		if match {
			return m.axis[i]
		}
	}
	panic("unreachable")
}

// Map converts BPS bits to a constellation point.
func (m Modulation) Map(bits []byte) complex128 {
	ab := m.axisBits()
	if !m.complex {
		return complex(m.mapAxis(bits[:ab]), 0)
	}
	return complex(m.mapAxis(bits[:ab]), m.mapAxis(bits[ab:2*ab]))
}

// Points lists every constellation point (for plotting / decisions).
func (m Modulation) Points() []complex128 {
	var pts []complex128
	if !m.complex {
		for _, a := range m.axis {
			pts = append(pts, complex(a, 0))
		}
		return pts
	}
	for _, i := range m.axis {
		for _, q := range m.axis {
			pts = append(pts, complex(i, q))
		}
	}
	return pts
}

const llrClip = 40

// LLRs appends the max-log LLRs for an equalised point z whose per-dimension
// noise variance is varDim (= σ²/(2|H|²)).
func (m Modulation) LLRs(dst []float64, z complex128, varDim float64) []float64 {
	if varDim < 1e-12 {
		varDim = 1e-12
	}
	dst = m.axisLLR(dst, real(z), varDim)
	if m.complex {
		dst = m.axisLLR(dst, imag(z), varDim)
	}
	return dst
}

func (m Modulation) axisLLR(dst []float64, y, varDim float64) []float64 {
	ab := m.axisBits()
	for b := 0; b < ab; b++ {
		d0, d1 := math.Inf(1), math.Inf(1)
		for i, a := range m.axis {
			d := (y - a) * (y - a)
			if m.labels[i][b] == 0 {
				d0 = math.Min(d0, d)
			} else {
				d1 = math.Min(d1, d)
			}
		}
		l := (d1 - d0) / (2 * varDim)
		if l > llrClip {
			l = llrClip
		} else if l < -llrClip {
			l = -llrClip
		}
		dst = append(dst, l)
	}
	return dst
}

// Nearest returns the closest constellation point (hard decision).
func (m Modulation) Nearest(z complex128) complex128 {
	best, bd := complex128(0), math.Inf(1)
	for _, p := range m.Points() {
		d := real(z-p)*real(z-p) + imag(z-p)*imag(z-p)
		if d < bd {
			best, bd = p, d
		}
	}
	return best
}
