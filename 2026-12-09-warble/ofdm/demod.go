package ofdm

import (
	"math"
	"math/cmplx"
	"sort"
)

// Tracking-loop gains.
const (
	trackAlpha  = 0.5
	trackBeta   = 0.05
	jamFactor   = 20     // |H_ls−Ĥ|² / var above this ⇒ coherent interferer
	jamFloor    = 3e-4   // -35 dB: residual floor relative to channel power
	trainReject = 4      // training-pair disagreement vs best preamble pair ⇒ burst on one
	jamOutlier  = 12     // raw noise / local median-noise above this ⇒ interferer
	burstRatio  = 2.5    // mean normalised pilot residual above this ⇒ burst
	modelFloor  = 0.0032 // -25 dB: residual floor from ICI and estimation error
)

// FrameRx demodulates the symbols of one frame after synchronisation.
type FrameRx struct {
	m      *Modem
	r      []float64
	pos    int // preamble body start
	H      []complex128
	Noise  []float64 // per-bin noise variance σ² (FFT units)
	Jammed []bool    // per-bin: narrowband interference detected
	SNR    []float64 // per-bin linear SNR |H|²/σ² measured from training
	a, b   float64   // tracked common phase and phase slope (rad, rad/bin)
	v      float64   // slope velocity (rad/bin per symbol): steady clock drift
	g      float64   // tracked common gain
	off    int       // accumulated window re-alignment (samples)
	sym    int       // next symbol index (0 = first header symbol)

	// Diagnostics
	Shifts      int     // number of window re-alignments
	MaxDrift    float64 // max |accumulated drift| in samples
	BadSymbols  int     // symbols whose pilots indicated excess noise
	JammedCount int     // carriers flagged as narrowband-jammed
	TrainUsed   int     // 0 = both training symbols, 1/2 = only that one (burst rejected)
	Refined     int     // header symbols used as extra training

	cvar []float64 // per-carrier variance factor of the raw channel estimate
	hist []symRec  // per demodulated symbol: spectrum and tracking state
}

// StartFrame estimates the channel from the two training symbols that follow
// the preamble whose body starts at pos.
func (m *Modem) StartFrame(r []float64, pos int) *FrameRx {
	f := &FrameRx{m: m, r: r, pos: pos, g: 1}
	sl := m.SymLen()
	n := m.P.N
	yP := m.FFTAt(r, pos)
	y1 := m.FFTAt(r, pos+sl)
	y2 := m.FFTAt(r, pos+2*sl)
	// Clock drift between known symbols rotates them by a linear phase;
	// undo it (relative to training symbol 1) so differences measure noise.
	derotate(y2, y1, m.Carriers)
	var even []int
	for _, k := range m.Carriers {
		if m.PreambleF[k] != 0 {
			even = append(even, k)
		}
	}
	derotate(yP, y1, even)
	sc := complex(m.scale, 0)
	h1 := make([]complex128, n)
	h2 := make([]complex128, n)
	hP := make([]complex128, n)
	for _, k := range m.Carriers {
		h1[k] = y1[k] / (m.TrainF[k] * sc)
		h2[k] = y2[k] / (m.TrainF[k] * sc)
		if m.PreambleF[k] != 0 {
			hP[k] = yP[k] / (m.PreambleF[k] * sc)
		}
	}
	msd := func(a, b []complex128, ks []int) float64 {
		s := 0.0
		for _, k := range ks {
			d := a[k] - b[k]
			s += real(d)*real(d) + imag(d)*imag(d)
		}
		return s / float64(len(ks))
	}
	// Three known symbols (preamble on even carriers, two training
	// symbols) give three pairwise consistency checks. A noise burst that
	// hits one training symbol makes both of its pairs disagree; the frame is
	// then estimated from the clean training symbol plus the preamble.
	d12 := msd(h1, h2, even)
	d1P := msd(h1, hP, even) / 1.5 // var(h−hP) = 1.5× var(h1−h2)/2·2: normalise
	d2P := msd(h2, hP, even) / 1.5
	hls := make([]complex128, len(m.Carriers))
	raw := make([]float64, n)
	cvar := make([]float64, len(m.Carriers))
	use := 0 // 0 = both training symbols, 1 = only T1, 2 = only T2
	if d12 > trainReject*math.Min(d1P, d2P) {
		if d1P < d2P {
			use = 1
		} else {
			use = 2
		}
	}
	f.TrainUsed = use
	for i, k := range m.Carriers {
		switch use {
		case 0:
			hls[i] = (h1[k] + h2[k]) / 2
			cvar[i] = 0.5
			d := y1[k] - y2[k]
			raw[k] = (real(d)*real(d) + imag(d)*imag(d)) / 2
		default:
			ht := h1[k]
			if use == 2 {
				ht = h2[k]
			}
			if m.PreambleF[k] != 0 {
				// preamble carriers have 2× power: weight 2:1
				hls[i] = (ht + 2*hP[k]) / 3
				cvar[i] = 1.0 / 3
				d := (ht - hP[k]) * sc
				raw[k] = (real(d)*real(d) + imag(d)*imag(d)) / 1.5
			} else {
				hls[i] = ht
				cvar[i] = 1
				raw[k] = math.NaN() // no second observation: filled from neighbours
			}
		}
	}
	f.cvar = cvar
	f.Noise, f.Jammed = m.estimateNoise(raw, 2)
	f.setChannel(hls)
	return f
}

