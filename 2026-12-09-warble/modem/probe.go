package modem

import (
	"math"
	"sort"

	"warble/dsp"
	"warble/ofdm"
)

// Path is one resolved multipath component.
type Path struct {
	DelayMs float64 // relative to the earliest strong path
	RelDB   float64 // power relative to the strongest path
}

// DelayProfile resolves the multipath structure of a channel estimate (one
// value per active carrier): a zero-padded, Hann-windowed IFFT over the band
// gives the impulse response at 1/(8·bandwidth) resolution; local maxima
// within 20 dB of the strongest are returned, strongest first.
func DelayProfile(m *ofdm.Modem, ch []complex128) []Path {
	if len(ch) == 0 {
		return nil
	}
	const up = 8
	n := 1
	for n < len(ch)*up {
		n <<= 1
	}
	x := make([]complex128, n)
	for i, h := range ch {
		w := 0.5 - 0.5*math.Cos(2*math.Pi*(float64(i)+0.5)/float64(len(ch)))
		x[i] = h * complex(w, 0)
	}
	dsp.IFFT(x)
	// tap index i ↔ delay i·N/(len(ch)·... ) samples: bin spacing Δf → span 1/Δf
	span := float64(m.P.N) / float64(m.P.Rate) // seconds covered by n taps
	p := make([]float64, n)
	maxP := 0.0
	for i, v := range x {
		p[i] = real(v)*real(v) + imag(v)*imag(v)
		maxP = math.Max(maxP, p[i])
	}
	if maxP == 0 {
		return nil
	}
	type pk struct {
		i int
		p float64
	}
	var peaks []pk
	for i := range p {
		a, c := p[(i-1+n)%n], p[(i+1)%n]
		if p[i] >= a && p[i] > c && p[i] >= maxP*0.01 {
			peaks = append(peaks, pk{i, p[i]})
		}
	}
	// delays wrap: treat the second half of the window as negative delay
	delay := func(i int) float64 {
		d := float64(i) / float64(n) * span
		if i > n/2 {
			d -= span
		}
		return d
	}
	first := math.Inf(1)
	for _, q := range peaks {
		if q.p >= maxP*0.1 {
			first = math.Min(first, delay(q.i))
		}
	}
	sort.Slice(peaks, func(a, b int) bool { return peaks[a].p > peaks[b].p })
	var out []Path
	for _, q := range peaks {
		out = append(out, Path{DelayMs: 1000 * (delay(q.i) - first), RelDB: 10 * math.Log10(q.p/maxP)})
	}
	return out
}

// LinkQuality summarises a recording for profile selection.
type LinkQuality struct {
	Frames      int
	SNRdB       float64 // worst frame's measured SNR
	MeanSNRdB   float64
	Jammed      int    // max carriers erased in any frame
	Paths       []Path // from the worst frame
	Recommended Profile
	AboveAny    bool
	MaxDelayMs  float64 // latest path within 15 dB of the strongest
}

// Assess derives link quality from decoded frames (headers must decode).
func Assess(m *ofdm.Modem, res *Result, marginDB float64) (LinkQuality, bool) {
	var q LinkQuality
	worst := -1
	for i, fr := range res.Frames {
		if !fr.HeaderOK {
			continue
		}
		q.Frames++
		q.MeanSNRdB += fr.SNRdB
		if worst < 0 || fr.SNRdB < res.Frames[worst].SNRdB {
			worst = i
		}
		if fr.Jammed > q.Jammed {
			q.Jammed = fr.Jammed
		}
	}
	if worst < 0 {
		return q, false
	}
	q.MeanSNRdB /= float64(q.Frames)
	q.SNRdB = res.Frames[worst].SNRdB
	q.Paths = DelayProfile(m, res.Frames[worst].Channel)
	for _, p := range q.Paths {
		if p.RelDB > -15 && p.DelayMs > q.MaxDelayMs {
			q.MaxDelayMs = p.DelayMs
		}
	}
	q.Recommended, q.AboveAny = Recommend(q.SNRdB, marginDB)
	return q, true
}

// ProbeSignal is the canonical link-probe transmission: three short frames
// of the most robust profile carrying a fixed pseudo-random pattern.
func ProbeSignal(m *ofdm.Modem) []float64 {
	data := make([]byte, 3*96)
	g := uint32(0x12345678)
	for i := range data {
		g ^= g << 13
		g ^= g >> 17
		g ^= g << 5
		data[i] = byte(g)
	}
	o := DefaultTx(Profiles[0])
	o.FramePayload = 96
	s, _ := Encode(m, "warble-probe", data, o)
	return s
}
