// Package channel simulates the acoustic path between a speaker and a
// microphone: multipath echoes, sample-clock mismatch, gain, additive white
// noise at a target in-band SNR, noise bursts, mains hum, clipping and
// leading/trailing silence. Everything is seeded and deterministic.
package channel

import (
	"errors"
	"fmt"
	"math"
	"math/rand"
	"strconv"
	"strings"

	"warble/dsp"
)

// Echo is one multipath reflection.
type Echo struct {
	DelayMs float64
	Gain    float64
}

// Config describes the impairments to apply.
type Config struct {
	Rate      int
	Noise     bool    // add AWGN?
	SNRdB     float64 // in-band SNR (see InBandFraction)
	Echoes    []Echo
	PPM       float64 // receiver clock error in parts per million (+ = receiver fast)
	Gain      float64 // linear gain (0 means 1)
	ClipLevel float64 // clip |x| to this level after gain (0 = no clipping)
	LeadSec   float64
	TailSec   float64
	Bursts    int     // number of noise bursts
	BurstMs   float64 // duration of each burst
	BurstDB   float64 // burst power relative to signal power (dB)
	HumDB     float64 // 50 Hz hum + harmonics power relative to signal (dB); 0 = none
	Tones     []Tone  // steady interfering tones
	DC        float64 // DC offset added after everything else
	WobbleDB  float64 // slow amplitude modulation depth ±dB (AGC / moving speaker)
	WobbleHz  float64 // rate of the amplitude modulation
	Seed      int64

	// InBandFraction is the fraction of the Nyquist band occupied by the
	// signal; white noise power is scaled so the SNR inside that band equals
	// SNRdB. Warble's default band is 128 of 512 bins = 0.25.
	InBandFraction float64
}

// Tone is a steady sinusoidal interferer (whistle, fan, monitor whine).
type Tone struct {
	Hz float64
	DB float64 // power relative to signal
}

// ParseTones parses "hz:db,hz:db".
func ParseTones(s string) ([]Tone, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, nil
	}
	var out []Tone
	for _, part := range strings.Split(s, ",") {
		hd := strings.Split(strings.TrimSpace(part), ":")
		if len(hd) != 2 {
			return nil, fmt.Errorf("tone %q: want hz:db", part)
		}
		h, err1 := strconv.ParseFloat(hd[0], 64)
		d, err2 := strconv.ParseFloat(hd[1], 64)
		if err1 != nil || err2 != nil || h <= 0 || math.IsNaN(h) || math.IsInf(h, 0) || math.IsNaN(d) || math.IsInf(d, 0) {
			return nil, fmt.Errorf("tone %q: invalid number", part)
		}
		out = append(out, Tone{h, d})
	}
	return out, nil
}

// Stats reports what was applied.
type Stats struct {
	SignalPower float64
	NoiseSigma  float64
	Clipped     int
}

// ParseEchoes parses "delayMs:gain,delayMs:gain".
func ParseEchoes(s string) ([]Echo, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, nil
	}
	var out []Echo
	for _, part := range strings.Split(s, ",") {
		dg := strings.Split(strings.TrimSpace(part), ":")
		if len(dg) != 2 {
			return nil, fmt.Errorf("echo %q: want delayMs:gain", part)
		}
		d, err1 := strconv.ParseFloat(dg[0], 64)
		g, err2 := strconv.ParseFloat(dg[1], 64)
		if err1 != nil || err2 != nil || d < 0 || math.IsNaN(d) || math.IsInf(d, 0) || math.IsNaN(g) || math.IsInf(g, 0) {
			return nil, fmt.Errorf("echo %q: invalid number", part)
		}
		if d > 1000 {
			return nil, fmt.Errorf("echo %q: delay must be ≤ 1000 ms", part)
		}
		out = append(out, Echo{d, g})
	}
	return out, nil
}

