package modem

import (
	"bytes"
	"math"
	"strings"
	"testing"

	"warble/channel"
	"warble/dsp"
	"warble/ofdm"
)

// Feature tests: one per PLAN.md feature.

// F1 core modem: every profile round-trips byte-exact on a clean channel.
func TestF1AllProfilesClean(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	data := rnd(3000, 1)
	for _, p := range Profiles {
		s, err := Encode(m, "x.bin", data, DefaultTx(p))
		if err != nil {
			t.Fatal(err)
		}
		res := decodeOne(t, m, s)
		if len(res.Transfers) != 1 || !bytes.Equal(res.Transfers[0].Data, data) || res.Transfers[0].Name != "x.bin" {
			t.Fatalf("%s failed", p.Name)
		}
		if res.Frames[0].PreFECBER != 0 || res.Frames[0].EVMSNRdB < 30 {
			t.Fatalf("%s: clean channel BER %.2e EVM %.1f", p.Name, res.Frames[0].PreFECBER, res.Frames[0].EVMSNRdB)
		}
	}
}

// F2 synchronisation: frames found at arbitrary offsets, at any volume, at
// 44.1 kHz, with leading/trailing noise.
func TestF2SyncAnywhere(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	data := rnd(800, 2)
	p, _ := ProfileByName("standard")
	s, _ := Encode(m, "s", data, DefaultTx(p))
	for _, lead := range []float64{0, 0.0123, 1.7} {
		for _, g := range []float64{0.01, 1.5} {
			y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: 18, LeadSec: lead, TailSec: 0.4, Gain: g, ClipLevel: 1, Seed: 3})
			res := decodeOne(t, m, y)
			if len(res.Transfers) != 1 || !bytes.Equal(res.Transfers[0].Data, data) {
				t.Fatalf("lead %.4f gain %v: lost", lead, g)
			}
		}
	}
	y44 := dsp.Resample(s, 48000.0/44100, 24)
	res, _ := Decode(m, y44, 44100)
	if len(res.Transfers) != 1 || !bytes.Equal(res.Transfers[0].Data, data) {
		t.Fatal("44.1 kHz recording not decoded")
	}
	if _, err := Decode(m, s, 8000); err == nil {
		t.Fatal("8 kHz must be rejected")
	}
}

// F3 channel estimation & tracking: multipath + large clock skew + gain
// wobble on a long (4 KiB) frame.
func TestF3MultipathAndDrift(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	data := rnd(4096, 3)
	p, _ := ProfileByName("robust")
	s, _ := Encode(m, "d", data, DefaultTx(p))
	for _, ppm := range []float64{-300, 300} {
		y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: 10, PPM: ppm, Echoes: channel.Rooms["harsh"], WobbleDB: 3, WobbleHz: 0.3, Seed: 4})
		res := decodeOne(t, m, y)
		if len(res.Transfers) != 1 || !bytes.Equal(res.Transfers[0].Data, data) {
			t.Fatalf("ppm %v: lost", ppm)
		}
		fr := res.Frames[0]
		// 300 ppm over ~8 s ≈ 115 samples of drift: tracked by window shifts
		if fr.DriftSamp < 80 || fr.Shifts < 50 {
			t.Fatalf("ppm %v: drift %.1f shifts %d — tracking not exercised", ppm, fr.DriftSamp, fr.Shifts)
		}
	}
}

// F4 FEC + framing: header round-trip and validation; payload corruption is
// caught by CRC rather than delivered.
func TestF4HeaderAndCRC(t *testing.T) {
	h := Header{Profile: 3, FileID: 0xDEADBEEF, Seq: 2, Count: 5, Total: 20000, Offset: 8192, Len: 4096, Name: strings.Repeat("é", 20), PayloadCRC: 7}
	b := h.Marshal()
	g, err := UnmarshalHeader(b)
	if err != nil {
		t.Fatal(err)
	}
	if g.Name != strings.Repeat("é", 16) { // truncated at 32 bytes on a rune boundary
		t.Fatalf("name %q", g.Name)
	}
	g.Name = h.Name
	if g != h {
		t.Fatalf("round trip %+v", g)
	}
	for i := range b {
		c := append([]byte(nil), b...)
		c[i] ^= 0x10
		if _, err := UnmarshalHeader(c); err == nil {
			t.Fatalf("corrupt byte %d accepted", i)
		}
	}
	bad := h
	bad.Seq = 5
	if _, err := UnmarshalHeader(bad.Marshal()); err == nil {
		t.Fatal("seq ≥ count accepted")
	}
	// payload far below threshold: header may decode, payload must never be
	// delivered with wrong bytes
	m := ofdm.New(ofdm.Default)
	p, _ := ProfileByName("turbo")
	data := rnd(2000, 5)
	s, _ := Encode(m, "c", data, DefaultTx(p))
	y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: 8, Seed: 6})
	res := decodeOne(t, m, y)
	for _, tr := range res.Transfers {
		if !bytes.Equal(tr.Data, data) {
			t.Fatal("corrupted payload delivered")
		}
	}
}

