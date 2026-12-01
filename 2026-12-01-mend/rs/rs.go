// Package rs implements a systematic Reed-Solomon RS(n,k) code over GF(256) with a full
// errata decoder: it corrects t unknown errors plus e known erasures whenever 2t+e <= n-k.
package rs

import (
	"errors"
	"fmt"

	"mend/gf"
)

// ErrTooManyErrors is returned when the received word is beyond the code's correction power.
var ErrTooManyErrors = errors.New("rs: too many errors to correct")

// Codec is an RS(N,K) code; it adds N-K parity symbols and N <= 255.
type Codec struct {
	N, K int
	gen  []byte // generator polynomial, lowest degree first
}

// New builds an RS(n,k) codec.
func New(n, k int) (*Codec, error) {
	if k < 1 || n <= k || n > 255 {
		return nil, fmt.Errorf("rs: invalid parameters n=%d k=%d (need 1<=k<n<=255)", n, k)
	}
	g := []byte{1}
	for i := 0; i < n-k; i++ {
		g = gf.PolyMul(g, []byte{gf.Exp(i), 1}) // (x + alpha^i)
	}
	return &Codec{N: n, K: k, gen: g}, nil
}

// Parity returns N-K, the number of parity symbols.
func (c *Codec) Parity() int { return c.N - c.K }

// Encode returns the codeword msg||parity (length N). len(msg) must equal K.
func (c *Codec) Encode(msg []byte) ([]byte, error) {
	if len(msg) != c.K {
		return nil, fmt.Errorf("rs: message length %d, want %d", len(msg), c.K)
	}
	np := c.N - c.K
	// Polynomial long division of msg(x)*x^np by gen(x); the codeword has msg as the
	// high-degree coefficients (index 0 = highest degree).
	rem := make([]byte, np) // rem[j] is coefficient of x^(np-1-j)
	for _, m := range msg {
		f := m ^ rem[0]
		copy(rem, rem[1:])
		rem[np-1] = 0
		if f != 0 {
			for j := 0; j < np; j++ {
				// gen coefficient of x^(np-1-j)
				rem[j] ^= gf.Mul(f, c.gen[np-1-j])
			}
		}
	}
	cw := make([]byte, c.N)
	copy(cw, msg)
	copy(cw[c.K:], rem)
	return cw, nil
}

// Syndromes returns S_j = cw(alpha^j) for j in [0, N-K). All zero iff cw is a codeword.
func (c *Codec) Syndromes(cw []byte) []byte {
	np := c.N - c.K
	s := make([]byte, np)
	for j := 0; j < np; j++ {
		var y byte
		x := gf.Exp(j)
		for _, v := range cw { // Horner, index 0 = highest degree
			y = gf.Mul(y, x) ^ v
		}
		s[j] = y
	}
	return s
}

func allZero(b []byte) bool {
	for _, v := range b {
		if v != 0 {
			return false
		}
	}
	return true
}

// Result describes a decode.
type Result struct {
	Data      []byte // the K message symbols
	Codeword  []byte // the full corrected codeword
	Positions []int  // codeword positions that were changed/repaired (erasures included if they differed)
	Errors    int    // unknown errors located
	Erasures  int    // erasures supplied
}

// Decode corrects cw (length N) given optional known-bad positions (erasures).
// It never modifies cw. It returns ErrTooManyErrors if the word cannot be decoded.
func (c *Codec) Decode(cw []byte, erasures []int) (*Result, error) {
	if len(cw) != c.N {
		return nil, fmt.Errorf("rs: codeword length %d, want %d", len(cw), c.N)
	}
	np := c.N - c.K
	seen := map[int]bool{}
	var er []int
	for _, p := range erasures {
		if p < 0 || p >= c.N {
			return nil, fmt.Errorf("rs: erasure position %d out of range", p)
		}
		if !seen[p] {
			seen[p] = true
			er = append(er, p)
		}
	}
	if len(er) > np {
		return nil, ErrTooManyErrors
	}
	work := append([]byte(nil), cw...)
	for _, p := range er {
		work[p] = 0
	}
	syn := c.Syndromes(work)
	res := &Result{Erasures: len(er)}
	if allZero(syn) {
		res.Codeword = work
		res.Data = work[:c.K:c.K]
		res.Positions = diff(cw, work)
		return res, nil
	}

	// Erasure locator Gamma(x) = prod (1 + X_k x), X_k = alpha^(N-1-pos).
	lam := []byte{1}
	for _, p := range er {
		lam = gf.PolyMul(lam, []byte{1, gf.Exp(c.N - 1 - p)})
	}
	// Errata Berlekamp-Massey seeded with the erasure locator.
	e := len(er)
	L := e
	B := append([]byte(nil), lam...)
	var b byte = 1
	m := 1
	for r := e; r < np; r++ {
		var d byte
		for i := 0; i < len(lam) && i <= r; i++ {
			d ^= gf.Mul(lam[i], syn[r-i])
		}
		if d == 0 {
			m++
			continue
		}
		shifted := append(make([]byte, m), gf.PolyScale(B, gf.Div(d, b))...)
		next := gf.PolyAdd(lam, shifted)
		if 2*L <= r+e {
			B = lam
			b = d
			L = r + 1 - L + e
			m = 1
		} else {
			m++
		}
		lam = next
	}
	lam = gf.PolyTrim(lam)
	deg := len(lam) - 1
	if deg != L || 2*(deg-e)+e > np {
		return nil, ErrTooManyErrors
	}
	// Chien search: position i is an errata location iff Lambda(alpha^-(N-1-i)) == 0.
	var locs []int
	for i := 0; i < c.N; i++ {
		if gf.PolyEval(lam, gf.Exp(-(c.N-1-i))) == 0 {
			locs = append(locs, i)
		}
	}
	if len(locs) != deg {
		return nil, ErrTooManyErrors
	}
	// Forney: Y = X * Omega(X^-1) / Lambda'(X^-1), Omega = S*Lambda mod x^np.
	omega := gf.PolyMul(syn, lam)
	if len(omega) > np {
		omega = omega[:np]
	}
	dl := gf.PolyDeriv(lam)
	for _, p := range locs {
		X := gf.Exp(c.N - 1 - p)
		xi := gf.Inv(X)
		den := gf.PolyEval(dl, xi)
		if den == 0 {
			return nil, ErrTooManyErrors
		}
		work[p] ^= gf.Div(gf.Mul(X, gf.PolyEval(omega, xi)), den)
	}
	if !allZero(c.Syndromes(work)) {
		return nil, ErrTooManyErrors
	}
	res.Errors = deg - e
	res.Codeword = work
	res.Data = work[:c.K:c.K]
	res.Positions = diff(cw, work)
	return res, nil
}

func diff(a, b []byte) []int {
	var r []int
	for i := range a {
		if a[i] != b[i] {
			r = append(r, i)
		}
	}
	return r
}
