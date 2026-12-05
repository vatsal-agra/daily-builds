package main

import (
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"runtime"
	"sync"
)

// Kinematic diffraction of the vertex set: I(k) = |Σ w_j e^{i k·r_j}|² / (Σ w_j)², with a Gaussian
// window w = exp(−r²/2σ²) (σ = R/2.5) that suppresses the ripples of a hard-edged patch.

type pointSet struct {
	x, y, w []float64
	sw      float64
}

func newPointSet(t *Tiling) (*pointSet, error) {
	used := make([]bool, len(t.Verts))
	for _, tl := range t.Tiles {
		for _, v := range tl.V {
			used[v] = true
		}
	}
	ps := &pointSet{}
	var rmax float64
	for i, v := range t.Verts {
		if used[i] {
			rmax = math.Max(rmax, math.Hypot(v.X, v.Y))
		}
	}
	if rmax == 0 {
		return nil, fmt.Errorf("empty tiling")
	}
	sigma := rmax / 2.5
	for i, v := range t.Verts {
		if !used[i] {
			continue
		}
		w := math.Exp(-(v.X*v.X + v.Y*v.Y) / (2 * sigma * sigma))
		ps.x, ps.y, ps.w = append(ps.x, v.X), append(ps.y, v.Y), append(ps.w, w)
		ps.sw += w
	}
	if len(ps.x) < 20 {
		return nil, fmt.Errorf("only %d vertices: too few for a diffraction pattern", len(ps.x))
	}
	return ps, nil
}

func (p *pointSet) intensity(kx, ky float64) float64 {
	var re, im float64
	for i := range p.x {
		s, c := math.Sincos(kx*p.x[i] + ky*p.y[i])
		re += p.w[i] * c
		im += p.w[i] * s
	}
	return (re*re + im*im) / (p.sw * p.sw)
}

// refine hill-climbs the local maximum of I near (kx,ky).
func (p *pointSet) refine(kx, ky float64) (float64, float64, float64) {
	best := p.intensity(kx, ky)
	for step := 0.08; step > 1e-4; step /= 2 {
		for improved := true; improved; {
			improved = false
			for _, d := range [8][2]float64{{1, 0}, {-1, 0}, {0, 1}, {0, -1}, {1, 1}, {1, -1}, {-1, 1}, {-1, -1}} {
				nx, ny := kx+d[0]*step, ky+d[1]*step
				if v := p.intensity(nx, ny); v > best {
					best, kx, ky, improved = v, nx, ny, true
				}
			}
		}
	}
	return kx, ky, best
}

// DiffractionImage renders I(k) on [−kmax,kmax]² as an inferno-like heat map.
func DiffractionImage(t *Tiling, kmax float64, size int) (*image.RGBA, error) {
	if !(kmax > 0) || size < 16 || size > 4000 {
		return nil, fmt.Errorf("need kmax > 0 and 16 ≤ size ≤ 4000")
	}
	ps, err := newPointSet(t)
	if err != nil {
		return nil, err
	}
	vals := make([]float64, size*size)
	var wg sync.WaitGroup
	rows := make(chan int, size)
	for i := 0; i < size; i++ {
		rows <- i
	}
	close(rows)
	for w := 0; w < runtime.NumCPU(); w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for row := range rows {
				ky := kmax * (1 - 2*(float64(row)+0.5)/float64(size))
				for col := 0; col < size; col++ {
					kx := kmax * (2*(float64(col)+0.5)/float64(size) - 1)
					vals[row*size+col] = ps.intensity(kx, ky)
				}
			}
		}()
	}
	wg.Wait()
	img := image.NewRGBA(image.Rect(0, 0, size, size))
	for i, v := range vals {
		img.Set(i%size, i/size, heat(math.Pow(v, 0.28)))
	}
	return img, nil
}