// F5 channel simulator: covered in package channel; here, the SNR the
// receiver measures tracks the simulator's setting.
func TestF5MeasuredSNRTracksSimulator(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	p, _ := ProfileByName("robust")
	s, _ := Encode(m, "x", rnd(1500, 7), DefaultTx(p))
	for _, snr := range []float64{6, 12, 20} {
		y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: snr, Seed: 8})
		res := decodeOne(t, m, y)
		if d := res.Frames[0].SNRdB - snr; math.Abs(d) > 1.5 {
			t.Fatalf("set %.0f dB, measured %.1f", snr, res.Frames[0].SNRdB)
		}
	}
}

// F6 sweep: a small sweep produces sane, monotone-ish curves.
func TestF6Sweep(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	pts := Sweep(m, SweepConfig{Profiles: Profiles[1:2], SNRs: []float64{0, 12}, Trials: 3, Payload: 200, Channel: channel.Config{}, Seed: 1})
	if len(pts) != 2 || pts[0].FER != 1 || pts[1].FER != 0 || pts[1].BER != 0 || pts[0].BER == 0 {
		t.Fatalf("%+v", pts)
	}
	if th, ok := Threshold(pts, "robust", 0); !ok || th != 12 {
		t.Fatalf("threshold %v %v", th, ok)
	}
}

// F7 probe: the probe signal decodes, multipath is resolved, the
// recommendation follows the measured SNR.
func TestF7Probe(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	s := ProbeSignal(m)
	y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: 25, Echoes: []channel.Echo{{DelayMs: 2.0, Gain: 0.5}}, Seed: 2})
	res := decodeOne(t, m, y)
	q, ok := Assess(m, res, 3)
	if !ok || q.Frames != 3 {
		t.Fatalf("frames %d", q.Frames)
	}
	if len(q.Paths) < 2 || math.Abs(q.Paths[1].DelayMs-2.0) > 0.1 || math.Abs(q.Paths[1].RelDB+6) > 1.5 {
		t.Fatalf("paths %+v", q.Paths)
	}
	// the recommendation is the fastest profile with MinSNR+margin ≤ SNR
	for _, p := range Profiles {
		if p.MinSNR+3 <= q.SNRdB && p.Bitrate(m) > q.Recommended.Bitrate(m) {
			t.Fatalf("%s qualifies at %.1f dB but %s was recommended", p.Name, q.SNRdB, q.Recommended.Name)
		}
	}
	if r, ok := Recommend(q.SNRdB, 3); !ok || r.MinSNR+3 > q.SNRdB {
		t.Fatalf("recommend %+v", r)
	}
	if r, ok := Recommend(1, 3); ok || r.Name != "ultra" {
		t.Fatal("below everything should fall back to ultra with ok=false")
	}
}

// F8 multi-frame: big file split into frames, a frame lost in the middle
// leaves the rest intact and reported.
func TestF8MultiFrameWithLoss(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	p, _ := ProfileByName("turbo")
	data := rnd(9000, 9)
	o := DefaultTx(p)
	o.FramePayload = 2000
	s, _ := Encode(m, "big.bin", data, o)
	full := decodeOne(t, m, s)
	if len(full.Frames) != 5 || !full.Transfers[0].Complete || !bytes.Equal(full.Transfers[0].Data, data) {
		t.Fatalf("5-frame transfer failed")
	}
	// wipe frame 3 (seq 2) with silence
	start := full.Frames[2].Pos - m.P.CP
	for i := start; i < start+4*m.SymLen(); i++ {
		s[i] = 0
	}
	res := decodeOne(t, m, s)
	tr := res.Transfers[0]
	if tr.Complete || len(tr.Missing()) != 1 || tr.Missing()[0] != 2 {
		t.Fatalf("missing %v", tr.Missing())
	}
	if r := tr.MissingRanges()[0]; r != [2]int{4000, 6000} {
		t.Fatalf("range %v", r)
	}
	if !bytes.Equal(tr.Data[:4000], data[:4000]) || !bytes.Equal(tr.Data[6000:], data[6000:]) {
		t.Fatal("surviving frames corrupted")
	}
}

func TestEncodeValidation(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	o := DefaultTx(Profiles[0])
	o.FramePayload = MaxFramePayload + 1
	if _, err := Encode(m, "x", []byte{1}, o); err == nil {
		t.Fatal("oversized frame accepted")
	}
	o.FramePayload = 1
	if _, err := Encode(m, "x", make([]byte, 70000), o); err == nil {
		t.Fatal(">65535 frames accepted")
	}
}
