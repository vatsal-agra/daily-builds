package ofdm

import (
	"math"
	"math/cmplx"
)

// Tracking-loop gains.
const (
	trackAlpha = 0.5
	trackBeta  = 0.05
)

// FrameRx demodulates the symbols of one frame after synchronisation.
type FrameRx struct {
	m     *Modem
	r     []float64
	pos   int // preamble body start
	H     []complex128
	Noise []float64 // per-bin noise variance σ² (FFT units)
	SNR   []float64 // per-bin linear SNR |H|²/σ² measured from training
	a, b  float64   // tracked common phase and phase slope (rad, rad/bin)
	v     float64   // slope velocity (rad/bin per symbol): steady clock drift
	g     float64   // tracked common gain
	off   int       // accumulated window re-alignment (samples)
	sym   int       // next symbol index (0 = first header symbol)

	// Diagnostics
	Shifts      int     // number of window re-alignments
	MaxDrift    float64 // max |accumulated drift| in samples
	BadSymbols  int     // symbols whose pilots indicated excess noise
}

// StartFrame estimates the channel from the two training symbols that follow
// the preamble whose body starts at pos.
func (m *Modem) StartFrame(r []float64, pos int) *FrameRx {
	f := &FrameRx{m: m, r: r, pos: pos, g: 1}
	sl := m.SymLen()
	y1 := m.FFTAt(r, pos+sl)
	y2 := m.FFTAt(r, pos+2*sl)
	n := m.P.N
	f.H = make([]complex128, n)
	raw := make([]float64, n)
	// Clock drift between the two training symbols rotates y2 by a linear
	// phase; estimate it (weighted LS on angle(y2·conj(y1))) and undo it so
	// the difference measures noise, not drift.
	{
		var sw, sk, skk, sp, skp float64
		for _, k := range m.Carriers {
			c := y2[k] * cmplx.Conj(y1[k])
			w := cmplx.Abs(c)
			ph := cmplx.Phase(c)
			kk := float64(k)
			sw += w
			sk += w * kk
			skk += w * kk * kk
			sp += w * ph
			skp += w * kk * ph
		}
		if det := sw*skk - sk*sk; sw > 0 && math.Abs(det) > 1e-12 {
			b := (sw*skp - sk*sp) / det
			a := (sp - b*sk) / sw
			for _, k := range m.Carriers {
				y2[k] *= cmplx.Exp(complex(0, -(a + b*float64(k))))
			}
		}
	}
	for _, k := range m.Carriers {
		f.H[k] = (y1[k] + y2[k]) / 2 / (m.TrainF[k] * complex(m.scale, 0))
		d := y1[k] - y2[k]
		raw[k] = (real(d)*real(d) + imag(d)*imag(d)) / 2
	}
	// Smooth the (2-dof, very noisy) per-bin noise estimate over ±6 bins and
	// put a floor under it so no carrier gets infinite confidence.
	f.Noise = make([]float64, n)
	mean := 0.0
	for _, k := range m.Carriers {
		mean += raw[k]
	}
	mean /= float64(len(m.Carriers))
	floor := math.Max(mean*0.05, 1e-12)
	for _, k := range m.Carriers {
		s, c := 0.0, 0.0
		for j := k - 6; j <= k+6; j++ {
			if j >= m.P.First && j <= m.P.Last {
				s += raw[j]
				c++
			}
		}
		f.Noise[k] = math.Max(s/c, floor)
	}
	// LMMSE-smooth the channel. H_ls noise variance (relative to H in scale
	// units) is σ²/(2·scale²) because two training symbols are averaged.
	hls := make([]complex128, len(m.Carriers))
	pw := 0.0
	for i, k := range m.Carriers {
		hls[i] = f.H[k]
		pw += real(f.H[k])*real(f.H[k]) + imag(f.H[k])*imag(f.H[k])
	}
	pw /= float64(len(m.Carriers))
	nv := mean / (2 * m.scale * m.scale)
	if pw > nv {
		gamma := nv / (pw - nv)
		if gamma < 1e-6 {
			gamma = 1e-6
		}
		for i, hs := range m.SmoothChannel(hls, gamma) {
			f.H[m.Carriers[i]] = hs
		}
	}
	f.SNR = make([]float64, n)
	for _, k := range m.Carriers {
		h := f.H[k] * complex(m.scale, 0)
		f.SNR[k] = (real(h)*real(h) + imag(h)*imag(h)) / f.Noise[k]
	}
	return f
}

