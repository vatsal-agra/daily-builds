package ofdm

import (
	"math"
	"math/cmplx"
	"sort"

	"warble/dsp"
)

// Bandpass filters r to the active band (plus a small guard) with a
// linear-phase windowed-sinc FIR applied by FFT overlap-add. The output is
// delay-compensated so sample i of the output aligns with sample i of r.
func (m *Modem) Bandpass(r []float64) []float64 {
	const taps = 511 // transition ≈ 520 Hz wide, kept fully outside the active band
	df := float64(m.P.Rate) / float64(m.P.N)
	lo := (float64(m.P.First) - 8) * df / float64(m.P.Rate)
	hi := (float64(m.P.Last) + 8) * df / float64(m.P.Rate)
	h := make([]float64, taps)
	c := (taps - 1) / 2
	for i := range h {
		t := float64(i - c)
		var v float64
		if t == 0 {
			v = 2 * (hi - lo)
		} else {
			v = (math.Sin(2*math.Pi*hi*t) - math.Sin(2*math.Pi*lo*t)) / (math.Pi * t)
		}
		w := 0.42 - 0.5*math.Cos(2*math.Pi*float64(i)/float64(taps-1)) + 0.08*math.Cos(4*math.Pi*float64(i)/float64(taps-1))
		h[i] = v * w
	}
	const block = 8192 - taps + 1
	const nfft = 8192
	H := make([]complex128, nfft)
	for i, v := range h {
		H[i] = complex(v, 0)
	}
	dsp.FFT(H)
	full := make([]float64, len(r)+taps)
	buf := make([]complex128, nfft)
	for start := 0; start < len(r); start += block {
		for i := range buf {
			buf[i] = 0
		}
		for i := 0; i < block && start+i < len(r); i++ {
			buf[i] = complex(r[start+i], 0)
		}
		dsp.FFT(buf)
		for i := range buf {
			buf[i] *= H[i]
		}
		dsp.IFFT(buf)
		for i := 0; i < nfft && start+i < len(full); i++ {
			full[start+i] += real(buf[i])
		}
	}
	return full[c : c+len(r)]
}

// SCMetric computes the Schmidl–Cox timing metric
// M(d) = P(d)² / (E1(d)·E2(d)) with P(d) = Σ r[d+m]·r[d+m+L], L = N/2,
// for every d in [0, len(r)-N]. Negative correlations map to 0.
func (m *Modem) SCMetric(r []float64) []float64 {
	L := m.P.N / 2
	n := len(r) - 2*L + 1
	if n <= 0 {
		return nil
	}
	out := make([]float64, n)
	var p, e1, e2 float64
	for d := 0; d < n; d++ {
		if d%4096 == 0 {
			// direct evaluation (also stops floating-point drift)
			p, e1, e2 = 0, 0, 0
			for i := 0; i < L; i++ {
				p += r[d+i] * r[d+i+L]
				e1 += r[d+i] * r[d+i]
				e2 += r[d+i+L] * r[d+i+L]
			}
		} else {
			a, b, c := r[d-1], r[d-1+L], r[d-1+2*L]
			p += b*c - a*b
			e1 += b*b - a*a
			e2 += c*c - b*b
		}
		if p > 0 && e1 > 1e-9 && e2 > 1e-9 {
			v := p * p / (e1 * e2)
			if v > 1 {
				v = 1
			}
			out[d] = v
		}
	}
	return out
}

// Detection is one candidate frame start.
type Detection struct {
	Pos    int     // first sample of the preamble body (after its CP)
	SC     float64 // Schmidl–Cox metric at the candidate (0 if found by correlation only)
	Corr   float64 // peak normalised matched-filter correlation |ρ|
	Region [2]int  // span of samples this candidate covers (for resuming the search)
}

// Detection thresholds.
const (
	SCThreshold   = 0.2 // Schmidl–Cox metric to open a candidate region
	CorrThreshold = 0.2 // |ρ| needed to accept an S&C candidate
	NCCThreshold  = 0.3 // |ρ| needed for a correlation-only candidate
	TimingBackoff = 8   // first path is placed this many samples into the window
	maxRegion     = 4   // S&C regions longer than this many symbols are tonal interference
	nccNoiseSigma = 0.0625
)