func heat(x float64) color.RGBA {
	x = math.Max(0, math.Min(1, x))
	stops := [][3]float64{{0, 0, 4}, {40, 11, 84}, {101, 21, 110}, {159, 42, 99}, {212, 72, 66}, {245, 125, 21}, {250, 193, 39}, {252, 255, 164}}
	f := x * float64(len(stops)-1)
	i := int(f)
	if i >= len(stops)-1 {
		i = len(stops) - 2
	}
	u := f - float64(i)
	c := func(k int) uint8 { return uint8(stops[i][k] + u*(stops[i+1][k]-stops[i][k])) }
	return color.RGBA{c(0), c(1), c(2), 255}
}

// SymmetryReport is the measured rotational symmetry of the strongest Bragg peak.
type SymmetryReport struct {
	Peak      [2]float64 // location of the strongest peak (excluding the origin)
	Intensity float64
	Order     int       // 2n rotations of angle π/n are tested
	Ratios    []float64 // I(rotated peak)/I(peak) for m = 1..Order-1
	Min       float64
}

// BraggSymmetry finds the strongest peak with 1 ≤ |k| ≤ kmax and measures the intensity of its
// images under rotation by multiples of π/n (the symmetry of the diffraction of an n-grid tiling).
func BraggSymmetry(t *Tiling, kmax float64) (*SymmetryReport, error) {
	ps, err := newPointSet(t)
	if err != nil {
		return nil, err
	}
	n := t.N
	if n < 3 {
		return nil, fmt.Errorf("tiling has no grid symmetry n")
	}
	// coarse scan in polar form over one fundamental sector is not needed: scan the full disk
	bestI, bx, by := 0.0, 0.0, 0.0
	step := 0.06
	for ky := -kmax; ky <= kmax; ky += step {
		for kx := -kmax; kx <= kmax; kx += step {
			if r := math.Hypot(kx, ky); r < 1 || r > kmax {
				continue
			}
			if v := ps.intensity(kx, ky); v > bestI {
				bestI, bx, by = v, kx, ky
			}
		}
	}
	bx, by, bestI = ps.refine(bx, by)
	rep := &SymmetryReport{Peak: [2]float64{bx, by}, Intensity: bestI, Order: 2 * n, Min: math.Inf(1)}
	for m := 1; m < 2*n; m++ {
		th := math.Pi * float64(m) / float64(n)
		c, s := math.Cos(th), math.Sin(th)
		_, _, v := ps.refine(bx*c-by*s, bx*s+by*c)
		rep.Ratios = append(rep.Ratios, v/bestI)
		rep.Min = math.Min(rep.Min, v/bestI)
	}
	return rep, nil
}

func cmdDiffract(args []string) error {
	fs := flag.NewFlagSet("diffract", flag.ContinueOnError)
	var c common
	addCommon(fs, &c)
	out := fs.String("o", "", "output PNG path (required for the image)")
	kmax := fs.Float64("kmax", 7, "half-width of the k-space window")
	size := fs.Int("size", 420, "image size in pixels")
	if err := fs.Parse(args); err != nil {
		return err
	}
	t, err := c.build()
	if err != nil {
		return err
	}
	rep, err := BraggSymmetry(t, *kmax)
	if err != nil {
		return err
	}
	fmt.Printf("%s: strongest Bragg peak at k=(%.3f, %.3f), I=%.4f\n", t.Name, rep.Peak[0], rep.Peak[1], rep.Intensity)
	fmt.Printf("  intensity of its %d rotations by π/%d relative to the peak: min %.3f\n", rep.Order-1, t.N, rep.Min)
	if *out != "" {
		img, err := DiffractionImage(t, *kmax, *size)
		if err != nil {
			return err
		}
		f, err := os.Create(*out)
		if err != nil {
			return err
		}
		defer f.Close()
		if err := png.Encode(f, img); err != nil {
			return err
		}
		fmt.Printf("  wrote %s (%dx%d)\n", *out, *size, *size)
	}
	return nil
}