// Apply runs x through the configured channel.
func Apply(x []float64, c Config) ([]float64, Stats, error) {
	var st Stats
	if c.Rate <= 0 {
		return nil, st, errors.New("channel: invalid sample rate")
	}
	if c.PPM <= -1e6/2 || c.PPM >= 1e6 {
		return nil, st, errors.New("channel: clock error out of range")
	}
	if c.InBandFraction <= 0 || c.InBandFraction > 1 {
		c.InBandFraction = 0.25
	}
	rng := rand.New(rand.NewSource(c.Seed))
	rate := float64(c.Rate)

	// multipath: direct path + delayed copies (fractional delays via sinc)
	y := append([]float64(nil), x...)
	if len(c.Echoes) > 0 {
		maxD := 0
		for _, e := range c.Echoes {
			if d := int(math.Ceil(e.DelayMs*rate/1000)) + 16; d > maxD {
				maxD = d
			}
		}
		y = make([]float64, len(x)+maxD)
		copy(y, x)
		for _, e := range c.Echoes {
			d := e.DelayMs * rate / 1000
			di := int(math.Floor(d))
			frac := d - float64(di)
			if frac < 1e-9 {
				for i, v := range x {
					y[i+di] += e.Gain * v
				}
				continue
			}
			// 16-tap windowed-sinc fractional delay
			for t := -7; t <= 8; t++ {
				w := fracTap(float64(t) - frac)
				if w == 0 {
					continue
				}
				for i, v := range x {
					j := i + di + t
					if j >= 0 && j < len(y) {
						y[j] += e.Gain * w * v
					}
				}
			}
		}
	}

	// sample-clock mismatch: receiver samples at rate·(1+ppm·1e-6), i.e. the
	// recording is the signal resampled with step 1/(1+ppm·1e-6).
	if c.PPM != 0 {
		y = dsp.Resample(y, 1/(1+c.PPM*1e-6), 16)
	}

	// signal power over active blocks (ignores silent gaps between frames)
	st.SignalPower = activePower(y)

	lead := make([]float64, int(c.LeadSec*rate))
	tail := make([]float64, int(c.TailSec*rate))
	out := make([]float64, 0, len(lead)+len(y)+len(tail))
	out = append(append(append(out, lead...), y...), tail...)

	g := c.Gain
	if g == 0 {
		g = 1
	}
	for i := range out {
		out[i] *= g
	}
	sp := st.SignalPower * g * g

	if c.Noise && sp > 0 {
		st.NoiseSigma = math.Sqrt(sp / (c.InBandFraction * math.Pow(10, c.SNRdB/10)))
		for i := range out {
			out[i] += st.NoiseSigma * rng.NormFloat64()
		}
	}
	if c.Bursts > 0 && c.BurstMs > 0 && sp > 0 {
		bl := int(c.BurstMs * rate / 1000)
		bs := math.Sqrt(sp * math.Pow(10, c.BurstDB/10))
		for b := 0; b < c.Bursts && len(out) > bl; b++ {
			start := rng.Intn(len(out) - bl)
			for i := start; i < start+bl; i++ {
				out[i] += bs * rng.NormFloat64()
			}
		}
	}
	if c.HumDB != 0 && sp > 0 {
		amp := math.Sqrt(sp * math.Pow(10, c.HumDB/10) / 0.46625) // 0.46625 = power of the unit-amplitude harmonic mix
		ph := rng.Float64() * 2 * math.Pi
		for i := range out {
			t := float64(i) / rate
			out[i] += amp * (0.8*math.Sin(2*math.Pi*50*t+ph) + 0.45*math.Sin(2*math.Pi*150*t) + 0.3*math.Sin(2*math.Pi*250*t))
		}
	}
	for ti, t := range c.Tones {
		amp := math.Sqrt(2 * sp * math.Pow(10, t.DB/10))
		ph := float64(ti) * 1.7
		for i := range out {
			out[i] += amp * math.Sin(2*math.Pi*t.Hz*float64(i)/rate+ph)
		}
	}
	if c.WobbleDB != 0 && c.WobbleHz > 0 {
		for i := range out {
			db := c.WobbleDB * math.Sin(2*math.Pi*c.WobbleHz*float64(i)/rate)
			out[i] *= math.Pow(10, db/20)
		}
	}
	if c.DC != 0 {
		for i := range out {
			out[i] += c.DC
		}
	}
	if c.ClipLevel > 0 {
		for i, v := range out {
			if v > c.ClipLevel {
				out[i] = c.ClipLevel
				st.Clipped++
			} else if v < -c.ClipLevel {
				out[i] = -c.ClipLevel
				st.Clipped++
			}
		}
	}
	return out, st, nil
}

func fracTap(t float64) float64 {
	const hw = 8.0
	if math.Abs(t) >= hw {
		return 0
	}
	s := 1.0
	if math.Abs(t) > 1e-12 {
		s = math.Sin(math.Pi*t) / (math.Pi * t)
	}
	u := (t + hw) / (2 * hw)
	return s * (0.42 - 0.5*math.Cos(2*math.Pi*u) + 0.08*math.Cos(4*math.Pi*u))
}

// activePower is the mean power over 1024-sample blocks whose energy is at
// least 1% of the loudest block.
func activePower(x []float64) float64 {
	const blk = 1024
	var energies []float64
	maxE := 0.0
	for i := 0; i < len(x); i += blk {
		e := 0.0
		n := 0
		for j := i; j < i+blk && j < len(x); j++ {
			e += x[j] * x[j]
			n++
		}
		e /= float64(n)
		energies = append(energies, e)
		maxE = math.Max(maxE, e)
	}
	s, c := 0.0, 0.0
	for _, e := range energies {
		if e >= 0.01*maxE && e > 0 {
			s += e
			c++
		}
	}
	if c == 0 {
		return 0
	}
	return s / c
}

// Rooms are preset multipath profiles (delay ms : gain).
var Rooms = map[string][]Echo{
	"none":  nil,
	"room":  {{1.2, 0.4}, {3.1, 0.25}, {4.6, -0.15}},
	"hall":  {{0.7, 0.55}, {1.9, -0.4}, {3.3, 0.3}, {4.8, 0.2}},
	"harsh": {{0.8, 0.5}, {2.1, -0.35}, {4.0, 0.2}},
}
