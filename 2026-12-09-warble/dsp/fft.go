// Package dsp holds the signal-processing primitives Warble is built on:
// a radix-2 FFT, a PCM WAV reader/writer and a windowed-sinc resampler.
package dsp

import (
	"math"
	"math/bits"
	"sync"
)

// FFT computes the in-place forward DFT of x (len must be a power of two):
// X[k] = sum_n x[n] e^{-2πi kn/N}.
func FFT(x []complex128) { fft(x, false) }

// IFFT computes the in-place inverse DFT including the 1/N scale.
func IFFT(x []complex128) {
	fft(x, true)
	s := complex(1/float64(len(x)), 0)
	for i := range x {
		x[i] *= s
	}
}

// IsPow2 reports whether n is a positive power of two.
func IsPow2(n int) bool { return n > 0 && n&(n-1) == 0 }

var (
	twMu         sync.Mutex
	twiddleCache = map[int][]complex128{}
)

func twiddles(n int) []complex128 {
	twMu.Lock()
	defer twMu.Unlock()
	if t, ok := twiddleCache[n]; ok {
		return t
	}
	t := make([]complex128, n/2)
	for k := range t {
		a := -2 * math.Pi * float64(k) / float64(n)
		t[k] = complex(math.Cos(a), math.Sin(a))
	}
	twiddleCache[n] = t
	return t
}

func fft(x []complex128, inverse bool) {
	n := len(x)
	if !IsPow2(n) {
		panic("dsp: FFT length must be a power of two")
	}
	if n == 1 {
		return
	}
	shift := 64 - uint(bits.TrailingZeros(uint(n)))
	for i := 0; i < n; i++ {
		j := int(bits.Reverse64(uint64(i)) >> shift)
		if j > i {
			x[i], x[j] = x[j], x[i]
		}
	}
	tw := twiddles(n)
	for size := 2; size <= n; size <<= 1 {
		half := size / 2
		step := n / size
		for start := 0; start < n; start += size {
			for k := 0; k < half; k++ {
				w := tw[k*step]
				if inverse {
					w = complex(real(w), -imag(w))
				}
				a := x[start+k]
				b := x[start+k+half] * w
				x[start+k] = a + b
				x[start+k+half] = a - b
			}
		}
	}
}
