package main

import (
	"flag"
	"fmt"
	"math"
	"os"
	"sort"
	"strconv"
	"strings"
)

const usage = `aperiodic — exact aperiodic tiling laboratory

usage: aperiodic <command> [flags]

  gen       build a tiling and write SVG            (-method subst|dual -level L | -n N -radius R)
  check     validate a tiling + vertex census + tile ratio
  iso       local-isomorphism test: substitution vs. de Bruijn dual (exact)
  ribbons   recover de Bruijn ribbons from adjacency alone
  period    translation-overlap probe (aperiodicity evidence)
  diffract  diffraction image (PNG) + symmetry measurement
  html      self-contained interactive viewer

common flags: -method subst|dual  -level L (subst, 1..12)  -n N (dual, 3..12)  -radius R  -seed S  -gamma g0,g1,…
`

type common struct {
	method string
	level  int
	n      int
	radius float64
	seed   int64
	gamma  string
}

func addCommon(fs *flag.FlagSet, c *common) {
	fs.StringVar(&c.method, "method", "dual", "subst|dual")
	fs.IntVar(&c.level, "level", 5, "deflation level (subst)")
	fs.IntVar(&c.n, "n", 5, "grid families (dual): 5=Penrose 4=Ammann-Beenker")
	fs.Float64Var(&c.radius, "radius", 12, "patch radius (dual)")
	fs.Int64Var(&c.seed, "seed", 1, "seed for generic offsets (dual)")
	fs.StringVar(&c.gamma, "gamma", "", "explicit comma-separated offsets (dual)")
}

func (c *common) build() (*Tiling, error) {
	switch c.method {
	case "subst":
		t, _, err := Substitution(c.level)
		return t, err
	case "dual":
		g, err := parseGamma(c.gamma, c.n, c.seed)
		if err != nil {
			return nil, err
		}
		return Dual(c.n, g, c.radius)
	}
	return nil, fmt.Errorf("unknown method %q (subst|dual)", c.method)
}

func parseGamma(s string, n int, seed int64) ([]float64, error) {
	if n < 3 || n > 12 {
		return nil, fmt.Errorf("n must be in 3..12, got %d", n)
	}
	if s == "" {
		return DefaultGamma(n, seed), nil
	}
	parts := strings.Split(s, ",")
	if len(parts) != n {
		return nil, fmt.Errorf("-gamma needs exactly %d comma-separated numbers, got %d", n, len(parts))
	}
	g := make([]float64, n)
	for i, p := range parts {
		v, err := strconv.ParseFloat(strings.TrimSpace(p), 64)
		if err != nil {
			return nil, fmt.Errorf("-gamma entry %q: %v", p, err)
		}
		g[i] = v
	}
	return g, nil
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "error:", err)
	os.Exit(1)
}

func main() {
	if len(os.Args) < 2 {
		fmt.Print(usage)
		os.Exit(2)
	}
	cmd, args := os.Args[1], os.Args[2:]
	var err error
	switch cmd {
	case "gen":
		err = cmdGen(args)
	case "check":
		err = cmdCheck(args)
	case "iso":
		err = cmdIso(args)
	case "ribbons":
		err = cmdRibbons(args)
	case "period":
		err = cmdPeriod(args)
	case "diffract":
		err = cmdDiffract(args)
	case "html":
		err = cmdHTML(args)
	case "-h", "--help", "help":
		fmt.Print(usage)
		return
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n\n%s", cmd, usage)
		os.Exit(2)
	}
	if err != nil {
		fail(err)
	}
}

func cmdGen(args []string) error {
	fs := flag.NewFlagSet("gen", flag.ContinueOnError)
	var c common
	addCommon(fs, &c)
	out := fs.String("o", "", "output SVG path (default stdout)")
	color := fs.String("color", ColorKind, "kind|orient|ribbon|vertex")
	if err := fs.Parse(args); err != nil {
		return err
	}
	t, err := c.build()
	if err != nil {
		return err
	}
	s, err := SVG(t, *color, t.Name)
	if err != nil {
		return err
	}
	if *out == "" {
		fmt.Println(s)
		return nil
	}
	if err := os.WriteFile(*out, []byte(s), 0o644); err != nil {
		return err
	}
	fmt.Printf("wrote %s: %d tiles, %d vertices (%s)\n", *out, len(t.Tiles), len(t.Verts), t.Name)
	return nil
}

func printReport(t *Tiling, r *Report) {
	fmt.Printf("tiling %s: %d tiles, %d vertices (%d interior), %d boundary edges, %d point-cover samples\n",
		t.Name, r.Tiles, r.Vertices, r.InteriorVertices, r.BoundaryEdges, r.SamplesChecked)
	var ks []int
	for k := range r.KindCounts {
		ks = append(ks, k)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(ks)))
	for _, k := range ks {
		fmt.Printf("  %-10s %6d (%.2f%%)\n", KindName(k), r.KindCounts[k], 100*float64(r.KindCounts[k])/float64(r.Tiles))
	}
	if len(ks) == 2 {
		fmt.Printf("  ratio %s : %s = %.4f\n", KindName(ks[0]), KindName(ks[1]), float64(r.KindCounts[ks[0]])/float64(r.KindCounts[ks[1]]))
	}
}