// Detector finds preambles in a bandpassed recording. It combines two
// independent detectors: the Schmidl–Cox half-symbol autocorrelation (robust
// to frequency-selective channels) and a full-length normalised
// cross-correlation against the known preamble (robust to steady tones,
// which make the S&C metric saturate or cancel). Candidates from both are
// merged; each is then timed by fitting the cyclic-prefix window to the
// estimated power-delay profile.
type Detector struct {
	m     *Modem
	bp    []float64
	M     []float64 // Schmidl–Cox metric
	NCC   []float64 // normalised cross-correlation (signed)
	cands []Detection
}

// NewDetector precomputes both metrics and the candidate list.
func (m *Modem) NewDetector(bp []float64) *Detector {
	d := &Detector{m: m, bp: bp, M: m.SCMetric(bp), NCC: m.normXCorr(bp)}
	d.build()
	return d
}

// normXCorr computes ρ(d) = Σ bp[d+i]·pre[i] / sqrt(Σ bp[d+i]² · Σ pre²)
// for every d in [0, len(bp)-N] using FFT overlap-save.
func (m *Modem) normXCorr(bp []float64) []float64 {
	pre := m.PreambleT
	n := len(pre)
	cnt := len(bp) - n + 1
	if cnt <= 0 {
		return nil
	}
	const nfft = 8192
	step := nfft - n + 1
	P := make([]complex128, nfft)
	for i, v := range pre {
		P[i] = complex(v, 0)
	}
	dsp.FFT(P)
	for i := range P {
		P[i] = cmplx.Conj(P[i])
	}
	raw := make([]float64, cnt)
	buf := make([]complex128, nfft)
	for start := 0; start < cnt; start += step {
		for i := range buf {
			j := start + i
			if j < len(bp) {
				buf[i] = complex(bp[j], 0)
			} else {
				buf[i] = 0
			}
		}
		dsp.FFT(buf)
		for i := range buf {
			buf[i] *= P[i]
		}
		dsp.IFFT(buf)
		for i := 0; i < step && start+i < cnt; i++ {
			raw[start+i] = real(buf[i])
		}
	}
	ep := 0.0
	for _, v := range pre {
		ep += v * v
	}
	e := 0.0
	for i := 0; i < n; i++ {
		e += bp[i] * bp[i]
	}
	for d := 0; d < cnt; d++ {
		if d > 0 {
			if d%4096 == 0 {
				e = 0
				for i := 0; i < n; i++ {
					e += bp[d+i] * bp[d+i]
				}
			} else {
				e += bp[d+n-1]*bp[d+n-1] - bp[d-1]*bp[d-1]
			}
		}
		if e > 1e-12 {
			raw[d] /= math.Sqrt(e * ep)
		} else {
			raw[d] = 0
		}
	}
	return raw
}

