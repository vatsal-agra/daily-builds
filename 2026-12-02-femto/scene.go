package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"strings"
)

// ---- JSON schema ------------------------------------------------------------

type HoleSpec struct {
	Circle  *[3]float64  `json:"circle,omitempty"` // cx, cy, r
	Polygon [][2]float64 `json:"polygon,omitempty"`
}

type DomainSpec struct {
	Rect  *[4]float64  `json:"rect,omitempty"` // x0,y0,x1,y1
	Outer [][2]float64 `json:"outer,omitempty"`
	Holes []HoleSpec   `json:"holes,omitempty"`
}

// Region selects nodes by box and/or disc. Unset bounds are unbounded.
type Region struct {
	Xmin   *float64    `json:"xmin,omitempty"`
	Xmax   *float64    `json:"xmax,omitempty"`
	Ymin   *float64    `json:"ymin,omitempty"`
	Ymax   *float64    `json:"ymax,omitempty"`
	Circle *[3]float64 `json:"circle,omitempty"` // within distance r of (cx,cy)
}

func (r Region) Contains(p Pt, tol float64) bool {
	if r.Xmin != nil && p.X < *r.Xmin-tol {
		return false
	}
	if r.Xmax != nil && p.X > *r.Xmax+tol {
		return false
	}
	if r.Ymin != nil && p.Y < *r.Ymin-tol {
		return false
	}
	if r.Ymax != nil && p.Y > *r.Ymax+tol {
		return false
	}
	if r.Circle != nil && dist(p, Pt{r.Circle[0], r.Circle[1]}) > r.Circle[2]+tol {
		return false
	}
	return true
}

func (r Region) empty() bool {
	return r.Xmin == nil && r.Xmax == nil && r.Ymin == nil && r.Ymax == nil && r.Circle == nil
}

type Material struct {
	K         float64 `json:"k,omitempty"`
	RhoC      float64 `json:"rho_c,omitempty"`
	E         float64 `json:"E,omitempty"`
	Nu        float64 `json:"nu,omitempty"`
	Thickness float64 `json:"thickness,omitempty"`
	Plane     string  `json:"plane,omitempty"` // "stress" (default) or "strain"
}

type FixedSpec struct {
	Region Region   `json:"region"`
	Value  *float64 `json:"value,omitempty"` // heat: temperature
	UX     *float64 `json:"ux,omitempty"`
	UY     *float64 `json:"uy,omitempty"`
}

type ConvSpec struct {
	H float64 `json:"h"`
	T float64 `json:"T"`
}

type LoadSpec struct {
	Region     Region      `json:"region"`
	Flux       *float64    `json:"flux,omitempty"`       // heat: inward flux (W/m)
	Convection *ConvSpec   `json:"convection,omitempty"` // heat: Robin
	Traction   *[2]float64 `json:"traction,omitempty"`   // elastic: force per length (N/m per unit thickness)
	Pressure   *float64    `json:"pressure,omitempty"`   // elastic: pressure on the boundary (compressive if >0)
}

type TransientSpec struct {
	Initial   float64 `json:"initial"`
	Dt        float64 `json:"dt"`
	Steps     int     `json:"steps"`
	Snapshots int     `json:"snapshots,omitempty"`
	Lumped    bool    `json:"lumped,omitempty"` // lumped mass: no overshoot
}

type AdaptSpec struct {
	Tol      float64 `json:"tol"`                 // target relative ZZ error estimate
	MaxIter  int     `json:"max_iter,omitempty"`  // refinement passes
	MaxNodes int     `json:"max_nodes,omitempty"` // stop growing past this
}

