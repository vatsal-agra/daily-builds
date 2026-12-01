// Package gf implements arithmetic in GF(2^8) with the primitive polynomial
// x^8+x^4+x^3+x^2+1 (0x11d), the field used by QR codes, RAID-6 and most RS codecs.
package gf

const Poly = 0x11d

var (
	exp [512]byte
	log [256]int
)

func init() {
	x := 1
	for i := 0; i < 255; i++ {
		exp[i] = byte(x)
		log[x] = i
		x <<= 1
		if x&0x100 != 0 {
			x ^= Poly
		}
	}
	for i := 255; i < 512; i++ {
		exp[i] = exp[i-255]
	}
}

// Add is field addition (and subtraction): XOR.
func Add(a, b byte) byte { return a ^ b }

// Mul multiplies two field elements.
func Mul(a, b byte) byte {
	if a == 0 || b == 0 {
		return 0
	}
	return exp[log[a]+log[b]]
}

// Div divides a by b. It panics if b is zero.
func Div(a, b byte) byte {
	if b == 0 {
		panic("gf: division by zero")
	}
	if a == 0 {
		return 0
	}
	return exp[log[a]+255-log[b]]
}

// Inv returns the multiplicative inverse of a. It panics if a is zero.
func Inv(a byte) byte {
	if a == 0 {
		panic("gf: inverse of zero")
	}
	return exp[255-log[a]]
}

// Exp returns alpha^e for any integer e (alpha = 2 is the generator).
func Exp(e int) byte {
	e %= 255
	if e < 0 {
		e += 255
	}
	return exp[e]
}

// Log returns the discrete log base alpha of a (a != 0).
func Log(a byte) int {
	if a == 0 {
		panic("gf: log of zero")
	}
	return log[a]
}

// Pow returns a^n for n >= 0.
func Pow(a byte, n int) byte {
	if n == 0 {
		return 1
	}
	if a == 0 {
		return 0
	}
	return exp[(log[a]*n)%255]
}

// MulSlice computes dst[i] ^= c * src[i] (the hot loop of erasure coding).
func MulAddSlice(c byte, src, dst []byte) {
	if c == 0 {
		return
	}
	if c == 1 {
		for i, s := range src {
			dst[i] ^= s
		}
		return
	}
	lc := log[c]
	for i, s := range src {
		if s != 0 {
			dst[i] ^= exp[log[s]+lc]
		}
	}
}

// Poly helpers. Polynomials are slices of coefficients, LOWEST degree first.

// PolyTrim removes high-order zero coefficients (keeps at least one term).
func PolyTrim(p []byte) []byte {
	n := len(p)
	for n > 1 && p[n-1] == 0 {
		n--
	}
	return p[:n]
}

// PolyAdd returns a+b.
func PolyAdd(a, b []byte) []byte {
	if len(a) < len(b) {
		a, b = b, a
	}
	r := make([]byte, len(a))
	copy(r, a)
	for i, v := range b {
		r[i] ^= v
	}
	return r
}

// PolyMul returns a*b.
func PolyMul(a, b []byte) []byte {
	r := make([]byte, len(a)+len(b)-1)
	for i, x := range a {
		if x == 0 {
			continue
		}
		for j, y := range b {
			r[i+j] ^= Mul(x, y)
		}
	}
	return r
}

// PolyScale returns c*p.
func PolyScale(p []byte, c byte) []byte {
	r := make([]byte, len(p))
	for i, v := range p {
		r[i] = Mul(v, c)
	}
	return r
}

// PolyEval evaluates p at x (Horner).
func PolyEval(p []byte, x byte) byte {
	var y byte
	for i := len(p) - 1; i >= 0; i-- {
		y = Mul(y, x) ^ p[i]
	}
	return y
}

// PolyDeriv is the formal derivative; in characteristic 2 only odd terms survive.
func PolyDeriv(p []byte) []byte {
	if len(p) <= 1 {
		return []byte{0}
	}
	r := make([]byte, len(p)-1)
	for i := 1; i < len(p); i += 2 {
		r[i-1] = p[i]
	}
	return r
}
