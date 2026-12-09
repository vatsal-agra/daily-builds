package modem

import (
	"bytes"
	"math"
	"math/rand"
	"sync"
	"testing"

	"warble/channel"
	"warble/ofdm"
)

// Regression tests for the findings in REVIEW.md.

func decodeOne(t *testing.T, m *ofdm.Modem, y []float64) *Result {
	t.Helper()
	res, err := Decode(m, y, m.P.Rate)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

// R1/R2: receiver performance is close to theory on AWGN (LMMSE channel
// estimation + header-aided refinement; previously 6x theory).
func TestNearTheoryBER(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	p, _ := ProfileByName("robust")
	s, _ := Encode(m, "x", rnd(4000, 2), DefaultTx(p))
	y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: 10, Seed: 3})
	res := decodeOne(t, m, y)
	if len(res.Frames) != 1 || !res.Frames[0].PayloadOK {
		t.Fatal("frame lost")
	}
	theory := 0.5 * math.Erfc(math.Sqrt(10)/math.Sqrt2) // QPSK at Es/N0 = 10 dB
	if ber := res.Frames[0].PreFECBER; ber > 2*theory {
		t.Fatalf("pre-FEC BER %.2e > 2× theory %.2e", ber, theory)
	}
	if d := res.Frames[0].SNRdB - 10; math.Abs(d) > 1.5 {
		t.Fatalf("SNR estimate off by %.1f dB", d)
	}
}

// R5: clean or merely quiet signals must not trigger jam/burst detection.
func TestNoFalseJamOrBurst(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	p, _ := ProfileByName("turbo")
	s, _ := Encode(m, "x", rnd(3000, 4), DefaultTx(p))
	for _, g := range []float64{1, 0.003} {
		y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Gain: g, Echoes: channel.Rooms["room"]})
		y = roundTrip16(t, y)
		res := decodeOne(t, m, y)
		fr := res.Frames[0]
		if !fr.PayloadOK || fr.Jammed != 0 || fr.BadSymbols != 0 {
			t.Fatalf("gain %v: ok=%v jammed=%d bursts=%d", g, fr.PayloadOK, fr.Jammed, fr.BadSymbols)
		}
	}
}

// R7: a noise burst landing exactly on a training symbol is rejected via
// the preamble consistency check and the frame still decodes.
func TestBurstOnTrainingSymbol(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	p, _ := ProfileByName("robust")
	data := rnd(3000, 5)
	s, _ := Encode(m, "x", data, DefaultTx(p))
	for which := 1; which <= 2; which++ {
		y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: 15, Seed: 9})
		// find the frame and blast training symbol `which` with +10 dB noise
		det := m.NewDetector(m.Bandpass(y)).Candidates()
		start := det[0].Pos + which*m.SymLen() - m.P.CP
		rng := rand.New(rand.NewSource(1))
		for i := start; i < start+m.SymLen(); i++ {
			y[i] += 0.12 * math.Sqrt(10) * rng.NormFloat64()
		}
		res := decodeOne(t, m, y)
		if len(res.Transfers) != 1 || !bytes.Equal(res.Transfers[0].Data, data) {
			t.Fatalf("burst on T%d: transfer lost", which)
		}
		if res.Frames[0].TrainUsed != 3-which {
			t.Fatalf("burst on T%d: expected training symbol %d to be used, got %d", which, 3-which, res.Frames[0].TrainUsed)
		}
	}
}

// R9: the gap map of a partial transfer reports the right byte ranges even
// when the frame size does not divide the file evenly.
func TestPartialGapMap(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	p, _ := ProfileByName("fast")
	data := rnd(10000, 6)
	s, _ := Encode(m, "t.bin", data, DefaultTx(p))
	cut := s[:FrameSamples(m, p, 4096)+int(0.25*48000)+2000] // first frame + a bit
	res := decodeOne(t, m, cut)
	if len(res.Transfers) != 1 {
		t.Fatalf("transfers=%d", len(res.Transfers))
	}
	tr := res.Transfers[0]
	if tr.Complete || !tr.Have[0] || tr.Have[1] || tr.Have[2] {
		t.Fatalf("have=%v", tr.Have)
	}
	want := [][2]int{{4096, 8192}, {8192, 10000}}
	got := tr.MissingRanges()
	if len(got) != 2 || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("ranges %v, want %v", got, want)
	}
	if !bytes.Equal(tr.Data[:4096], data[:4096]) {
		t.Fatal("received part corrupted")
	}
}