// Scene is the whole problem definition.
type Scene struct {
	Name      string         `json:"name"`
	Domain    DomainSpec     `json:"domain"`
	H         float64        `json:"h"`
	Physics   string         `json:"physics"` // "heat" | "elastic" | "transient"
	Material  Material       `json:"material"`
	Source    float64        `json:"source,omitempty"`
	Body      *[2]float64    `json:"body,omitempty"`
	Fixed     []FixedSpec    `json:"fixed,omitempty"`
	Loads     []LoadSpec     `json:"loads,omitempty"`
	Transient *TransientSpec `json:"transient,omitempty"`
	Adapt     *AdaptSpec     `json:"adapt,omitempty"`
}

// ParseScene decodes strictly: unknown fields are errors.
func ParseScene(data []byte) (*Scene, error) {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	var s Scene
	if err := dec.Decode(&s); err != nil {
		return nil, fmt.Errorf("scene JSON: %w", err)
	}
	if dec.More() {
		return nil, errors.New("scene JSON: trailing data after the scene object")
	}
	return &s, nil
}

func LoadScene(path string) (*Scene, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseScene(b)
}

func finite(vs ...float64) bool {
	for _, v := range vs {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return false
		}
	}
	return true
}

// BuildDomain converts the spec into a Domain; h controls circle polygonisation.
func (s *Scene) BuildDomain() (*Domain, error) {
	d := &Domain{}
	switch {
	case s.Domain.Rect != nil && len(s.Domain.Outer) > 0:
		return nil, errors.New("domain: give either rect or outer, not both")
	case s.Domain.Rect != nil:
		r := s.Domain.Rect
		if !finite(r[:]...) || !(r[2] > r[0]) || !(r[3] > r[1]) {
			return nil, errors.New("domain.rect must be [x0,y0,x1,y1] with x1>x0 and y1>y0")
		}
		d.Outer = []Pt{{r[0], r[1]}, {r[2], r[1]}, {r[2], r[3]}, {r[0], r[3]}}
	case len(s.Domain.Outer) > 0:
		for _, p := range s.Domain.Outer {
			d.Outer = append(d.Outer, Pt{p[0], p[1]})
		}
	default:
		return nil, errors.New("domain: need rect or outer polygon")
	}
	for i, h := range s.Domain.Holes {
		switch {
		case h.Circle != nil && len(h.Polygon) > 0:
			return nil, fmt.Errorf("hole %d: give circle or polygon, not both", i)
		case h.Circle != nil:
			c := h.Circle
			if !finite(c[:]...) || !(c[2] > 0) {
				return nil, fmt.Errorf("hole %d: circle needs finite [cx,cy,r] with r>0", i)
			}
			n := int(math.Max(24, math.Ceil(2*math.Pi*c[2]/(s.H*0.8))))
			d.Holes = append(d.Holes, CirclePoly(c[0], c[1], c[2], n))
		case len(h.Polygon) > 0:
			var r []Pt
			for _, p := range h.Polygon {
				r = append(r, Pt{p[0], p[1]})
			}
			d.Holes = append(d.Holes, r)
		default:
			return nil, fmt.Errorf("hole %d: needs circle or polygon", i)
		}
	}
	return d, nil
}

