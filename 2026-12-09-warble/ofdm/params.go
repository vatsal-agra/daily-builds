package ofdm

import (
	"math"
	"math/cmplx"

	"warble/dsp"
)

// Params is the OFDM numerology.
type Params struct {
	Rate       int // samples per second
	N          int // FFT size
	CP         int // cyclic prefix length (samples)
	First      int // first active carrier bin
	Last       int // last active carrier bin (inclusive)
	PilotEvery int // pilot spacing within the active band
	RMS        float64
}

// Default is Warble's standard numerology: 48 kHz, 1024-point FFT
// (46.875 Hz spacing), 256-sample (5.3 ms) cyclic prefix, carriers 24..151
// (1.125–7.08 kHz), a pilot every 8th carrier.
var Default = Params{Rate: 48000, N: 1024, CP: 256, First: 24, Last: 151, PilotEvery: 8, RMS: 0.12}

// Modem holds the derived carrier maps and known reference symbols.
type Modem struct {
	P         Params
	Carriers  []int        // all active bins
	Pilots    []int        // pilot bins
	Data      []int        // data bins
	PreambleF []complex128 // per bin (len N), Schmidl–Cox: even bins only
	PreambleT []float64    // preamble body (N samples, no CP)
	TrainF    []complex128 // per bin (len N)
	scale     float64
	rcorr     [][]complex128
}

// SymLen is N+CP.
func (m *Modem) SymLen() int { return m.P.N + m.P.CP }

// pn is a small deterministic generator used for all known sequences.
type pn struct{ s uint32 }

func (p *pn) bit() byte {
	// 32-bit Galois LFSR, taps 0x80200003
	lsb := p.s & 1
	p.s >>= 1
	if lsb == 1 {
		p.s ^= 0x80200003
	}
	return byte(lsb)
}

// New derives a Modem from parameters.
func New(p Params) *Modem {
	if !dsp.IsPow2(p.N) || p.First < 1 || p.Last >= p.N/2 || p.First > p.Last || p.CP <= 0 || p.CP >= p.N {
		panic("ofdm: invalid parameters")
	}
	m := &Modem{P: p}
	for k := p.First; k <= p.Last; k++ {
		m.Carriers = append(m.Carriers, k)
		if (k-p.First)%p.PilotEvery == 0 {
			m.Pilots = append(m.Pilots, k)
		} else {
			m.Data = append(m.Data, k)
		}
	}
	m.scale = p.RMS * float64(p.N) / math.Sqrt(2*float64(len(m.Carriers)))
	g := &pn{s: 0xACE1ACE1}
	m.PreambleF = make([]complex128, p.N)
	for _, k := range m.Carriers {
		if k%2 == 0 {
			v := 1.0
			if g.bit() == 1 {
				v = -1
			}
			m.PreambleF[k] = complex(v*math.Sqrt2, 0)
		}
	}
	m.TrainF = make([]complex128, p.N)
	for _, k := range m.Carriers {
		m.TrainF[k] = QPSK.Map([]byte{g.bit(), g.bit()})
	}
	m.PreambleT = m.body(m.PreambleF)
	m.corrMatrix() // build eagerly: a Modem is then safe for concurrent use
	return m
}

// body returns the N time samples of a symbol given its carrier values.
func (m *Modem) body(freq []complex128) []float64 {
	n := m.P.N
	x := make([]complex128, n)
	for k := 1; k < n/2; k++ {
		if freq[k] != 0 {
			x[k] = freq[k]
			x[n-k] = cmplx.Conj(freq[k])
		}
	}
	dsp.IFFT(x)
	out := make([]float64, n)
	for i := range x {
		out[i] = real(x[i]) * m.scale
	}
	return out
}

// Symbol returns CP + body for the given carrier values.
func (m *Modem) Symbol(freq []complex128) []float64 {
	b := m.body(freq)
	out := make([]float64, 0, m.SymLen())
	out = append(out, b[m.P.N-m.P.CP:]...)
	return append(out, b...)
}

// PilotValues returns the known BPSK pilot values for OFDM symbol index s
// (counted from the first header symbol).
func (m *Modem) PilotValues(s int) []complex128 {
	g := &pn{s: 0x1D872B41 ^ uint32(s)*0x9E3779B1}
	if g.s == 0 {
		g.s = 1
	}
	for i := 0; i < 7; i++ { // decorrelate nearby seeds
		g.bit()
	}
	out := make([]complex128, len(m.Pilots))
	for i := range out {
		if g.bit() == 1 {
			out[i] = -1
		} else {
			out[i] = 1
		}
	}
	return out
}

// DataSymbol assembles a symbol from data constellation points (len(Data))
// and the pilots for symbol index s.
func (m *Modem) DataSymbol(points []complex128, s int) []float64 {
	f := make([]complex128, m.P.N)
	for i, k := range m.Data {
		f[k] = points[i]
	}
	for i, v := range m.PilotValues(s) {
		f[m.Pilots[i]] = v
	}
	return m.Symbol(f)
}

// FFTAt returns the spectrum of the N samples starting at pos (zero-padded
// beyond the ends of r).
func (m *Modem) FFTAt(r []float64, pos int) []complex128 {
	x := make([]complex128, m.P.N)
	for i := range x {
		j := pos + i
		if j >= 0 && j < len(r) {
			x[i] = complex(r[j], 0)
		}
	}
	dsp.FFT(x)
	return x
}
