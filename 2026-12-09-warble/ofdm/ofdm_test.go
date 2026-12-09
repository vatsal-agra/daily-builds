package ofdm

import (
	"math"
	"math/cmplx"
	"math/rand"
	"testing"

	"warble/dsp"
)

func TestConstellationsGrayAndUnitEnergy(t *testing.T) {
	for _, mod := range []Modulation{BPSK, QPSK, QAM16} {
		e := 0.0
		pts := mod.Points()
		for _, p := range pts {
			e += real(p)*real(p) + imag(p)*imag(p)
		}
		if math.Abs(e/float64(len(pts))-1) > 1e-9 {
			t.Fatalf("%s energy %.3f", mod.Name, e/float64(len(pts)))
		}
		// every bit pattern maps, and LLR signs recover it on a clean point
		for v := 0; v < 1<<mod.BPS; v++ {
			bits := make([]byte, mod.BPS)
			for i := range bits {
				bits[i] = byte(v>>(mod.BPS-1-i)) & 1
			}
			z := mod.Map(bits)
			l := mod.LLRs(nil, z, 0.01)
			for i, b := range bits {
				if (l[i] < 0) != (b == 1) {
					t.Fatalf("%s %v: LLR %v", mod.Name, bits, l)
				}
			}
		}
	}
	// Gray: horizontally adjacent 16-QAM points differ in exactly one bit
	labels := map[float64]int{}
	for i, a := range QAM16.axis {
		labels[a] = int(QAM16.labels[i][0])<<1 | int(QAM16.labels[i][1])
	}
	for i := 1; i < len(QAM16.axis); i++ {
		d := labels[QAM16.axis[i]] ^ labels[QAM16.axis[i-1]]
		if d != 1 && d != 2 {
			t.Fatal("16-QAM axis is not Gray coded")
		}
	}
}

func TestSymbolIsBandLimitedAndScaled(t *testing.T) {
	m := New(Default)
	rng := rand.New(rand.NewSource(1))
	pts := make([]complex128, len(m.Data))
	for i := range pts {
		pts[i] = QPSK.Map([]byte{byte(rng.Intn(2)), byte(rng.Intn(2))})
	}
	sym := m.DataSymbol(pts, 3)
	if len(sym) != m.SymLen() {
		t.Fatal("symbol length")
	}
	// cyclic prefix equals the end of the body
	for i := 0; i < m.P.CP; i++ {
		if sym[i] != sym[m.P.N+i] {
			t.Fatal("CP is not cyclic")
		}
	}
	x := make([]complex128, m.P.N)
	rms := 0.0
	for i := range x {
		x[i] = complex(sym[m.P.CP+i], 0)
		rms += sym[m.P.CP+i] * sym[m.P.CP+i]
	}
	if r := math.Sqrt(rms / float64(m.P.N)); math.Abs(r-m.P.RMS) > 0.01 {
		t.Fatalf("RMS %.3f", r)
	}
	dsp.FFT(x)
	in, out := 0.0, 0.0
	for k := 1; k < m.P.N/2; k++ {
		p := real(x[k])*real(x[k]) + imag(x[k])*imag(x[k])
		if k >= m.P.First && k <= m.P.Last {
			in += p
		} else {
			out += p
		}
	}
	if out > 1e-20*in {
		t.Fatalf("out-of-band energy %.2e", out/in)
	}
}

func TestPreambleHalfPeriodicAndDetected(t *testing.T) {
	m := New(Default)
	b := m.PreambleT
	for i := 0; i < m.P.N/2; i++ {
		if math.Abs(b[i]-b[i+m.P.N/2]) > 1e-12 {
			t.Fatal("preamble halves differ")
		}
	}
	// embed in noise and detect at the exact position
	rng := rand.New(rand.NewSource(2))
	sig := make([]float64, 20000)
	for i := range sig {
		sig[i] = 0.03 * rng.NormFloat64()
	}
	full := m.Symbol(m.PreambleF)
	at := 7001
	for i, v := range full {
		sig[at+i] += v
	}
	d := m.NewDetector(m.Bandpass(sig))
	c := d.Candidates()
	if len(c) != 1 {
		for _, x := range c {
			t.Logf("%+v", x)
		}
		t.Fatalf("%d candidates", len(c))
	}
	want := at + m.P.CP - TimingBackoff
	// the PDP window fit includes the band-limited main lobe, so the effective
	// backoff is 8–16 samples (early is safe: it stays inside the CP)
	if c[0].Pos < want-8 || c[0].Pos > want+1 || c[0].Corr < 0.8 {
		t.Fatalf("pos %d want %d corr %.2f", c[0].Pos, want, c[0].Corr)
	}
}

func TestLMMSEReducesEstimationError(t *testing.T) {
	m := New(Default)
	rng := rand.New(rand.NewSource(3))
	// true channel: three paths inside the CP
	h := make([]complex128, len(m.Carriers))
	for i, k := range m.Carriers {
		for _, p := range []struct{ d, g float64 }{{8, 1}, {60, 0.5}, {170, -0.3}} {
			h[i] += complex(p.g, 0) * cmplx.Exp(complex(0, -2*math.Pi*float64(k)*p.d/float64(m.P.N)))
		}
	}
	const nv = 0.05
	ls := make([]complex128, len(h))
	gam := make([]float64, len(h))
	for i := range h {
		ls[i] = h[i] + complex(rng.NormFloat64()*math.Sqrt(nv/2), rng.NormFloat64()*math.Sqrt(nv/2))
		gam[i] = nv / 1.34
	}
	sm := m.SmoothChannel(ls, gam)
	e1, e2 := 0.0, 0.0
	for i := range h {
		e1 += cmplx.Abs(ls[i]-h[i]) * cmplx.Abs(ls[i]-h[i])
		e2 += cmplx.Abs(sm[i]-h[i]) * cmplx.Abs(sm[i]-h[i])
	}
	if e2 > 0.5*e1 {
		t.Fatalf("LMMSE error %.3f not < half of LS %.3f", e2, e1)
	}
}
