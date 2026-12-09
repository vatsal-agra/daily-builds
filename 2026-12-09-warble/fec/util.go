package fec

// BytesToBits expands bytes MSB-first into 0/1 values.
func BytesToBits(b []byte) []byte {
	out := make([]byte, 8*len(b))
	for i, v := range b {
		for j := 0; j < 8; j++ {
			out[8*i+j] = (v >> uint(7-j)) & 1
		}
	}
	return out
}

// BitsToBytes packs 0/1 values MSB-first; trailing partial bytes are dropped.
func BitsToBytes(bits []byte) []byte {
	out := make([]byte, len(bits)/8)
	for i := range out {
		var v byte
		for j := 0; j < 8; j++ {
			v = v<<1 | bits[8*i+j]&1
		}
		out[i] = v
	}
	return out
}

// Scramble XORs bits with the 802.11 x^7+x^4+1 LFSR sequence (self-inverse).
// Whitening keeps long runs of identical bytes (zero-filled files) from
// producing repeated OFDM symbols with huge peak-to-average power.
func Scramble(bits []byte, seed byte) []byte {
	s := seed & 0x7F
	if s == 0 {
		s = 0x5D
	}
	out := make([]byte, len(bits))
	for i, b := range bits {
		fb := ((s >> 6) ^ (s >> 3)) & 1
		s = ((s << 1) | fb) & 0x7F
		out[i] = b ^ fb
	}
	return out
}

// permutation returns a deterministic pseudo-random permutation of [0,n)
// (Fisher–Yates driven by xorshift64*, seeded from n and salt).
func permutation(n int, salt uint64) []int {
	p := make([]int, n)
	for i := range p {
		p[i] = i
	}
	x := uint64(n)*0x9E3779B97F4A7C15 ^ salt ^ 0xD1B54A32D192ED03
	if x == 0 {
		x = 1
	}
	for i := n - 1; i > 0; i-- {
		x ^= x >> 12
		x ^= x << 25
		x ^= x >> 27
		r := x * 0x2545F4914F6CDD1D
		j := int(r % uint64(i+1))
		p[i], p[j] = p[j], p[i]
	}
	return p
}

// Interleave spreads coded bits over the whole codeword so that a faded
// carrier or a burst of noise becomes scattered, Viterbi-correctable errors.
func Interleave(bits []byte, salt uint64) []byte {
	p := permutation(len(bits), salt)
	out := make([]byte, len(bits))
	for i, j := range p {
		out[j] = bits[i]
	}
	return out
}

// Deinterleave inverts Interleave on soft values.
func Deinterleave(llr []float64, salt uint64) []float64 {
	p := permutation(len(llr), salt)
	out := make([]float64, len(llr))
	for i, j := range p {
		out[i] = llr[j]
	}
	return out
}