// derotate removes the best-fit linear phase a+b·k of y relative to ref
// (weighted least squares on angle(y·conj(ref)) over the given bins).
func derotate(y, ref []complex128, ks []int) {
	var sw, sk, skk, sp, skp float64
	for _, k := range ks {
		c := y[k] * cmplx.Conj(ref[k])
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
		for k := range y {
			y[k] *= cmplx.Exp(complex(0, -(a + b*float64(k))))
		}
	}
}

// setChannel LMMSE-smooths raw per-carrier estimates (variance
// cvar·σ²/scale²), detects coherent narrowband interferers and derives the
// per-carrier SNR. A coherent tone (identical in every known symbol, so
// invisible to difference tests) shows up as an H_ls outlier against the
// smoothed channel. Such carriers are marked jammed, excluded from the
// estimate (huge γ) and given a noise variance equal to the interference
// so their LLRs become erasures.
func (f *FrameRx) setChannel(hls []complex128) {
	m := f.m
	if f.H == nil {
		f.H = make([]complex128, m.P.N)
	}
	ph := 0.0
	for _, h := range hls {
		ph += real(h)*real(h) + imag(h)*imag(h)
	}
	ph /= float64(len(hls))
	s2 := m.scale * m.scale
	for pass := 0; pass < 3; pass++ {
		hs := m.lmmse(hls, f.Noise, f.Jammed, f.cvar)
		changed := false
		for i, k := range m.Carriers {
			f.H[k] = hs[i]
			if f.Jammed[k] {
				continue
			}
			d := hls[i] - hs[i]
			e := real(d)*real(d) + imag(d)*imag(d)
			v := math.Max(f.cvar[i]*f.Noise[k]/s2, ph*jamFloor)
			if e > jamFactor*v {
				f.Jammed[k] = true
				f.Noise[k] = math.Max(f.Noise[k], e*s2/f.cvar[i])
				changed = true
			}
		}
		if !changed {
			break
		}
	}
	f.JammedCount = 0
	for _, k := range m.Carriers {
		if f.Jammed[k] {
			f.JammedCount++
		}
	}
	if f.SNR == nil {
		f.SNR = make([]float64, m.P.N)
	}
	for _, k := range m.Carriers {
		h := f.H[k] * complex(m.scale, 0)
		f.SNR[k] = (real(h)*real(h) + imag(h)*imag(h)) / f.Noise[k]
	}
}

// Refine re-estimates the channel and noise once the data of the first
// len(known) symbols is known for certain (the CRC-verified header): each
// such symbol becomes an extra training symbol. Symbols flagged as bursts
// are skipped. This averages ~10 symbols instead of 2, which lowers the
// estimation noise for the whole payload and repairs a frame whose training
// symbols were partly corrupted.
func (f *FrameRx) Refine(known [][]complex128) {
	m := f.m
	sc := complex(m.scale, 0)
	sumH := make([]complex128, len(m.Carriers))
	sumR := make([]float64, len(m.Carriers))
	used := 0
	for s, pts := range known {
		if s >= len(f.hist) || f.hist[s].inflate > 1 || len(pts) != len(m.Data) {
			continue
		}
		h := f.hist[s]
		x := make([]complex128, m.P.N)
		for i, k := range m.Data {
			x[k] = pts[i]
		}
		for i, v := range m.PilotValues(s) {
			x[m.Pilots[i]] = v
		}
		for i, k := range m.Carriers {
			rot := cmplx.Exp(complex(0, h.a+h.b*float64(k))) * complex(h.g, 0)
			est := h.y[k] / (x[k] * sc * rot)
			sumH[i] += est
			d := h.y[k] - f.H[k]*x[k]*sc*rot
			sumR[i] += real(d)*real(d) + imag(d)*imag(d)
		}
		used++
	}
	if used < 2 {
		return
	}
	hls := make([]complex128, len(m.Carriers))
	raw := make([]float64, m.P.N)
	cv := make([]float64, len(m.Carriers))
	for i, k := range m.Carriers {
		wt := 1 / f.cvar[i] // training estimate's weight (inverse variance)
		hls[i] = (sumH[i] + f.H[k]*complex(wt, 0)) / complex(float64(used)+wt, 0)
		cv[i] = 1 / (float64(used) + wt)
		raw[k] = sumR[i] / float64(used)
	}
	jam := f.Jammed
	f.cvar = cv
	f.Noise, f.Jammed = m.estimateNoise(raw, 2*float64(used))
	for k, j := range jam {
		f.Jammed[k] = f.Jammed[k] || j
	}
	f.setChannel(hls)
	f.Refined = used
}

