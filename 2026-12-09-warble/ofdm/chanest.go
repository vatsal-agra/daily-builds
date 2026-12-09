package ofdm

import (
	"math"
	"math/cmplx"
)

// LMMSE channel estimation.
//
// The raw least-squares estimate H_ls[k] = Y[k]/X[k] carries the full noise
// of each carrier. But a physical channel whose impulse response fits inside
// the cyclic prefix is strongly correlated across frequency, so the classic
// linear-MMSE smoother (van de Beek et al., 1995)
//
//	Ĥ = R (R + γI)⁻¹ H_ls,   R[k,l] = (1/D) Σ_{d=d0..d1} e^{-2πi(k-l)d/N}
//
// with a uniform power-delay-profile prior over the delay window [d0,d1]
// removes most of that noise while handling band edges correctly (unlike a
// truncated-DFT estimator). γ is the inverse SNR of H_ls.

func (m *Modem) corrMatrix() [][]complex128 {
	if m.rcorr != nil {
		return m.rcorr
	}
	k := m.Carriers
	n := len(k)
	d0, d1 := -16, m.P.CP+16
	D := float64(d1 - d0 + 1)
	// R depends only on k-l: precompute per difference
	diff := make([]complex128, 2*n)
	for dk := -(n - 1); dk <= n-1; dk++ {
		var s complex128
		for d := d0; d <= d1; d++ {
			s += cmplx.Exp(complex(0, -2*math.Pi*float64(dk*d)/float64(m.P.N)))
		}
		diff[dk+n] = s / complex(D, 0)
	}
	r := make([][]complex128, n)
	for i := range r {
		r[i] = make([]complex128, n)
		for j := range r[i] {
			r[i][j] = diff[(k[i]-k[j])+n]
		}
	}
	m.rcorr = r
	return r
}

// lmmse smooths raw estimates (one per active carrier) with per-carrier
// noise: γ_k = var(H_ls,k)/P_H. Jammed carriers get an enormous γ, which
// removes them from the fit and interpolates them from their neighbours.
func (m *Modem) lmmse(hls []complex128, noise []float64, jam []bool, cvar []float64) []complex128 {
	n := len(hls)
	pw, nv, cnt := 0.0, 0.0, 0.0
	for i, k := range m.Carriers {
		if jam[k] {
			continue
		}
		pw += real(hls[i])*real(hls[i]) + imag(hls[i])*imag(hls[i])
		nv += cvar[i] * noise[k] / (m.scale * m.scale)
		cnt++
	}
	if cnt == 0 {
		return append([]complex128(nil), hls...)
	}
	ph := (pw - nv) / cnt
	if ph <= 0 {
		ph = pw / cnt
	}
	if ph <= 0 {
		return append([]complex128(nil), hls...)
	}
	gam := make([]float64, n)
	for i, k := range m.Carriers {
		if jam[k] {
			gam[i] = 1e6
		} else {
			gam[i] = math.Max(cvar[i]*noise[k]/(m.scale*m.scale)/ph, 1e-6)
		}
	}
	return m.SmoothChannel(hls, gam)
}

// SmoothChannel applies Ĥ = R (R + diag(γ))⁻¹ H_ls.
func (m *Modem) SmoothChannel(hls []complex128, gamma []float64) []complex128 {
	r := m.corrMatrix()
	n := len(hls)
	a := make([][]complex128, n)
	for i := range a {
		a[i] = make([]complex128, n+1)
		copy(a[i], r[i])
		a[i][i] += complex(gamma[i], 0)
		a[i][n] = hls[i]
	}
	u, ok := solve(a)
	if !ok {
		return append([]complex128(nil), hls...)
	}
	out := make([]complex128, n)
	for i := 0; i < n; i++ {
		var s complex128
		for j := 0; j < n; j++ {
			s += r[i][j] * u[j]
		}
		out[i] = s
	}
	return out
}

// solve performs Gaussian elimination with partial pivoting on an n×(n+1)
// augmented complex matrix.
func solve(a [][]complex128) ([]complex128, bool) {
	n := len(a)
	for c := 0; c < n; c++ {
		p := c
		for r := c + 1; r < n; r++ {
			if cmplx.Abs(a[r][c]) > cmplx.Abs(a[p][c]) {
				p = r
			}
		}
		if cmplx.Abs(a[p][c]) < 1e-14 {
			return nil, false
		}
		a[c], a[p] = a[p], a[c]
		for r := c + 1; r < n; r++ {
			f := a[r][c] / a[c][c]
			if f == 0 {
				continue
			}
			for j := c; j <= n; j++ {
				a[r][j] -= f * a[c][j]
			}
		}
	}
	x := make([]complex128, n)
	for r := n - 1; r >= 0; r-- {
		s := a[r][n]
		for j := r + 1; j < n; j++ {
			s -= a[r][j] * x[j]
		}
		x[r] = s / a[r][r]
	}
	return x, true
}
