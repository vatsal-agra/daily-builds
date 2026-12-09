package dsp

import (
	"bytes"
	"encoding/binary"
	"math"
	"math/cmplx"
	"math/rand"
	"testing"
)

func TestFFTMatchesNaiveDFT(t *testing.T) {
	rng := rand.New(rand.NewSource(1))
	for _, n := range []int{1, 2, 8, 64, 1024} {
		x := make([]complex128, n)
		for i := range x {
			x[i] = complex(rng.NormFloat64(), rng.NormFloat64())
		}
		got := append([]complex128(nil), x...)
		FFT(got)
		for k := 0; k < n; k++ {
			var s complex128
			for j := 0; j < n; j++ {
				s += x[j] * cmplx.Exp(complex(0, -2*math.Pi*float64(j*k)/float64(n)))
			}
			if cmplx.Abs(s-got[k]) > 1e-8*float64(n) {
				t.Fatalf("n=%d k=%d: %v vs %v", n, k, got[k], s)
			}
		}
		IFFT(got)
		for i := range x {
			if cmplx.Abs(got[i]-x[i]) > 1e-9 {
				t.Fatalf("IFFT(FFT(x)) != x at n=%d", n)
			}
		}
	}
}

func TestFFTRejectsNonPow2(t *testing.T) {
	defer func() {
		if recover() == nil {
			t.Fatal("expected panic")
		}
	}()
	FFT(make([]complex128, 12))
}

func wav(format, ch uint16, rate uint32, bits uint16, data []byte, extra []byte) []byte {
	var b bytes.Buffer
	fmtc := make([]byte, 16)
	binary.LittleEndian.PutUint16(fmtc[0:], format)
	binary.LittleEndian.PutUint16(fmtc[2:], ch)
	binary.LittleEndian.PutUint32(fmtc[4:], rate)
	binary.LittleEndian.PutUint16(fmtc[12:], ch*bits/8)
	binary.LittleEndian.PutUint16(fmtc[14:], bits)
	body := []byte("WAVE")
	body = append(body, extra...)
	body = append(body, "fmt "...)
	body = binary.LittleEndian.AppendUint32(body, 16)
	body = append(body, fmtc...)
	body = append(body, "data"...)
	body = binary.LittleEndian.AppendUint32(body, uint32(len(data)))
	body = append(body, data...)
	b.WriteString("RIFF")
	binary.Write(&b, binary.LittleEndian, uint32(len(body)))
	b.Write(body)
	return b.Bytes()
}

func TestWAVFormats(t *testing.T) {
	// 16-bit stereo: channels averaged
	d16 := []byte{}
	d16 = binary.LittleEndian.AppendUint16(d16, uint16(16384))
	d16 = binary.LittleEndian.AppendUint16(d16, uint16(0))
	a, err := DecodeWAV(wav(1, 2, 44100, 16, d16, []byte("LIST\x03\x00\x00\x00abc\x00")))
	if err != nil || a.Rate != 44100 || len(a.Samples) != 1 || math.Abs(a.Samples[0]-0.25) > 1e-9 {
		t.Fatalf("16-bit stereo: %v %+v", err, a)
	}
	// 8-bit unsigned
	a, _ = DecodeWAV(wav(1, 1, 8000, 8, []byte{128, 255, 0}, nil))
	if a.Samples[0] != 0 || a.Samples[2] != -1 {
		t.Fatalf("8-bit: %v", a.Samples)
	}
	// 24-bit negative
	a, _ = DecodeWAV(wav(1, 1, 48000, 24, []byte{0x00, 0x00, 0xC0}, nil))
	if math.Abs(a.Samples[0]+0.5) > 1e-9 {
		t.Fatalf("24-bit: %v", a.Samples)
	}
	// float32 with a NaN (sanitised to 0)
	f := binary.LittleEndian.AppendUint32(nil, math.Float32bits(0.5))
	f = binary.LittleEndian.AppendUint32(f, math.Float32bits(float32(math.NaN())))
	a, _ = DecodeWAV(wav(3, 1, 48000, 32, f, nil))
	if a.Samples[0] != 0.5 || a.Samples[1] != 0 {
		t.Fatalf("float: %v", a.Samples)
	}
	// errors
	for _, bad := range [][]byte{nil, []byte("RIFF0000WAVX"), wav(2, 1, 48000, 16, []byte{0, 0}, nil), wav(1, 0, 48000, 16, nil, nil)} {
		if _, err := DecodeWAV(bad); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}

func TestWAVRoundTripAndTruncation(t *testing.T) {
	in := &Audio{Rate: 48000, Samples: []float64{0, 0.5, -0.5, 1.5, -2}}
	var b bytes.Buffer
	if err := EncodeWAV(&b, in); err != nil {
		t.Fatal(err)
	}
	out, err := DecodeWAV(b.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	want := []float64{0, 0.5, -0.5, 1, -1} // clipped
	for i := range want {
		if math.Abs(out.Samples[i]-want[i]) > 1e-4 {
			t.Fatalf("sample %d: %v", i, out.Samples[i])
		}
	}
	// a recording cut mid-file still yields the samples present
	cut := b.Bytes()[:len(b.Bytes())-4]
	out, err = DecodeWAV(cut)
	if err != nil || len(out.Samples) != 3 {
		t.Fatalf("truncated: %v %d", err, len(out.Samples))
	}
}

func TestResamplePreservesTone(t *testing.T) {
	const f = 3000.0
	x := make([]float64, 48000)
	for i := range x {
		x[i] = math.Sin(2 * math.Pi * f * float64(i) / 48000)
	}
	y := Resample(x, 48000.0/44100, 24) // 48 k → 44.1 k
	worst := 0.0
	for i := 100; i < len(y)-100; i++ {
		want := math.Sin(2 * math.Pi * f * float64(i) / 44100)
		worst = math.Max(worst, math.Abs(y[i]-want))
	}
	if worst > 2e-3 {
		t.Fatalf("resample error %.2e", worst)
	}
	if Resample(nil, 1, 8) != nil || Resample(x, 0, 8) != nil {
		t.Fatal("degenerate inputs must return nil")
	}
}
