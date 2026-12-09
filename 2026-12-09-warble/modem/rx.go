package modem

import (
	"errors"
	"fmt"
	"hash/crc32"
	"math"

	"warble/dsp"
	"warble/fec"
	"warble/ofdm"
)

// FrameResult describes one detected frame.
type FrameResult struct {
	Pos        int // preamble body start (samples at the modem rate)
	Detection  ofdm.Detection
	Header     Header
	HeaderOK   bool
	PayloadOK  bool
	Payload    []byte // decoded payload (only trustworthy when PayloadOK)
	Err        string
	SNRdB      float64      // mean per-carrier SNR from the training symbols
	EVMSNRdB   float64      // decision-directed SNR of equalised payload points
	PreFECBER  float64      // raw channel bit error rate (valid when PayloadOK)
	Shifts     int          // FFT-window re-alignments (clock drift tracking)
	DriftSamp  float64      // max accumulated timing drift tracked (samples)
	BadSymbols int          // symbols flagged by pilot residuals (bursts)
	Jammed     int          // carriers erased as narrowband-jammed
	TrainUsed  int          // 0 = both training symbols, 1/2 = the other was burst-rejected
	Refined    int          // header symbols reused as extra training
	CarrierSNR []float64    // per active carrier, linear
	JamMask    []bool       // per active carrier: erased as narrowband-jammed
	Channel    []complex128 // per active carrier
	Points     []complex128 // subsample of equalised payload points
}

// Transfer is a reassembled (possibly partial) file.
type Transfer struct {
	FileID   uint32
	Name     string
	Total    int
	Count    int
	Profile  Profile
	Data     []byte
	Have     []bool // per frame
	Span     int    // payload bytes per (non-final) frame; 0 if unknown
	Complete bool
}

// MissingRanges lists [start, end) byte ranges of missing frames.
func (t *Transfer) MissingRanges() [][2]int {
	var out [][2]int
	for _, s := range t.Missing() {
		lo := s * t.Span
		hi := lo + t.Span
		if s == t.Count-1 || hi > t.Total {
			hi = t.Total
		}
		out = append(out, [2]int{lo, hi})
	}
	return out
}

// Missing lists the sequence numbers of frames not received.
func (t *Transfer) Missing() []int {
	var out []int
	for i, ok := range t.Have {
		if !ok {
			out = append(out, i)
		}
	}
	return out
}

// Result is the outcome of decoding a recording.
type Result struct {
	Frames    []FrameResult
	Transfers []*Transfer
	InputRate int
	Seconds   float64
}

// Decode finds and decodes every frame in a recording.
func Decode(m *ofdm.Modem, samples []float64, rate int) (*Result, error) {
	if rate <= 0 {
		return nil, errors.New("invalid sample rate")
	}
	if rate < 16000 {
		return nil, fmt.Errorf("sample rate %d Hz is too low: Warble uses up to 7.1 kHz and needs ≥ 16 kHz", rate)
	}
	res := &Result{InputRate: rate, Seconds: float64(len(samples)) / float64(rate)}
	r := samples
	if rate != m.P.Rate {
		r = dsp.Resample(samples, float64(rate)/float64(m.P.Rate), 24)
	}
	if len(r) < 4*m.SymLen() {
		return res, nil
	}
	bp := m.Bandpass(r)
	det := m.NewDetector(bp)
	from := 0
	for {
		d, ok := det.Next(from)
		if !ok {
			break
		}
		fr := decodeAt(m, bp, d)
		res.Frames = append(res.Frames, fr)
		if fr.HeaderOK {
			p, _ := ProfileByID(fr.Header.Profile)
			from = d.Pos + FrameSamples(m, p, int(fr.Header.Len)) - m.P.CP
		} else {
			from = d.Region[1] + 1
		}
	}
	res.Transfers = assemble(res.Frames)
	return res, nil
}

func symbolsLLR(f *ofdm.FrameRx, n int, mod ofdm.Modulation, keepPts bool) (llr []float64, pts []complex128, bad int) {
	llr = make([]float64, 0, n*len(f.H))
	jam := f.DataJammed()
	for s := 0; s < n; s++ {
		so := f.Next()
		if so.Inflate > 1 {
			bad++
		}
		for i, z := range so.Z {
			llr = mod.LLRs(llr, z, so.VarDim[i])
			if keepPts && !jam[i] {
				pts = append(pts, z)
			}
		}
	}
	return
}

func decodeBlock(llr []float64, rate fec.Rate, nbytes int, seed byte, salt uint64) ([]byte, error) {
	d := fec.Deinterleave(llr, salt)
	codedLen := fec.PuncturedLen(nbytes*8, rate)
	if codedLen > len(d) {
		return nil, errors.New("too few coded bits")
	}
	mother, err := fec.Depuncture(d[:codedLen], rate, 2*(nbytes*8+fec.Tail))
	if err != nil {
		return nil, err
	}
	bits, err := fec.Viterbi(mother)
	if err != nil {
		return nil, err
	}
	return fec.BitsToBytes(fec.Scramble(bits, seed)), nil
}

