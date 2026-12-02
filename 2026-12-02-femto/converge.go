package main

import (
	"flag"
	"fmt"
	"math"
	"strconv"
	"strings"
)

// ConvRow is one refinement level of a convergence study.
type ConvRow struct {
	H     float64
	Nodes int
	Value float64
	Order float64 // observed order from the last three levels (NaN if unavailable)
}

// probeValue evaluates the scene quantity at p: temperature for thermal scenes, displacement magnitude for elastic.
func probeValue(sol *Solution, p Pt) (float64, error) {
	m := sol.Mesh
	switch {
	case sol.Elastic != nil:
		ux := make([]float64, len(m.Nodes))
		uy := make([]float64, len(m.Nodes))
		for i := range ux {
			ux[i], uy[i] = sol.Elastic.U[2*i], sol.Elastic.U[2*i+1]
		}
		a, ok1 := m.EvalNodal(ux, p)
		b, ok2 := m.EvalNodal(uy, p)
		if !ok1 || !ok2 {
			return 0, fmt.Errorf("probe point (%g, %g) is outside the domain", p.X, p.Y)
		}
		return math.Hypot(a, b), nil
	case sol.Heat != nil:
		v, ok := m.EvalNodal(sol.Heat.T, p)
		if !ok {
			return 0, fmt.Errorf("probe point (%g, %g) is outside the domain", p.X, p.Y)
		}
		return v, nil
	}
	return 0, fmt.Errorf("nothing to probe")
}

// Converge re-solves the scene (without adaptivity) at each h and reports the probe value and observed order.
func Converge(s *Scene, p Pt, hs []float64) ([]ConvRow, error) {
	if len(hs) < 2 {
		return nil, fmt.Errorf("need at least two element sizes")
	}
	var rows []ConvRow
	for _, h := range hs {
		c := *s
		c.H = h
		c.Adapt = nil
		if c.Physics == "transient" {
			return nil, fmt.Errorf("convergence study supports steady heat and elastic scenes")
		}
		sol, err := RunScene(&c)
		if err != nil {
			return nil, fmt.Errorf("h=%g: %w", h, err)
		}
		v, err := probeValue(sol, p)
		if err != nil {
			return nil, err
		}
		rows = append(rows, ConvRow{H: h, Nodes: len(sol.Mesh.Nodes), Value: v, Order: math.NaN()})
	}
	for i := 2; i < len(rows); i++ {
		d1 := rows[i-1].Value - rows[i-2].Value
		d2 := rows[i].Value - rows[i-1].Value
		r := rows[i-2].H / rows[i-1].H
		r2 := rows[i-1].H / rows[i].H
		if d1 != 0 && d2 != 0 && d1*d2 > 0 && math.Abs(r-r2) < 1e-9*r && r > 1 {
			rows[i].Order = math.Log(d1/d2) / math.Log(r)
		}
	}
	return rows, nil
}

func parseFloats(s string) ([]float64, error) {
	var out []float64
	for _, f := range strings.Split(s, ",") {
		v, err := strconv.ParseFloat(strings.TrimSpace(f), 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
			return nil, fmt.Errorf("bad number %q", f)
		}
		out = append(out, v)
	}
	return out, nil
}

func cmdConverge(args []string) error {
	var probe, hs string
	_, path, err := parseFlags("converge", args, func(fs *flag.FlagSet) {
		fs.StringVar(&probe, "probe", "", "x,y probe point (required)")
		fs.StringVar(&hs, "h", "0.4,0.2,0.1,0.05", "comma-separated element sizes, each half the previous for order estimates")
	})
	if err != nil {
		return err
	}
	if probe == "" {
		return fmt.Errorf("converge: -probe x,y is required")
	}
	pv, err := parseFloats(probe)
	if err != nil || len(pv) != 2 {
		return fmt.Errorf("converge: -probe must be two numbers x,y")
	}
	hv, err := parseFloats(hs)
	if err != nil {
		return err
	}
	for _, h := range hv {
		if !(h > 0) {
			return fmt.Errorf("converge: element sizes must be positive")
		}
	}
	s, err := LoadScene(path)
	if err != nil {
		return err
	}
	rows, err := Converge(s, Pt{pv[0], pv[1]}, hv)
	if err != nil {
		return err
	}
	fmt.Printf("%-10s %-8s %-16s %s\n", "h", "nodes", "value", "observed order")
	for _, r := range rows {
		o := "-"
		if !math.IsNaN(r.Order) {
			o = fmt.Sprintf("%.2f", r.Order)
		}
		fmt.Printf("%-10.4g %-8d %-16.8g %s\n", r.H, r.Nodes, r.Value, o)
	}
	n := len(rows)
	if n >= 3 && !math.IsNaN(rows[n-1].Order) && rows[n-1].Order > 0 {
		p := rows[n-1].Order
		ratio := rows[n-2].H / rows[n-1].H
		ext := rows[n-1].Value + (rows[n-1].Value-rows[n-2].Value)/(math.Pow(ratio, p)-1)
		fmt.Printf("Richardson-extrapolated value: %.8g\n", ext)
	}
	return nil
}
