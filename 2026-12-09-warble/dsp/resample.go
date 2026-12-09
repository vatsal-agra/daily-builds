package dsp

import "math"

// Resample returns x evaluated at positions i*step (step = inRate/outRate)
// using a Blackman-windowed sinc kernel with the given half-width (taps on
// each side). When step > 1 the kernel cutoff is lowered to avoid aliasing.
func Resample(x []float64, step float64, halfWidth int) []float64 {
	if step <= 0 || len(x) == 0 {
		return nil
	}
	n := int(float64(len(x)-1)/step) + 1
	out := make([]float64, n)
	cut := 1.0
	if step > 1 {
		cut = 1 / step
	}
	for i := 0; i < n; i++ {
		t := float64(i) * step
		c := int(math.Floor(t))
		s := 0.0
		for j := c - halfWidth + 1; j <= c+halfWidth; j++ {
			if j < 0 || j >= len(x) {
				continue
			}
			d := t - float64(j)
			s += x[j] * kernel(d, cut, halfWidth)
		}
		out[i] = s
	}
	return out
}

func kernel(d, cut float64, hw int) float64 {
	ad := math.Abs(d)
	if ad >= float64(hw) {
		return 0
	}
	var sinc float64
	if ad < 1e-12 {
		sinc = cut
	} else {
		sinc = math.Sin(math.Pi*cut*d) / (math.Pi * d)
	}
	// Blackman window over [-hw, hw]
	u := (d + float64(hw)) / (2 * float64(hw))
	w := 0.42 - 0.5*math.Cos(2*math.Pi*u) + 0.08*math.Cos(4*math.Pi*u)
	return sinc * w
}