type symRec struct {
	y       []complex128
	a, b, g float64
	inflate float64
}

// SymbolOut is one demodulated symbol.
type SymbolOut struct {
	Z       []complex128 // equalised data-carrier values
	VarDim  []float64    // per-dimension noise variance of Z
	Inflate float64      // noise inflation applied from pilot residuals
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
			q := y[k] / (f.H[k] * sc * pv[i]) * cmplx.Exp(complex(0, -(f.a+f.b*float64(k))))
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
	// Burst test: each pilot's residual normalised by its expected noise
	// (plus a -25 dB model floor for ICI/estimation error). The mean of
	// those ratios is ~1 on a stationary channel; a noise burst lifts every
	// pilot at once, and the symbol's LLRs are then de-weighted.
	ratio, np := 0.0, 0
	for i, k := range m.Pilots {
		if f.Jammed[k] {
			continue
		}
		e := qs[i]/complex(f.g, 0) - 1
		hh := f.H[k] * sc
		exp := f.Noise[k]/((real(hh)*real(hh)+imag(hh)*imag(hh))*f.g*f.g) + modelFloor
		ratio += (real(e)*real(e) + imag(e)*imag(e)) / exp
		np++
	}
	inflate := 1.0
	if np > 0 {
		ratio /= float64(np)
		if ratio > burstRatio {
			inflate = ratio
			f.BadSymbols++
		}
	}
	f.hist = append(f.hist, symRec{y: y, a: f.a, b: f.b, g: f.g, inflate: inflate})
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

// estimateNoise turns raw 2-dof per-bin noise samples into a usable noise
// profile: a local median over ±6 bins (robust to a few interfered bins,
// rescaled to the mean of a χ² variable with dof degrees of freedom), a floor, and an
// outlier test that marks bins dominated by narrowband interference.
func (m *Modem) estimateNoise(raw []float64, dof float64) ([]float64, []bool) {
	// median/mean of a χ² variable with k degrees of freedom ≈ (1−2/(9k))³
	medRatio := math.Pow(1-2/(9*dof), 3)
	n := m.P.N
	noise := make([]float64, n)
	jam := make([]bool, n)
	mean, cnt := 0.0, 0.0
	for _, k := range m.Carriers {
		if !math.IsNaN(raw[k]) {
			mean += raw[k]
			cnt++
		}
	}
	if cnt == 0 {
		cnt = 1
	}
	mean /= cnt
	floor := math.Max(mean*0.02, 1e-12)
	win := make([]float64, 0, 13)
	for _, k := range m.Carriers {
		win = win[:0]
		for j := k - 6; j <= k+6; j++ {
			if j >= m.P.First && j <= m.P.Last && !math.IsNaN(raw[j]) {
				win = append(win, raw[j])
			}
		}
		if len(win) == 0 {
			noise[k] = math.Max(mean, floor)
			continue
		}
		sort.Float64s(win)
		med := win[len(win)/2] / medRatio
		noise[k] = math.Max(med, floor)
		if !math.IsNaN(raw[k]) && raw[k] > jamOutlier*noise[k] {
			jam[k] = true
			noise[k] = raw[k]
		}
	}
	return noise, jam
}

// DataJammed reports, per data carrier index, whether it was erased.
func (f *FrameRx) DataJammed() []bool {
	out := make([]bool, len(f.m.Data))
	for i, k := range f.m.Data {
		out[i] = f.Jammed[k]
	}
	return out
}
