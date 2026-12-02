package main

import (
	"fmt"
	"math"
)

// solveOnMesh builds and solves the scene's physics on a given mesh.
func solveOnMesh(s *Scene, d *Domain, m *Mesh) (*Solution, error) {
	sol := &Solution{Scene: s, Domain: d, Mesh: m}
	switch s.Physics {
	case "heat":
		p, err := s.BuildHeat(m, d)
		if err != nil {
			return nil, err
		}
		sol.Heat, err = p.SolveSteady()
		if err != nil {
			return nil, err
		}
	case "transient":
		p, err := s.BuildHeat(m, d)
		if err != nil {
			return nil, err
		}
		t := s.Transient
		sol.Trans, err = p.SolveTransient(t.Initial, t.Dt, t.Steps, t.Snapshots)
		if err != nil {
			return nil, err
		}
		sol.Heat = sol.Trans.Final
	case "elastic":
		p, err := s.BuildElastic(m, d)
		if err != nil {
			return nil, err
		}
		sol.Elastic0 = p
		sol.Elastic, err = p.Solve()
		if err != nil {
			return nil, err
		}
	}
	sol.addWarnings()
	return sol, nil
}

func (sol *Solution) addWarnings() {
	if e := sol.Elastic; e != nil && sol.Elastic0 != nil {
		p := sol.Elastic0
		nz := len(p.Tractions) > 0 || p.Body != [2]float64{}
		for _, v := range p.Fixed {
			if v != 0 {
				nz = true
			}
		}
		if !nz {
			sol.Warnings = append(sol.Warnings, "no loads, body force or prescribed displacement: the solution is identically zero")
		}
	}
	if h := sol.Heat; h != nil && sol.Trans == nil && h.MaxT-h.MinT <= 1e-9*math.Max(1, math.Abs(h.MaxT)) {
		sol.Warnings = append(sol.Warnings, "temperature field is uniform: no source, flux or differing boundary temperatures drive any heat flow")
	}
}

// RunScene validates, meshes and solves a scene (with adaptive refinement if requested).
func RunScene(s *Scene) (*Solution, error) {
	if err := s.Validate(); err != nil {
		return nil, err
	}
	if err := s.defaultsAndCheckMaterial(); err != nil {
		return nil, err
	}
	d, err := s.BuildDomain()
	if err != nil {
		return nil, err
	}
	h := s.H
	m, err := GenerateMesh(d, func(Pt) float64 { return h })
	if err != nil {
		return nil, fmt.Errorf("meshing: %w", err)
	}
	sol, err := solveOnMesh(s, d, m)
	if err != nil {
		return nil, err
	}
	est := sol.estimate()
	sol.Passes = []Pass{{Nodes: len(m.Nodes), Elements: len(m.Tris), EstError: est.Rel, Metric: sol.metric()}}
	if s.Adapt != nil {
		return adaptLoop(sol)
	}
	sol.FirstMesh = m
	return sol, nil
}

// metric is a single headline number per pass (max temperature or max von Mises).
func (sol *Solution) metric() float64 {
	switch {
	case sol.Elastic != nil:
		return sol.Elastic.MaxVM
	case sol.Heat != nil:
		return sol.Heat.MaxT
	}
	return math.NaN()
}
