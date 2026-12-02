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
	return sol, nil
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