// Validate checks scene-level consistency before any meshing.
func (s *Scene) Validate() error {
	if !(s.H > 0) || !finite(s.H) {
		return fmt.Errorf("h must be a positive finite element size, got %g", s.H)
	}
	switch s.Physics {
	case "heat", "elastic", "transient":
	default:
		return fmt.Errorf("physics must be heat, elastic or transient, got %q", s.Physics)
	}
	m := s.Material
	if s.Physics == "elastic" {
		if m.K != 0 || m.RhoC != 0 {
			return errors.New("material: k/rho_c are thermal properties, not valid for elastic scenes")
		}
		if m.Plane != "" && m.Plane != "stress" && m.Plane != "strain" {
			return fmt.Errorf("material.plane must be stress or strain, got %q", m.Plane)
		}
		if s.Source != 0 {
			return errors.New("source is a heat term; use body for elastic scenes")
		}
	} else {
		if m.E != 0 || m.Nu != 0 || m.Plane != "" || s.Body != nil {
			return errors.New("material E/nu/plane and body are elastic properties, not valid for thermal scenes")
		}
	}
	if s.Physics == "transient" {
		if s.Transient == nil {
			return errors.New("transient scene needs a transient block")
		}
		if s.Adapt != nil {
			return errors.New("adaptive refinement is supported for steady heat and elastic scenes only")
		}
	} else if s.Transient != nil {
		return errors.New("transient block given but physics is not transient")
	}
	for i, f := range s.Fixed {
		if f.Region.empty() {
			return fmt.Errorf("fixed[%d]: region is empty (would select the whole body); give bounds", i)
		}
		if s.Physics == "elastic" {
			if f.Value != nil {
				return fmt.Errorf("fixed[%d]: 'value' is for thermal scenes; use ux/uy", i)
			}
			if f.UX == nil && f.UY == nil {
				return fmt.Errorf("fixed[%d]: set ux and/or uy", i)
			}
		} else {
			if f.UX != nil || f.UY != nil {
				return fmt.Errorf("fixed[%d]: ux/uy are for elastic scenes; use value", i)
			}
			if f.Value == nil {
				return fmt.Errorf("fixed[%d]: set value", i)
			}
		}
	}
	for i, l := range s.Loads {
		if l.Region.empty() {
			return fmt.Errorf("loads[%d]: region is empty; give bounds", i)
		}
		n := 0
		for _, set := range []bool{l.Flux != nil, l.Convection != nil, l.Traction != nil, l.Pressure != nil} {
			if set {
				n++
			}
		}
		if n != 1 {
			return fmt.Errorf("loads[%d]: exactly one of flux/convection/traction/pressure required", i)
		}
		if s.Physics == "elastic" && (l.Flux != nil || l.Convection != nil) {
			return fmt.Errorf("loads[%d]: flux/convection are thermal loads", i)
		}
		if s.Physics != "elastic" && (l.Traction != nil || l.Pressure != nil) {
			return fmt.Errorf("loads[%d]: traction/pressure are elastic loads", i)
		}
	}
	if a := s.Adapt; a != nil {
		if !(a.Tol > 0) {
			return errors.New("adapt.tol must be positive")
		}
		if a.MaxIter < 0 {
			return errors.New("adapt.max_iter must be >= 0")
		}
	}
	return nil
}

// Solution bundles everything a report or summary needs.
type Solution struct {
	Scene    *Scene
	Domain   *Domain
	Mesh     *Mesh
	Heat     *HeatResult
	Elastic  *ElasticResult
	Trans    *TransientResult
	Elastic0 *ElasticProblem
	Passes   []Pass // adaptive history (one entry for a non-adaptive run)
	Tol      float64
	Region   string
}

// Pass records one adaptive refinement step.
type Pass struct {
	Nodes, Elements int
	EstError        float64 // relative ZZ estimate
	Metric          float64 // energy norm proxy / max field
}

func (s *Scene) regionTol(d *Domain) float64 {
	lo, hi := d.BBox()
	return 1e-7 * math.Max(hi.X-lo.X, hi.Y-lo.Y)
}

func nodesIn(m *Mesh, r Region, tol float64) []int {
	var out []int
	for i, p := range m.Nodes {
		if r.Contains(p, tol) {
			out = append(out, i)
		}
	}
	return out
}

func edgesIn(m *Mesh, r Region, tol float64) []int {
	var out []int
	for i, e := range m.BEdges {
		if r.Contains(m.Nodes[e[0]], tol) && r.Contains(m.Nodes[e[1]], tol) {
			out = append(out, i)
		}
	}
	return out
}