func (d *Detector) build() {
	cp, sl := d.m.P.CP, d.m.SymLen()
	var cands []Detection
	add := func(centre int, sc float64, thr float64, region [2]int) {
		pos, corr := d.refine(centre-cp-128, centre+cp+128)
		if corr >= thr {
			if region[1] < pos {
				region = [2]int{pos, pos}
			}
			cands = append(cands, Detection{Pos: pos, SC: sc, Corr: corr, Region: region})
		}
	}
	// (a) Schmidl–Cox regions
	for i := 0; i < len(d.M); i++ {
		if d.M[i] < SCThreshold {
			continue
		}
		a, b, gap := i, i, 0
		for j := i; j < len(d.M) && gap < cp; j++ {
			if d.M[j] >= SCThreshold {
				b, gap = j, 0
			} else {
				gap++
			}
		}
		i = b
		if b-a > maxRegion*sl {
			continue // a steady tone, not a preamble: leave it to (b)
		}
		peak := 0.0
		for j := a; j <= b; j++ {
			peak = math.Max(peak, d.M[j])
		}
		sum, cnt := 0.0, 0.0
		for j := a; j <= b; j++ {
			if d.M[j] >= 0.9*peak {
				sum += float64(j)
				cnt++
			}
		}
		add(int(sum/cnt), peak, CorrThreshold, [2]int{a, b})
	}
	// (b) correlation peaks (non-maximum suppression over ±N/2)
	half := d.m.P.N / 2
	for i := 0; i < len(d.NCC); i++ {
		v := math.Abs(d.NCC[i])
		if v < NCCThreshold {
			continue
		}
		best, bi := v, i
		for j := i + 1; j < len(d.NCC) && j <= bi+half; j++ {
			if a := math.Abs(d.NCC[j]); a > best {
				best, bi = a, j
			}
		}
		add(bi, 0, NCCThreshold, [2]int{bi, bi})
		i = bi + half
	}
	sort.Slice(cands, func(i, j int) bool { return cands[i].Pos < cands[j].Pos })
	// Merge duplicates: the same preamble found by both detectors, and the
	// half-period correlation sidelobe the S&C-structured preamble produces
	// N/2 after the true peak (ρ≈0.7). No two real frames are within N.
	var out []Detection
	for _, c := range cands {
		if n := len(out); n > 0 && c.Pos-out[n-1].Pos <= d.m.P.N {
			if c.Corr > out[n-1].Corr {
				c.Region[0] = min(c.Region[0], out[n-1].Region[0])
				c.Region[1] = max(c.Region[1], out[n-1].Region[1])
				c.SC = math.Max(c.SC, out[n-1].SC)
				out[n-1] = c
			} else {
				out[n-1].Region[1] = max(c.Region[1], out[n-1].Region[1])
				out[n-1].SC = math.Max(c.SC, out[n-1].SC)
			}
			continue
		}
		out = append(out, c)
	}
	d.cands = out
}

// Candidates returns every detection in order.
func (d *Detector) Candidates() []Detection { return d.cands }

// Next returns the first candidate whose position is at or after from.
func (d *Detector) Next(from int) (Detection, bool) {
	for _, c := range d.cands {
		if c.Pos >= from {
			return c, true
		}
	}
	return Detection{}, false
}

// refine times a candidate. Within [lo, hi] it finds the correlation peak,
// treats |ρ|² samples above a threshold as an estimate of the power-delay
// profile, and picks the latest window start whose cyclic prefix still
// captures ≥ 97% of that energy. Echoes then land inside the CP, and a weak
// direct path ahead of a strong echo is not cut off. Polarity is ignored.
func (d *Detector) refine(lo, hi int) (int, float64) {
	if lo < 0 {
		lo = 0
	}
	if hi > len(d.NCC)-1 {
		hi = len(d.NCC) - 1
	}
	if hi < lo {
		return 0, 0
	}
	best, bi := 0.0, -1
	for k := lo; k <= hi; k++ {
		if a := math.Abs(d.NCC[k]); a > best {
			best, bi = a, k
		}
	}
	if bi < 0 {
		return 0, 0
	}
	cp := d.m.P.CP
	thr := math.Max(0.3*best, 4*nccNoiseSigma)
	type tap struct {
		d int
		p float64
	}
	var taps []tap
	for k := max(bi-cp, 0); k <= min(bi+cp, len(d.NCC)-1); k++ {
		if a := math.Abs(d.NCC[k]); a >= thr {
			taps = append(taps, tap{k, a * a})
		}
	}
	energy := func(pos int) float64 {
		e := 0.0
		for _, t := range taps {
			if t.d >= pos+TimingBackoff && t.d <= pos+cp-16 {
				e += t.p
			}
		}
		return e
	}
	emax := 0.0
	for pos := bi - cp; pos <= bi; pos++ {
		emax = math.Max(emax, energy(pos))
	}
	pos := bi - TimingBackoff
	for p := bi; p >= bi-cp; p-- {
		if energy(p) >= 0.97*emax {
			pos = p
			break
		}
	}
	return pos, best
}
