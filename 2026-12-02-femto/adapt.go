package main

// placeholders replaced in phase 4
type estimate struct {
	Rel  float64
	Elem []float64
}

func (sol *Solution) estimate() estimate { return estimate{} }

func adaptLoop(sol *Solution) (*Solution, error) { return sol, nil }
