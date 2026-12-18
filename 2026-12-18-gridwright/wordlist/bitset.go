package wordlist

import "math/bits"

// Bitset is a fixed-size set of word indices within one length bucket.
type Bitset []uint64

// NewBitset returns an empty bitset that can hold n bits.
func NewBitset(n int) Bitset { return make(Bitset, (n+63)/64) }

// FullBitset returns a bitset with bits [0,n) set.
func FullBitset(n int) Bitset {
	b := NewBitset(n)
	for i := 0; i < n/64; i++ {
		b[i] = ^uint64(0)
	}
	if r := n % 64; r != 0 {
		b[n/64] = (uint64(1) << uint(r)) - 1
	}
	return b
}

func (b Bitset) Set(i int)         { b[i>>6] |= 1 << uint(i&63) }
func (b Bitset) Clear(i int)       { b[i>>6] &^= 1 << uint(i&63) }
func (b Bitset) Has(i int) bool    { return b[i>>6]&(1<<uint(i&63)) != 0 }
func (b Bitset) Clone() Bitset     { c := make(Bitset, len(b)); copy(c, b); return c }
func (b Bitset) CopyFrom(o Bitset) { copy(b, o) }

// Count returns the number of set bits.
func (b Bitset) Count() int {
	n := 0
	for _, w := range b {
		n += bits.OnesCount64(w)
	}
	return n
}

// Any reports whether any bit is set.
func (b Bitset) Any() bool {
	for _, w := range b {
		if w != 0 {
			return true
		}
	}
	return false
}

// And sets b = b & o and reports whether b changed.
func (b Bitset) And(o Bitset) bool {
	changed := false
	for i := range b {
		n := b[i] & o[i]
		if n != b[i] {
			b[i] = n
			changed = true
		}
	}
	return changed
}

// Or sets b = b | o.
func (b Bitset) Or(o Bitset) {
	for i := range b {
		b[i] |= o[i]
	}
}

// Intersects reports whether b & o is non-empty.
func (b Bitset) Intersects(o Bitset) bool {
	for i := range b {
		if b[i]&o[i] != 0 {
			return true
		}
	}
	return false
}

// AndCount returns |b & o| without allocating.
func (b Bitset) AndCount(o Bitset) int {
	n := 0
	for i := range b {
		n += bits.OnesCount64(b[i] & o[i])
	}
	return n
}

// First returns the lowest set bit, or -1.
func (b Bitset) First() int { return b.NextFrom(0) }

// NextFrom returns the lowest set bit >= i, or -1.
func (b Bitset) NextFrom(i int) int {
	if i < 0 {
		i = 0
	}
	wi := i >> 6
	if wi >= len(b) {
		return -1
	}
	w := b[wi] & (^uint64(0) << uint(i&63))
	for {
		if w != 0 {
			return wi<<6 + bits.TrailingZeros64(w)
		}
		wi++
		if wi >= len(b) {
			return -1
		}
		w = b[wi]
	}
}

// ForEach calls f for every set bit in ascending order; stops if f returns false.
func (b Bitset) ForEach(f func(int) bool) {
	for wi, w := range b {
		for w != 0 {
			t := bits.TrailingZeros64(w)
			if !f(wi<<6 + t) {
				return
			}
			w &= w - 1
		}
	}
}

// PrefixBitset returns a bitset sized for n bits with bits [0,k) set.
func PrefixBitset(n, k int) Bitset {
	b := NewBitset(n)
	copy(b, FullBitset(k))
	return b
}

// CountUpTo counts set bits but stops early once the count reaches limit.
func (b Bitset) CountUpTo(limit int) int {
	n := 0
	for _, w := range b {
		n += bits.OnesCount64(w)
		if n >= limit {
			return n
		}
	}
	return n
}
