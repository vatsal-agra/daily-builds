package modem

import (
	"math/bits"
	"math/rand"
	"runtime"
	"sync"

	"warble/channel"
	"warble/ofdm"
)

// SweepPoint is the measured performance of one profile at one SNR.
type SweepPoint struct {
	Profile   string  `json:"profile"`
	SNRdB     float64 `json:"snr_db"`
	Trials    int     `json:"trials"`
	FramesOK  int     `json:"frames_ok"`
	HeadersOK int     `json:"headers_ok"`
	BitErrors int     `json:"bit_errors"`
	Bits      int     `json:"bits"`
	RawErrors float64 `json:"-"`
	PreFECBER float64 `json:"pre_fec_ber"` // mean over frames whose header decoded
	MeasSNRdB float64 `json:"measured_snr_db"`
	FER       float64 `json:"fer"`
	BER       float64 `json:"ber"`
}

// SweepConfig describes a sweep.
type SweepConfig struct {
	Profiles []Profile
	SNRs     []float64
	Trials   int
	Payload  int            // bytes per trial frame
	Channel  channel.Config // template: SNRdB, Noise and Seed are overwritten
	Seed     int64
	Workers  int
}

// Sweep measures frame- and bit-error rates by actually transmitting random
// payloads through the channel simulator and decoding them. Post-FEC bit
// errors count every bit of a frame whose header was lost.
func Sweep(m *ofdm.Modem, c SweepConfig) []SweepPoint {
	if c.Workers <= 0 {
		c.Workers = runtime.NumCPU()
	}
	type job struct{ pi, si, trial int }
	type outcome struct {
		pi, si      int
		hdr, ok     bool
		errs, nbits int
		raw, snr    float64
	}
	jobs := make(chan job)
	results := make(chan outcome)
	var wg sync.WaitGroup
	for w := 0; w < c.Workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := range jobs {
				p := c.Profiles[j.pi]
				seed := c.Seed + int64(j.pi)*1_000_003 + int64(j.si)*10_007 + int64(j.trial)*101
				data := make([]byte, c.Payload)
				rand.New(rand.NewSource(seed)).Read(data)
				o := DefaultTx(p)
				o.LeadIn, o.TailOut = 0.1, 0.1
				s, _ := Encode(m, "sweep", data, o)
				cfg := c.Channel
				cfg.Noise, cfg.SNRdB, cfg.Seed = true, c.SNRs[j.si], seed
				if cfg.Rate == 0 {
					cfg.Rate = m.P.Rate
				}
				y, _, _ := channel.Apply(s, cfg)
				res, _ := Decode(m, y, m.P.Rate)
				oc := outcome{pi: j.pi, si: j.si, nbits: 8 * len(data), errs: 8 * len(data)}
				for _, fr := range res.Frames {
					if !fr.HeaderOK || fr.Header.Name != "sweep" {
						continue
					}
					oc.hdr = true
					oc.snr = fr.SNRdB
					oc.ok = fr.PayloadOK
					oc.errs = 0
					for i := range data {
						oc.errs += bits.OnesCount8(data[i] ^ fr.Payload[i])
					}
					if fr.PayloadOK {
						oc.raw = fr.PreFECBER
					} else {
						oc.raw = -1
					}
					break
				}
				results <- oc
			}
		}()
	}
	go func() {
		for pi := range c.Profiles {
			for si := range c.SNRs {
				for t := 0; t < c.Trials; t++ {
					jobs <- job{pi, si, t}
				}
			}
		}
		close(jobs)
	}()
	go func() { wg.Wait(); close(results) }()

	pts := make([]SweepPoint, len(c.Profiles)*len(c.SNRs))
	rawN := make([]int, len(pts))
	snrN := make([]int, len(pts))
	for i := range pts {
		pts[i].Profile = c.Profiles[i/len(c.SNRs)].Name
		pts[i].SNRdB = c.SNRs[i%len(c.SNRs)]
	}
	for oc := range results {
		pt := &pts[oc.pi*len(c.SNRs)+oc.si]
		i := oc.pi*len(c.SNRs) + oc.si
		pt.Trials++
		pt.Bits += oc.nbits
		pt.BitErrors += oc.errs
		if oc.hdr {
			pt.HeadersOK++
			pt.MeasSNRdB += oc.snr
			snrN[i]++
		}
		if oc.ok {
			pt.FramesOK++
			pt.RawErrors += oc.raw
			rawN[i]++
		}
	}
	for i := range pts {
		pt := &pts[i]
		pt.FER = 1 - float64(pt.FramesOK)/float64(pt.Trials)
		pt.BER = float64(pt.BitErrors) / float64(pt.Bits)
		if rawN[i] > 0 {
			pt.PreFECBER = pt.RawErrors / float64(rawN[i])
		}
		if snrN[i] > 0 {
			pt.MeasSNRdB /= float64(snrN[i])
		}
	}
	return pts
}

// Threshold returns the lowest swept SNR at and above which every point of
// the profile has FER ≤ maxFER (NaN-free: returns ok=false if none).
func Threshold(pts []SweepPoint, profile string, maxFER float64) (float64, bool) {
	var mine []SweepPoint
	for _, p := range pts {
		if p.Profile == profile {
			mine = append(mine, p)
		}
	}
	best, ok := 0.0, false
	for i := len(mine) - 1; i >= 0; i-- {
		if mine[i].FER > maxFER {
			break
		}
		best, ok = mine[i].SNRdB, true
	}
	return best, ok
}
