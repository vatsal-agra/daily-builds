package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"os"
)

func usage() {
	fmt.Fprint(os.Stderr, `femto — 2D finite-element lab

usage:
  femto solve  <scene.json> [-o result.json] [-html report.html] [-q]
  femto mesh   <scene.json>
  femto help
`)
}

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "solve":
		err = cmdSolve(os.Args[2:])
	case "mesh":
		err = cmdMesh(os.Args[2:])
	case "help", "-h", "--help":
		usage()
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n", os.Args[1])
		usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func parseFlags(name string, args []string, setup func(*flag.FlagSet)) (*flag.FlagSet, string, error) {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	setup(fs)
	// allow the scene path before or after flags
	var path string
	rest := args
	if len(rest) > 0 && len(rest[0]) > 0 && rest[0][0] != '-' {
		path, rest = rest[0], rest[1:]
	}
	if err := fs.Parse(rest); err != nil {
		return nil, "", err
	}
	if path == "" && fs.NArg() > 0 {
		path = fs.Arg(0)
	}
	if path == "" {
		return nil, "", fmt.Errorf("%s: missing scene file", name)
	}
	return fs, path, nil
}

func cmdMesh(args []string) error {
	_, path, err := parseFlags("mesh", args, func(*flag.FlagSet) {})
	if err != nil {
		return err
	}
	s, err := LoadScene(path)
	if err != nil {
		return err
	}
	if err := s.Validate(); err != nil {
		return err
	}
	d, err := s.BuildDomain()
	if err != nil {
		return err
	}
	h := s.H
	m, err := GenerateMesh(d, func(Pt) float64 { return h })
	if err != nil {
		return err
	}
	q := m.Quality()
	fmt.Printf("%s: %d nodes, %d triangles, %d boundary edges\n", s.summaryName(), q.Nodes, q.Elements, len(m.BEdges))
	fmt.Printf("min angle %.1f°, mean-min angle %.1f°, max aspect %.2f, area %.6g (domain %.6g)\n",
		q.MinAngle, q.MeanMinAngle, q.MaxAspect, sumArea(m), d.Area())
	return nil
}

func sumArea(m *Mesh) float64 {
	s := 0.0
	for e := range m.Tris {
		a, _, _ := m.elemGeom(e)
		s += a
	}
	return s
}

func cmdSolve(args []string) error {
	var out, html string
	var quiet bool
	_, path, err := parseFlags("solve", args, func(fs *flag.FlagSet) {
		fs.StringVar(&out, "o", "", "write full result fields as JSON")
		fs.StringVar(&html, "html", "", "write an HTML report")
		fs.BoolVar(&quiet, "q", false, "no summary on stdout")
	})
	if err != nil {
		return err
	}
	s, err := LoadScene(path)
	if err != nil {
		return err
	}
	sol, err := RunScene(s)
	if err != nil {
		return err
	}
	if !quiet {
		fmt.Print(sol.SummaryText())
	}
	if out != "" {
		b, err := json.MarshalIndent(sol.Fields(), "", " ")
		if err != nil {
			return err
		}
		if err := os.WriteFile(out, b, 0o644); err != nil {
			return err
		}
	}
	if html != "" {
		if err := writeReport(sol, html); err != nil {
			return err
		}
	}
	return nil
}

// SummaryText is the human-readable result digest.
func (sol *Solution) SummaryText() string {
	q := sol.Mesh.Quality()
	s := fmt.Sprintf("== %s (%s) ==\nmesh: %d nodes, %d elements, min angle %.1f°, max aspect %.2f\n",
		sol.Scene.summaryName(), sol.Scene.Physics, q.Nodes, q.Elements, q.MinAngle, q.MaxAspect)
	switch {
	case sol.Elastic != nil:
		r := sol.Elastic
		s += fmt.Sprintf("solver: PCG %d iters, residual %.2e\n", r.CG.Iterations, r.CG.Residual)
		s += fmt.Sprintf("max displacement %.6g, max von Mises %.6g, strain energy %.6g\n", r.MaxDisp, r.MaxVM, r.Energy)
		rx, ry := 0.0, 0.0
		for d, v := range r.Reaction {
			if d%2 == 0 {
				rx += v
			} else {
				ry += v
			}
		}
		s += fmt.Sprintf("applied load (%.6g, %.6g), reactions (%.6g, %.6g)\n", r.Load[0], r.Load[1], rx, ry)
	case sol.Heat != nil:
		r := sol.Heat
		s += fmt.Sprintf("solver: PCG %d iters, residual %.2e\n", r.CG.Iterations, r.CG.Residual)
		s += fmt.Sprintf("temperature range [%.6g, %.6g]\n", r.MinT, r.MaxT)
		out := 0.0
		for _, v := range r.FixedHeat {
			out += v
		}
		if sol.Trans != nil {
			f0, f1 := sol.Trans.Frames[0], sol.Trans.Frames[len(sol.Trans.Frames)-1]
			s += fmt.Sprintf("transient: %d steps to t=%.6g, %d frames, %d total CG iterations\n", sol.Trans.Steps, f1.Time, len(sol.Trans.Frames), sol.Trans.CGIter)
			s += fmt.Sprintf("mean temperature %.6g → %.6g\n", sol.Mesh.MeanNodal(f0.T), sol.Mesh.MeanNodal(f1.T))
		} else {
			s += fmt.Sprintf("heat generated+flux in %.6g, out via fixed nodes %.6g, convective loss %.6g, imbalance %.2e\n", r.SourceIn, out, r.ConvOut, r.SourceIn-out-r.ConvOut)
		}
	}
	for _, w := range sol.Warnings {
		s += "warning: " + w + "\n"
	}
	if len(sol.Passes) > 1 {
		s += "adaptive passes:\n"
		for i, p := range sol.Passes {
			s += fmt.Sprintf("  %d: %d nodes, estimated error %.3f%%\n", i, p.Nodes, 100*p.EstError)
		}
	}
	return s
}

// Fields is the machine-readable full result.
func (sol *Solution) Fields() map[string]any {
	m := sol.Mesh
	nodes := make([][2]float64, len(m.Nodes))
	for i, p := range m.Nodes {
		nodes[i] = [2]float64{p.X, p.Y}
	}
	f := map[string]any{"name": sol.Scene.Name, "physics": sol.Scene.Physics, "nodes": nodes, "triangles": m.Tris}
	if sol.Heat != nil {
		f["temperature"] = sol.Heat.T
	}
	if sol.Elastic != nil {
		f["displacement"] = sol.Elastic.U
		f["von_mises_nodal"] = sol.Elastic.NodalVM
		f["von_mises_element"] = sol.Elastic.VonMises
	}
	if sol.Trans != nil {
		var fr []map[string]any
		for _, x := range sol.Trans.Frames {
			fr = append(fr, map[string]any{"time": x.Time, "temperature": x.T})
		}
		f["frames"] = fr
	}
	return f
}

func writeReport(sol *Solution, path string) error { return fmt.Errorf("report not implemented yet") }

var _ = math.Pi
