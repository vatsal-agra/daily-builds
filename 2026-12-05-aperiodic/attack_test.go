package main

import (
	"math"
	"testing"
	"time"
)

func TestAttack(t *testing.T) {
	// 1 huge offsets
	g := DefaultGamma(5, 3)
	for i := range g {
		g[i] += 1e6
	}
	d, err := Dual(5, g, 8)
	t.Log("huge gamma:", err)
	if err == nil {
		t.Log(Validate(d, 1).Problems)
	}
	// 2 zero gamma
	_, err = Dual(5, make([]float64, 5), 8)
	t.Log("zero gamma:", err)
	// 3 non-integer sum
	g = []float64{0.1, 0.2, 0.31, 0.17, 0.05}
	d, err = Dual(5, g, 10)
	t.Log("sum!=0:", err)
	if err == nil {
		t.Log(Validate(d, 1).Problems, len(Census(d)))
	}
	// 4 timing
	st := time.Now()
	d, err = Dual(5, DefaultGamma(5, 1), 150)
	t.Log("R=150", err, len(d.Tiles), time.Since(st))
	st = time.Now()
	r := Validate(d, 1)
	t.Log("validate", r.OK(), time.Since(st))
	st = time.Now()
	s, _, err := Substitution(10)
	t.Log("L10", err, len(s.Tiles), time.Since(st))
	st = time.Now()
	Validate(s, 1)
	Ribbons(s)
	t.Log("L10 validate+ribbons", time.Since(st))
	// 5 mutations
	s, _, _ = Substitution(4)
	m := *s
	m.Tiles = append([]Tile(nil), s.Tiles...)
	m.Tiles = append(m.Tiles[:40], m.Tiles[41:]...)
	t.Log("deleted tile detected:", !Validate(&m, 1).OK())
	m.Tiles = append([]Tile(nil), s.Tiles...)
	m.Tiles = append(m.Tiles, m.Tiles[7])
	t.Log("duplicate detected:", !Validate(&m, 1).OK())
	m.Verts = append([]Vertex(nil), s.Verts...)
	m.Tiles = s.Tiles
	m.Verts[m.Tiles[10].V[2]].X += 0.01
	t.Log("moved vertex detected:", !Validate(&m, 1).OK())
	// 6 all n
	for n := 3; n <= 12; n++ {
		d, err := Dual(n, DefaultGamma(n, 2), 12)
		if err != nil {
			t.Log(n, err)
			continue
		}
		r := Validate(d, 1)
		t.Log(n, len(d.Tiles), r.OK(), r.Problems, len(Census(d)), math.Round(1))
	}
}
