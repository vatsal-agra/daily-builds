package modem

import (
	"bytes"
	"math/rand"
	"testing"

	"warble/channel"
	"warble/dsp"
	"warble/ofdm"
)

func rnd(n int, seed int64) []byte {
	b := make([]byte, n)
	rand.New(rand.NewSource(seed)).Read(b)
	return b
}

func roundTrip16(t *testing.T, x []float64) []float64 {
	var buf bytes.Buffer
	if err := dsp.EncodeWAV(&buf, &dsp.Audio{Rate: 48000, Samples: x}); err != nil {
		t.Fatal(err)
	}
	a, err := dsp.DecodeWAV(buf.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	return a.Samples
}

type attack struct {
	name    string
	profile string
	size    int
	frame   int
	cfg     channel.Config
	post    func([]float64) []float64
	quant   bool
}

func TestAttacks(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	attacks := []attack{
		{name: "polarity-inverted", cfg: channel.Config{Noise: true, SNRdB: 15, Gain: -1}},
		{name: "strong-late-echo", cfg: channel.Config{Noise: true, SNRdB: 15, Gain: 0.35, Echoes: []channel.Echo{{DelayMs: 2, Gain: 1 / 0.35}}}},
		{name: "tone-1500Hz-0dB", cfg: channel.Config{Noise: true, SNRdB: 15, Tones: []channel.Tone{{Hz: 1500, DB: 0}}}},
		{name: "tone-1530Hz-0dB", cfg: channel.Config{Noise: true, SNRdB: 15, Tones: []channel.Tone{{Hz: 1530, DB: 0}}}},
		{name: "bursts-6x30ms+10dB", cfg: channel.Config{Noise: true, SNRdB: 15, Bursts: 6, BurstMs: 30, BurstDB: 10}},
		{name: "clip-1.5xRMS", cfg: channel.Config{Noise: true, SNRdB: 20, ClipLevel: 0.18}},
		{name: "hum+20dB", cfg: channel.Config{Noise: true, SNRdB: 15, HumDB: 20}},
		{name: "dc+0.3", cfg: channel.Config{Noise: true, SNRdB: 15, DC: 0.3}, quant: true},
		{name: "quiet-gain0.003-16bit", cfg: channel.Config{Gain: 0.003}, quant: true},
		{name: "empty-file", size: 0, cfg: channel.Config{Noise: true, SNRdB: 15}},
		{name: "frame-size-1", size: 40, frame: 1, cfg: channel.Config{Noise: true, SNRdB: 15}},
		{name: "ppm+1000", cfg: channel.Config{Noise: true, SNRdB: 15, PPM: 1000}},
		{name: "ppm-1000", cfg: channel.Config{Noise: true, SNRdB: 15, PPM: -1000}},
		{name: "wobble-6dB-0.7Hz", cfg: channel.Config{Noise: true, SNRdB: 15, WobbleDB: 6, WobbleHz: 0.7}},
		{name: "turbo-room-22dB", profile: "turbo", cfg: channel.Config{Noise: true, SNRdB: 22, Echoes: channel.Rooms["room"]}},
		{name: "no-lead-no-tail", cfg: channel.Config{Noise: true, SNRdB: 15}, post: func(x []float64) []float64 {
			// strip the encoder's silence on both ends
			a, b := 0, len(x)
			for a < b && x[a] == 0 {
				a++
			}
			for b > a && x[b-1] == 0 {
				b--
			}
			return x[a:b]
		}},
	}
	for _, at := range attacks {
		prof := at.profile
		if prof == "" {
			prof = "robust"
		}
		size := at.size
		if size == 0 && at.name != "empty-file" {
			size = 3000
		}
		p, _ := ProfileByName(prof)
		data := rnd(size, 11)
		o := DefaultTx(p)
		if at.frame > 0 {
			o.FramePayload = at.frame
		}
		s, err := Encode(m, "a.bin", data, o)
		if err != nil {
			t.Fatal(err)
		}
		if at.post != nil {
			s = at.post(s)
		}
		at.cfg.Rate, at.cfg.Seed = 48000, 5
		y, _, err := channel.Apply(s, at.cfg)
		if err != nil {
			t.Fatal(err)
		}
		if at.quant {
			y = roundTrip16(t, y)
		}
		res, err := Decode(m, y, 48000)
		if err != nil {
			t.Fatal(err)
		}
		ok := len(res.Transfers) == 1 && res.Transfers[0].Complete && bytes.Equal(res.Transfers[0].Data, data)
		okFrames, bursts := 0, 0
		for _, fr := range res.Frames {
			if fr.PayloadOK {
				okFrames++
			}
			bursts += fr.BadSymbols
		}
		if !ok {
			t.Errorf("%-24s FAIL frames=%d okFrames=%d", at.name, len(res.Frames), okFrames)
			for _, fr := range res.Frames {
				t.Logf("    pos=%d corr=%.2f hdr=%v pay=%v snr=%.1f evm=%.1f err=%s", fr.Pos, fr.Detection.Corr, fr.HeaderOK, fr.PayloadOK, fr.SNRdB, fr.EVMSNRdB, fr.Err)
			}
		} else {
			t.Logf("%-24s ok   frames=%d burstSyms=%d snr=%.1f evm=%.1f", at.name, len(res.Frames), bursts, res.Frames[0].SNRdB, res.Frames[0].EVMSNRdB)
		}
	}
}
