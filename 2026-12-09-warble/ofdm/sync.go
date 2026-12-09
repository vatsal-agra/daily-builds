package ofdm

import (
	"math"

	"warble/dsp"
)

// Bandpass filters r to the active band (plus a small guard) with a
// linear-phase windowed-sinc FIR applied by FFT overlap-add. The output is
// delay-compensated so sample i of the output aligns with sample i of r.
func (m *Modem) Bandpass(r []float64) []float64 {
	const taps = 255
	df := float64(m.P.Rate) / float64(m.P.N)
	lo := (float64(m.P.First) - 3) * df / float64(m.P.Rate)
	hi := (float64(m.P.Last) + 3) * df / float64(m.P.Rate)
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
	SC     float64 // Schmidl–Cox plateau metric
	Corr   float64 // normalised matched-filter correlation at Pos
	Region [2]int  // span where the metric exceeded the threshold
}

// Thresholds for detection.
const (
	SCThreshold   = 0.2
	CorrThreshold = 0.2
	TimingBackoff = 8
)

// Detector finds preambles in a bandpassed recording.
type Detector struct {
	m  *Modem
	bp []float64
	M  []float64
}

// NewDetector precomputes the timing metric for a bandpassed signal.
func (m *Modem) NewDetector(bp []float64) *Detector {
	return &Detector{m: m, bp: bp, M: m.SCMetric(bp)}
}

// Next returns the first detection whose metric region starts at or after
// index from. ok is false when no further preamble exists.
func (d *Detector) Next(from int) (Detection, bool) {
	if from < 0 {
		from = 0
	}
	cp := d.m.P.CP
	for i := from; i < len(d.M); i++ {
		if d.M[i] < SCThreshold {
			continue
		}
		// region: extend while metric stays above threshold, allowing gaps < CP
		a, b, gap := i, i, 0
		for j := i; j < len(d.M) && gap < cp; j++ {
			if d.M[j] >= SCThreshold {
				b, gap = j, 0
			} else {
				gap++
			}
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
		centre := int(sum / cnt)
		pos, corr := d.refine(centre-cp-128, centre+cp+128)
		if corr >= CorrThreshold {
			return Detection{Pos: pos, SC: peak, Corr: corr, Region: [2]int{a, b}}, true
		}
		i = b // false alarm: skip this region
	}
	return Detection{}, false
}

// refine runs a normalised matched filter against the known preamble body
// over [lo, hi], then picks the earliest strong path (first-arrival timing,
// so later echoes fall inside the cyclic prefix) and backs off slightly.
func (d *Detector) refine(lo, hi int) (int, float64) {
	pre := d.m.PreambleT
	n := len(pre)
	if lo < 0 {
		lo = 0
	}
	if hi > len(d.bp)-n {
		hi = len(d.bp) - n
	}
	if hi < lo {
		return 0, 0
	}
	ep := 0.0
	for _, v := range pre {
		ep += v * v
	}
	corr := make([]float64, hi-lo+1)
	best, bi := 0.0, -1
	for k := range corr {
		s, e := 0.0, 0.0
		base := lo + k
		for i := 0; i < n; i++ {
			x := d.bp[base+i]
			s += x * pre[i]
			e += x * x
		}
		if e > 1e-12 {
			corr[k] = s / math.Sqrt(e*ep)
		}
		if corr[k] > best {
			best, bi = corr[k], k
		}
	}
	if bi < 0 {
		return 0, 0
	}
	// earliest path within CP/2 before the peak reaching 50% of it
	first := bi
	for k := bi - d.m.P.CP/2; k < bi; k++ {
		if k >= 0 && corr[k] >= 0.5*best {
			first = k
			// climb to local maximum
			for first+1 <= bi && corr[first+1] >= corr[first] {
				first++
			}
			break
		}
	}
	return lo + first - TimingBackoff, best
}
