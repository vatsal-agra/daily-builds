package channel

import (
	"math"
	"math/rand"
	"testing"

	"warble/dsp"
)

// band-limited test signal occupying bins 24..151 of a 1024 FFT
func bandSignal(n int) []float64 {
	rng := rand.New(rand.NewSource(1))
	x := make([]float64, n)
	for k := 24; k <= 151; k++ {
		ph := rng.Float64() * 2 * math.Pi
		for i := range x {
			x[i] += math.Cos(2*math.Pi*float64(k)*float64(i)/1024 + ph)
		}
	}
	return x
}

func TestSNRIsInBand(t *testing.T) {
	x := bandSignal(1 << 15)
	y, st, err := Apply(x, Config{Rate: 48000, Noise: true, SNRdB: 10, Seed: 1})
	if err != nil {
		t.Fatal(err)
	}
	// measure in-band signal and noise power with an FFT of the difference
	ps, pn := 0.0, 0.0
	nfft := 1 << 15
	sx := make([]complex128, nfft)
	nx := make([]complex128, nfft)
	for i := 0; i < nfft; i++ {
		sx[i] = complex(x[i], 0)
		nx[i] = complex(y[i]-x[i], 0)
	}
	dsp.FFT(sx)
	dsp.FFT(nx)
	for k := 24 * 32; k <= 151*32; k++ {
		ps += real(sx[k])*real(sx[k]) + imag(sx[k])*imag(sx[k])
		pn += real(nx[k])*real(nx[k]) + imag(nx[k])*imag(nx[k])
	}
	snr := 10 * math.Log10(ps/pn)
	if math.Abs(snr-10) > 0.5 || st.NoiseSigma == 0 {
		t.Fatalf("in-band SNR %.2f dB", snr)
	}
}

func TestImpairmentsDeterministicAndShaped(t *testing.T) {
	x := bandSignal(4800)
	cfg := Config{Rate: 48000, Noise: true, SNRdB: 5, Echoes: []Echo{{DelayMs: 1.25, Gain: 0.5}}, PPM: 500,
		LeadSec: 0.1, TailSec: 0.05, Bursts: 2, BurstMs: 5, BurstDB: 0, HumDB: -10, Tones: []Tone{{Hz: 2000, DB: -10}},
		DC: 0.01, WobbleDB: 3, WobbleHz: 1, ClipLevel: 0.9, Gain: 0.5, Seed: 4}
	a, sa, _ := Apply(x, cfg)
	b, _, _ := Apply(x, cfg)
	for i := range a {
		if a[i] != b[i] {
			t.Fatal("not deterministic")
		}
	}
	for _, v := range a {
		if math.Abs(v) > 0.9+1e-12 {
			t.Fatal("clip level exceeded")
		}
	}
	if sa.Clipped == 0 {
		t.Fatal("expected clipping")
	}
	// length: lead + (signal+echo tail) resampled + tail
	want := 4800 + 60 + 16 + 4800 + 2400
	if d := len(a) - want; d < -10 || d > 10 {
		t.Fatalf("length %d want ≈%d", len(a), want)
	}
	if _, _, err := Apply(x, Config{Rate: 0}); err == nil {
		t.Fatal("rate 0 must error")
	}
}

func TestEchoIsExactDelayedCopy(t *testing.T) {
	x := make([]float64, 200)
	x[10] = 1
	y, _, _ := Apply(x, Config{Rate: 48000, Echoes: []Echo{{DelayMs: 1, Gain: -0.5}}}) // 48 samples
	if y[10] != 1 || math.Abs(y[58]+0.5) > 1e-12 {
		t.Fatalf("echo: y[10]=%v y[58]=%v", y[10], y[58])
	}
}

func TestParsers(t *testing.T) {
	e, err := ParseEchoes(" 1.2:0.4, 3:-0.1 ")
	if err != nil || len(e) != 2 || e[1].Gain != -0.1 {
		t.Fatalf("%v %v", e, err)
	}
	for _, bad := range []string{"1", "a:b", "-1:0.5", "2000:1", "NaN:1"} {
		if _, err := ParseEchoes(bad); err == nil {
			t.Fatalf("ParseEchoes(%q) must fail", bad)
		}
	}
	if _, err := ParseTones("0:3"); err == nil {
		t.Fatal("0 Hz tone must fail")
	}
	if tn, err := ParseTones("1500:-3"); err != nil || tn[0].Hz != 1500 {
		t.Fatal("tone parse")
	}
}