func cmdCheck(args []string) error {
	fs := flag.NewFlagSet("check", flag.ContinueOnError)
	var c common
	addCommon(fs, &c)
	if err := fs.Parse(args); err != nil {
		return err
	}
	t, err := c.build()
	if err != nil {
		return err
	}
	r := Validate(t, c.seed)
	printReport(t, r)
	if !r.OK() {
		for _, p := range r.Problems {
			fmt.Println("  PROBLEM:", p)
		}
		return fmt.Errorf("tiling is INVALID (%d problems)", len(r.Problems))
	}
	fmt.Println("  validation: OK (edge manifold, angle sums 360°, rhomb shapes, point cover)")
	cs := Census(t)
	type kv struct {
		k string
		n int
	}
	var list []kv
	tot := 0
	for k, n := range cs {
		list = append(list, kv{k, n})
		tot += n
	}
	sort.Slice(list, func(i, j int) bool { return list[i].n > list[j].n })
	if tot == 0 {
		return fmt.Errorf("patch has no interior vertices (too small for a census)")
	}
	fmt.Printf("vertex-star census: %d distinct types among %d interior vertices\n", len(list), tot)
	for _, e := range list {
		fmt.Printf("  %6.2f%%  %s\n", 100*float64(e.n)/float64(tot), e.k)
	}
	return nil
}

func cmdIso(args []string) error {
	fs := flag.NewFlagSet("iso", flag.ContinueOnError)
	level := fs.Int("level", 6, "substitution level")
	radius := fs.Float64("radius", 14, "dual patch radius")
	tilings := fs.Int("tilings", 12, "number of random dual tilings")
	depth := fs.Int("depth", 2, "neighbourhood rings (1..3)")
	seed := fs.Int64("seed", 1, "base seed")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *tilings < 1 || *tilings > 500 {
		return fmt.Errorf("-tilings must be in 1..500")
	}
	st, _, err := Substitution(*level)
	if err != nil {
		return err
	}
	sn, err := Neighborhoods(st, *depth)
	if err != nil {
		return err
	}
	var ms []map[string]int
	for i := 0; i < *tilings; i++ {
		d, err := Dual(5, DefaultGamma(5, *seed+int64(i)), *radius)
		if err != nil {
			return err
		}
		m, err := Neighborhoods(d, *depth)
		if err != nil {
			return err
		}
		ms = append(ms, m)
	}
	dn := UnionNeighborhoods(ms...)
	r := CompareNeighborhoods(sn, dn)
	fmt.Printf("radius-%d neighbourhood classes: substitution L%d has %d (%d vertices); %d random de Bruijn tilings give %d\n",
		*depth, *level, r.A, r.InstancesA, *tilings, r.B)
	fmt.Printf("  shared: %d   only-substitution: %d   only-dual: %d\n", r.Common, r.OnlyA, r.OnlyB)
	fmt.Printf("  substitution vertices whose neighbourhood occurs in the dual tilings: %d/%d (%.2f%%)\n", r.CoveredA, r.InstancesA, 100*float64(r.CoveredA)/float64(r.InstancesA))
	if r.OnlyA > 0 {
		return fmt.Errorf("LOCAL ISOMORPHISM FAILED: %d substitution neighbourhoods never appear in the dual tilings", r.OnlyA)
	}
	fmt.Println("  every substitution neighbourhood appears in the dual construction — same local-isomorphism class ✔")
	return nil
}

func cmdRibbons(args []string) error {
	fs := flag.NewFlagSet("ribbons", flag.ContinueOnError)
	var c common
	addCommon(fs, &c)
	if err := fs.Parse(args); err != nil {
		return err
	}
	t, err := c.build()
	if err != nil {
		return err
	}
	ri := Ribbons(t)
	fmt.Printf("%s: %d ribbons in %d directions; max tiles shared by two ribbons = %d; self-crossing tiles = %d\n",
		t.Name, ri.Count, ri.Directions, ri.MaxCrossings, ri.SelfCrossings)
	if ri.MaxCrossings > 1 || ri.SelfCrossings > 0 {
		return fmt.Errorf("ribbons cross more than once — not a de Bruijn ribbon system")
	}
	fmt.Println("  every pair of ribbons crosses at most once ✔")
	return nil
}

func cmdPeriod(args []string) error {
	fs := flag.NewFlagSet("period", flag.ContinueOnError)
	var c common
	addCommon(fs, &c)
	rin := fs.Float64("inner", 0, "inner disk radius (default radius/2)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	t, err := c.build()
	if err != nil {
		return err
	}
	_, _, x1, _ := t.Bounds()
	r := *rin
	if r <= 0 {
		r = x1 / 2
	}
	best, bx, by, err := PeriodicityProbe(t, r, x1/3)
	if err != nil {
		return err
	}
	fmt.Printf("%s: best translation overlap %.4f at t=(%.4f, %.4f), |t|=%.3f\n", t.Name, best, bx, by, math.Hypot(bx, by))
	if best > 0.999 {
		fmt.Println("  → the patch is periodic along that translation")
	} else {
		fmt.Println("  → no translation maps the patch onto itself: aperiodic")
	}
	return nil
}