// BuildHeat resolves scene BCs against a mesh.
func (s *Scene) BuildHeat(m *Mesh, d *Domain) (*HeatProblem, error) {
	tol := s.regionTol(d)
	k := s.Material.K
	p := &HeatProblem{Mesh: m, K: k, Source: s.Source, RhoC: s.Material.RhoC, Fixed: map[int]float64{}}
	if s.Transient != nil {
		p.Lumped = s.Transient.Lumped
	}
	for i, f := range s.Fixed {
		ns := nodesIn(m, f.Region, tol)
		if len(ns) == 0 {
			return nil, fmt.Errorf("fixed[%d]: region matches no mesh nodes", i)
		}
		for _, n := range ns {
			if old, ok := p.Fixed[n]; ok && math.Abs(old-*f.Value) > 1e-12 {
				return nil, fmt.Errorf("fixed[%d]: node %d already fixed to a different value (%g vs %g)", i, n, old, *f.Value)
			}
			p.Fixed[n] = *f.Value
		}
	}
	for i, l := range s.Loads {
		es := edgesIn(m, l.Region, tol)
		if len(es) == 0 {
			return nil, fmt.Errorf("loads[%d]: region matches no boundary edges", i)
		}
		for _, e := range es {
			if l.Flux != nil {
				p.Flux = append(p.Flux, EdgeVal{e, *l.Flux})
			} else {
				p.Conv = append(p.Conv, EdgeConv{e, l.Convection.H, l.Convection.T})
			}
		}
	}
	return p, nil
}

// BuildElastic resolves scene BCs against a mesh.
func (s *Scene) BuildElastic(m *Mesh, d *Domain) (*ElasticProblem, error) {
	tol := s.regionTol(d)
	mt := s.Material
	th := mt.Thickness
	if th == 0 {
		th = 1
	}
	p := &ElasticProblem{Mesh: m, E: mt.E, Nu: mt.Nu, Thickness: th, PlaneStrain: mt.Plane == "strain", Fixed: map[int]float64{}}
	if s.Body != nil {
		p.Body = *s.Body
	}
	for i, f := range s.Fixed {
		ns := nodesIn(m, f.Region, tol)
		if len(ns) == 0 {
			return nil, fmt.Errorf("fixed[%d]: region matches no mesh nodes", i)
		}
		for _, n := range ns {
			set := func(comp int, v *float64) error {
				if v == nil {
					return nil
				}
				dof := 2*n + comp
				if old, ok := p.Fixed[dof]; ok && math.Abs(old-*v) > 1e-12 {
					return fmt.Errorf("fixed[%d]: dof %d already fixed to a different value", i, dof)
				}
				p.Fixed[dof] = *v
				return nil
			}
			if err := set(0, f.UX); err != nil {
				return nil, err
			}
			if err := set(1, f.UY); err != nil {
				return nil, err
			}
		}
	}
	for i, l := range s.Loads {
		es := edgesIn(m, l.Region, tol)
		if len(es) == 0 {
			return nil, fmt.Errorf("loads[%d]: region matches no boundary edges", i)
		}
		for _, e := range es {
			if l.Traction != nil {
				p.Tractions = append(p.Tractions, EdgeLoad2{e, l.Traction[0], l.Traction[1]})
			} else {
				a, b := m.Nodes[m.BEdges[e][0]], m.Nodes[m.BEdges[e][1]]
				dd := b.Sub(a)
				L := dd.Norm()
				nx, ny := dd.Y/L, -dd.X/L // outward normal (interior is on the left of a→b)
				p.Tractions = append(p.Tractions, EdgeLoad2{e, -*l.Pressure * nx, -*l.Pressure * ny})
			}
		}
	}
	return p, nil
}

func (s *Scene) defaultsAndCheckMaterial() error {
	m := &s.Material
	switch s.Physics {
	case "heat", "transient":
		if !(m.K > 0) {
			return errors.New("material.k (conductivity) must be positive")
		}
	case "elastic":
		if !(m.E > 0) {
			return errors.New("material.E (Young's modulus) must be positive")
		}
	}
	if m.Thickness < 0 {
		return errors.New("material.thickness must be positive")
	}
	return nil
}

func (s *Scene) summaryName() string {
	if strings.TrimSpace(s.Name) == "" {
		return "untitled"
	}
	return s.Name
}