// R10: fades are applied to cyclic extensions, never to demodulated samples.
func TestFadeOnlyOnExtensions(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	p, _ := ProfileByName("robust")
	h := Header{Profile: p.ID, Count: 1, Total: 10, Name: "f"}
	out, err := EncodeFrame(m, h, rnd(10, 7))
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != FrameSamples(m, p, 10) {
		t.Fatalf("len %d != FrameSamples %d", len(out), FrameSamples(m, p, 10))
	}
	pre := out[fadeLen : fadeLen+m.SymLen()]
	want := m.Symbol(m.PreambleF)
	for i := range want {
		if pre[i] != want[i] {
			t.Fatalf("preamble sample %d altered", i)
		}
	}
	n := m.P.N
	body := out[len(out)-fadeLen-n : len(out)-fadeLen]
	tail := out[len(out)-fadeLen:]
	for i := range tail {
		w := 0.5 - 0.5*math.Cos(math.Pi*float64(fadeLen-1-i)/fadeLen)
		if math.Abs(tail[i]-body[i]*w) > 1e-12 {
			t.Fatalf("tail %d is not a faded cyclic extension", i)
		}
	}
	// the body's last samples continue cyclically into the tail: the last
	// body sample must not be faded (compare against an unfaded neighbour
	// symbol amplitude scale)
	if body[n-1] == 0 && body[n-2] == 0 {
		t.Fatal("body end looks faded")
	}
}

// R11: noise-only input never yields a file, and two transfers in one
// recording are separated.
func TestNoiseAndMultipleTransfers(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	rng := rand.New(rand.NewSource(1))
	x := make([]float64, 48000*20)
	for i := range x {
		x[i] = 0.1 * rng.NormFloat64()
	}
	if res := decodeOne(t, m, x); len(res.Transfers) != 0 {
		t.Fatalf("noise produced %d transfers", len(res.Transfers))
	}
	p, _ := ProfileByName("standard")
	a, _ := Encode(m, "one.txt", []byte("hello one"), DefaultTx(p))
	b, _ := Encode(m, "two.txt", []byte("hello two, longer"), DefaultTx(Profiles[0]))
	res := decodeOne(t, m, append(a, b...))
	if len(res.Transfers) != 2 || string(res.Transfers[0].Data) != "hello one" || string(res.Transfers[1].Data) != "hello two, longer" ||
		res.Transfers[1].Name != "two.txt" {
		t.Fatalf("got %d transfers", len(res.Transfers))
	}
}

// R12: the profile ladder is strictly monotonic in both speed and required SNR.
func TestProfileLadderMonotonic(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	for i := 1; i < len(Profiles); i++ {
		a, b := Profiles[i-1], Profiles[i]
		if !(b.Bitrate(m) > a.Bitrate(m) && b.MinSNR > a.MinSNR) {
			t.Fatalf("%s → %s is not monotonic", a.Name, b.Name)
		}
		if int(b.ID) != i {
			t.Fatalf("profile IDs must equal their index")
		}
	}
}

// R13: a Modem is safe for concurrent use (sweeps decode in parallel).
func TestConcurrentDecode(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	p, _ := ProfileByName("fast")
	data := rnd(1500, 8)
	s, _ := Encode(m, "c", data, DefaultTx(p))
	var wg sync.WaitGroup
	errs := make(chan string, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(seed int64) {
			defer wg.Done()
			y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: 25, Seed: seed})
			res, _ := Decode(m, y, 48000)
			if len(res.Transfers) != 1 || !bytes.Equal(res.Transfers[0].Data, data) {
				errs <- "decode failed"
			}
		}(int64(i))
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		t.Fatal(e)
	}
}