func decodeAt(m *ofdm.Modem, r []float64, d ofdm.Detection) FrameResult {
	fr := FrameResult{Pos: d.Pos, Detection: d}
	f := m.StartFrame(r, d.Pos)
	fr.SNRdB = f.MeanSNRdB()
	fr.Jammed = f.JammedCount
	for _, k := range m.Carriers {
		fr.CarrierSNR = append(fr.CarrierSNR, f.SNR[k])
		fr.Channel = append(fr.Channel, f.H[k])
	}
	hs := HeaderSymbols(m)
	hllr, _, _ := symbolsLLR(f, hs, ofdm.BPSK, false)
	hb, err := decodeBlock(hllr, fec.Rate12, headerBytes, headerSeed, headerSalt)
	if err == nil {
		fr.Header, err = UnmarshalHeader(hb)
	}
	if err != nil {
		fr.Err = err.Error()
		return fr
	}
	fr.HeaderOK = true
	// The header is now known exactly: use its symbols as extra training.
	hbits := codeBlock(hb, fec.Rate12, headerSeed, headerSalt, len(m.Data))
	known := make([][]complex128, hs)
	for s := range known {
		known[s] = make([]complex128, len(m.Data))
		for i := range known[s] {
			known[s][i] = ofdm.BPSK.Map(hbits[s*len(m.Data)+i:])
		}
	}
	f.Refine(known)
	fr.SNRdB = f.MeanSNRdB()
	fr.Jammed = f.JammedCount
	fr.TrainUsed, fr.Refined = f.TrainUsed, f.Refined
	fr.CarrierSNR, fr.Channel, fr.JamMask = fr.CarrierSNR[:0], fr.Channel[:0], nil
	for _, k := range m.Carriers {
		fr.JamMask = append(fr.JamMask, f.Jammed[k])
		fr.CarrierSNR = append(fr.CarrierSNR, f.SNR[k])
		fr.Channel = append(fr.Channel, f.H[k])
	}
	p, _ := ProfileByID(fr.Header.Profile)
	n := int(fr.Header.Len)
	ps := PayloadSymbols(m, p, n)
	pllr, pts, bad := symbolsLLR(f, ps, p.Mod, true)
	fr.Shifts, fr.DriftSamp, fr.BadSymbols = f.Shifts, f.MaxDrift, bad
	// decision-directed SNR of the equalised constellation
	var es, en float64
	for _, z := range pts {
		q := p.Mod.Nearest(z)
		es += real(q)*real(q) + imag(q)*imag(q)
		e := z - q
		en += real(e)*real(e) + imag(e)*imag(e)
	}
	if en > 0 {
		fr.EVMSNRdB = 10 * math.Log10(es/en)
	} else if len(pts) > 0 {
		fr.EVMSNRdB = 99
	}
	step := 1
	if len(pts) > 1500 {
		step = len(pts) / 1500
	}
	for i := 0; i < len(pts); i += step {
		fr.Points = append(fr.Points, pts[i])
	}
	payload, err := decodeBlock(pllr, p.Rate, n, payloadSeed(fr.Header.Seq), payloadSalt(fr.Header.Seq))
	if err != nil {
		fr.Err = err.Error()
		return fr
	}
	fr.Payload = payload // kept even on CRC failure (for BER measurement); PayloadOK gates use
	if crc32.ChecksumIEEE(payload) != fr.Header.PayloadCRC {
		fr.Err = "payload CRC mismatch"
		return fr
	}
	fr.PayloadOK = true
	// raw (pre-FEC) channel BER: re-encode and compare hard decisions
	tx := codeBlock(payload, p.Rate, payloadSeed(fr.Header.Seq), payloadSalt(fr.Header.Seq), len(m.Data)*p.Mod.BPS)
	errs := 0
	for i, b := range tx {
		hard := byte(0)
		if pllr[i] < 0 {
			hard = 1
		}
		if hard != b {
			errs++
		}
	}
	if len(tx) > 0 {
		fr.PreFECBER = float64(errs) / float64(len(tx))
	}
	return fr
}

func assemble(frames []FrameResult) []*Transfer {
	byID := map[uint32]*Transfer{}
	var order []uint32
	for _, fr := range frames {
		if !fr.PayloadOK {
			continue
		}
		h := fr.Header
		t, ok := byID[h.FileID]
		if !ok {
			p, _ := ProfileByID(h.Profile)
			t = &Transfer{FileID: h.FileID, Name: h.Name, Total: int(h.Total), Count: int(h.Count),
				Profile: p, Data: make([]byte, h.Total), Have: make([]bool, h.Count)}
			byID[h.FileID] = t
			order = append(order, h.FileID)
		}
		if int(h.Count) != t.Count || int(h.Total) != t.Total || h.Name != t.Name {
			continue // conflicting metadata (FileID collision) — ignore frame
		}
		switch {
		case h.Seq > 0:
			t.Span = int(h.Offset) / int(h.Seq)
		case h.Count > 1:
			t.Span = int(h.Len)
		default:
			t.Span = int(h.Total)
		}
		copy(t.Data[h.Offset:], fr.Payload)
		t.Have[h.Seq] = true
	}
	out := make([]*Transfer, 0, len(order))
	for _, id := range order {
		t := byID[id]
		t.Complete = true
		for _, ok := range t.Have {
			t.Complete = t.Complete && ok
		}
		out = append(out, t)
	}
	return out
}