// SymbolOut is one demodulated symbol.
type SymbolOut struct {
	Z      []complex128 // equalised data-carrier values
	VarDim []float64    // per-dimension noise variance of Z
	Inflate float64     // noise inflation applied from pilot residuals
}

func wrap(x float64) float64 {
	for x > math.Pi {
		x -= 2 * math.Pi
	}
	for x <= -math.Pi {
		x += 2 * math.Pi
	}
	return x
}

// Next demodulates the next OFDM symbol (header and payload symbols are
// numbered consecutively from 0).
func (f *FrameRx) Next() SymbolOut {
	m := f.m
	s := f.sym
	f.sym++
	base := f.pos + (3+s)*m.SymLen()
	pv := m.PilotValues(s)
	sc := complex(m.scale, 0)

	f.b += f.v // predict: steady drift continues
	var y []complex128
	var da, db float64
	fit := func() {
		y = m.FFTAt(f.r, base+f.off)
		// weighted LS fit of residual pilot phase: φ = da + db·k
		var sw, sk, skk, sp, skp float64
		for i, k := range m.Pilots {
			q := y[k] / (f.H[k] * sc * pv[i]) * cmplx.Exp(complex(0, -(f.a + f.b*float64(k))))
			w := f.SNR[k] * (real(q)*real(q) + imag(q)*imag(q))
			if w <= 0 {
				continue
			}
			ph := cmplx.Phase(q)
			kk := float64(k)
			sw += w
			sk += w * kk
			skk += w * kk * kk
			sp += w * ph
			skp += w * kk * ph
		}
		det := sw*skk - sk*sk
		if sw == 0 || math.Abs(det) < 1e-12 {
			da, db = 0, 0
			return
		}
		db = (sw*skp - sk*sp) / det
		da = (sp - db*sk) / sw
	}
	fit()
	nb := f.b + db
	if delta := -nb * float64(m.P.N) / (2 * math.Pi); math.Abs(delta) >= 1 {
		// the symbol has drifted ≥1 sample: move the FFT window with it
		shift := int(math.Round(delta))
		f.off += shift
		f.b += 2 * math.Pi * float64(shift) / float64(m.P.N)
		f.Shifts++
		fit()
	}
	// α-β tracking: phase and slope follow the pilots with a smoothing gain;
	// the slope velocity models steady clock drift.
	f.a = wrap(f.a + trackAlpha*da)
	f.b += trackAlpha * db
	f.v += trackBeta * db
	if d := math.Abs(float64(f.off) - f.b*float64(m.P.N)/(2*math.Pi)); d > f.MaxDrift {
		f.MaxDrift = d
	}

	// common gain and pilot residual noise
	rot := func(k int) complex128 { return cmplx.Exp(complex(0, f.a+f.b*float64(k))) }
	var gs, gw float64
	qs := make([]complex128, len(m.Pilots))
	for i, k := range m.Pilots {
		q := y[k] / (f.H[k] * sc * pv[i] * rot(k))
		qs[i] = q
		gs += f.SNR[k] * cmplx.Abs(q)
		gw += f.SNR[k]
	}
	if gw > 0 && gs > 0 {
		f.g = 0.7*f.g + 0.3*(gs/gw)
	}
	var meas, expct float64
	for i, k := range m.Pilots {
		e := qs[i]/complex(f.g, 0) - 1
		meas += real(e)*real(e) + imag(e)*imag(e)
		hh := f.H[k] * sc
		expct += f.Noise[k] / ((real(hh)*real(hh) + imag(hh)*imag(hh)) * f.g * f.g)
	}
	inflate := 1.0
	if expct > 0 && meas/expct > 2 {
		inflate = meas / expct
		f.BadSymbols++
	}

	out := SymbolOut{Z: make([]complex128, len(m.Data)), VarDim: make([]float64, len(m.Data)), Inflate: inflate}
	for i, k := range m.Data {
		h := f.H[k] * sc * rot(k) * complex(f.g, 0)
		out.Z[i] = y[k] / h
		hm := real(h)*real(h) + imag(h)*imag(h)
		out.VarDim[i] = inflate * f.Noise[k] / (2 * hm)
	}
	return out
}

// MeanSNRdB is the average per-carrier SNR measured from the training symbols.
func (f *FrameRx) MeanSNRdB() float64 {
	s := 0.0
	for _, k := range f.m.Carriers {
		s += f.SNR[k]
	}
	return 10 * math.Log10(s/float64(len(f.m.Carriers)))
}
