// Command mend splits files into Reed-Solomon protected shards and repairs them.
package main

import (
	"flag"
	"fmt"
	"io"
	"math/rand"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"mend/container"
)

const usage = `mend — Reed-Solomon erasure-coded file shards

usage:
  mend encode [-k 10] [-m 4] [-mode cauchy|column] [-o outdir] [-f] FILE     split FILE into k data + m parity shards
  mend verify BASE                                 check every shard; exit 1 if anything is damaged
  mend repair BASE                                 rewrite missing/corrupt shards from survivors
  mend decode [-o OUT] [-f] BASE                     rebuild the original file (SHA-256 verified)
  mend damage [-delete 1,2] [-flip 3] [-silent 5] [-n 5] [-truncate 4] [-seed 1] BASE
                                                   corrupt shards on purpose (for testing/demo)
  mend demo                                        end-to-end self-demonstration in a temp dir

BASE is the shard path prefix printed by encode, e.g. out/photo.jpg  (shards: out/photo.jpg.000.mend ...)`

func main() { os.Exit(run(os.Args[1:], os.Stdout, os.Stderr)) }

func run(args []string, out, errw io.Writer) int {
	if len(args) == 0 {
		fmt.Fprintln(errw, usage)
		return 2
	}
	cmd, rest := args[0], args[1:]
	var err error
	code := 0
	switch cmd {
	case "encode":
		err = cmdEncode(rest, out)
	case "verify":
		code, err = cmdVerify(rest, out)
	case "repair":
		err = cmdRepair(rest, out)
	case "decode":
		err = cmdDecode(rest, out)
	case "damage":
		err = cmdDamage(rest, out)
	case "demo":
		err = cmdDemo(out)
	case "help", "-h", "--help":
		fmt.Fprintln(out, usage)
		return 0
	default:
		fmt.Fprintf(errw, "mend: unknown command %q\n\n%s\n", cmd, usage)
		return 2
	}
	if err != nil {
		fmt.Fprintln(errw, "mend:", err)
		if code == 0 {
			code = 1
		}
	}
	return code
}

type flags struct {
	*flag.FlagSet
	pos []string
}

func newFlags(name string, out io.Writer) *flags {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	return &flags{FlagSet: fs}
}

// Parse accepts flags before, between and after positional arguments ("--" ends flags).
func (f *flags) Parse(args []string) error {
	for {
		if err := f.FlagSet.Parse(args); err != nil {
			return err
		}
		rest := f.FlagSet.Args()
		if len(rest) == 0 {
			return nil
		}
		if len(args) > len(rest) && args[len(args)-len(rest)-1] == "--" {
			f.pos = append(f.pos, rest...)
			return nil
		}
		f.pos = append(f.pos, rest[0])
		args = rest[1:]
	}
}

func (f *flags) NArg() int        { return len(f.pos) }
func (f *flags) Arg(i int) string { return f.pos[i] }

func cmdEncode(args []string, out io.Writer) error {
	fs := newFlags("encode", out)
	k := fs.Int("k", 10, "data shards")
	m := fs.Int("m", 4, "parity shards")
	od := fs.String("o", "", "output directory (default: alongside the file)")
	force := fs.Bool("f", false, "replace an existing shard set")
	mode := fs.String("mode", "cauchy", "cauchy (fast, CRC locates damage) or column (RS per byte column; also fixes silent corruption)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 1 {
		return fmt.Errorf("encode needs exactly one FILE")
	}
	src := fs.Arg(0)
	st, err := os.Stat(src)
	if err != nil {
		return err
	}
	if st.IsDir() {
		return fmt.Errorf("%s is a directory", src)
	}
	dir := *od
	if dir == "" {
		dir = filepath.Dir(src)
	}
	base := filepath.Join(dir, filepath.Base(src))
	var md byte
	switch *mode {
	case "cauchy":
		md = container.ModeCauchy
	case "column":
		md = container.ModeColumn
	default:
		return fmt.Errorf("unknown -mode %q (want cauchy or column)", *mode)
	}
	paths, err := container.Encode(src, base, *k, *m, md, *force)
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "encoded %s (%d bytes) into %d shards (%d data + %d parity); any %d of them rebuild it\n", src, st.Size(), len(paths), *k, *m, *k)
	fmt.Fprintf(out, "survives loss or corruption of any %d shards\n", *m)
	if md == container.ModeColumn {
		fmt.Fprintf(out, "column mode: also locates and fixes up to %d silently-corrupt shard(s) when nothing else is lost\n", *m/2)
	}
	fmt.Fprintf(out, "BASE: %s\n", base)
	return nil
}

func printReport(out io.Writer, rep *container.Report) {
	h := rep.Header
	fmt.Fprintf(out, "set: k=%d m=%d  file=%d bytes  shard=%d bytes  sha256=%x…\n", h.K, h.M, h.FileSize, h.ShardSize, h.SHA256[:6])
	for _, s := range rep.Shards {
		role := "data  "
		if s.Index >= h.K {
			role = "parity"
		}
		line := fmt.Sprintf("  #%03d %s %s", s.Index, role, s.Status)
		if s.Detail != "" {
			line = fmt.Sprintf("  #%03d %s %-7s %s", s.Index, role, s.Status, s.Detail)
		}
		fmt.Fprintln(out, line)
	}
	for _, p := range rep.Strays {
		fmt.Fprintf(out, "  stray file ignored: %s\n", p)
	}
	good := rep.Good()
	if !rep.Healthy() && rep.Recoverable() {
		if msg := container.Audit(rep); msg != "" {
			fmt.Fprintf(out, "WARNING: %s\n", msg)
		}
	}
	switch {
	case rep.Healthy():
		if msg := container.Audit(rep); msg != "" {
			fmt.Fprintf(out, "INCONSISTENT: %s\n", msg)
			return
		}
		fmt.Fprintf(out, "HEALTHY: all %d shards intact, parity consistent, SHA-256 verified\n", len(rep.Shards))
	case rep.Recoverable():
		fmt.Fprintf(out, "DEGRADED: %d/%d shards intact, %d spare; repairable\n", good, len(rep.Shards), good-h.K)
	default:
		fmt.Fprintf(out, "LOST: only %d intact shards, need %d\n", good, h.K)
	}
}

func cmdVerify(args []string, out io.Writer) (int, error) {
	fs := newFlags("verify", out)
	if err := fs.Parse(args); err != nil {
		return 0, err
	}
	if fs.NArg() != 1 {
		return 0, fmt.Errorf("verify needs exactly one BASE")
	}
	rep, err := container.Scan(fs.Arg(0))
	if err != nil {
		return 0, err
	}
	printReport(out, rep)
	if rep.Healthy() {
		if container.Audit(rep) != "" {
			return 1, nil
		}
		return 0, nil
	}
	if rep.Recoverable() {
		return 1, nil
	}
	return 2, nil
}

func cmdRepair(args []string, out io.Writer) error {
	fs := newFlags("repair", out)
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 1 {
		return fmt.Errorf("repair needs exactly one BASE")
	}
	res, err := container.Repair(fs.Arg(0))
	if res != nil && res.Report != nil {
		fmt.Fprintln(out, "before repair:")
		printReport(out, res.Report)
	}
	if err != nil {
		return err
	}
	if len(res.Rewrote) == 0 {
		fmt.Fprintln(out, "nothing to repair")
		return nil
	}
	if len(res.Silent) > 0 {
		fmt.Fprintf(out, "algebra located silent corruption in shard(s) %v (their checksums were valid)\n", res.Silent)
	}
	if len(res.Foreign) > 0 {
		fmt.Fprintf(out, "warning: shard(s) %v belonged to a different file and were replaced\n", res.Foreign)
	}
	fmt.Fprintf(out, "repaired shards %v; set is healthy again\n", res.Rewrote)
	return nil
}

func cmdDecode(args []string, out io.Writer) error {
	fs := newFlags("decode", out)
	o := fs.String("o", "", "output file (default: BASE.recovered)")
	force := fs.Bool("f", false, "overwrite the output file if it exists")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 1 {
		return fmt.Errorf("decode needs exactly one BASE")
	}
	base := fs.Arg(0)
	dst := *o
	if dst == "" {
		dst = base + ".recovered"
	}
	if _, err := os.Lstat(dst); err == nil && !*force {
		return fmt.Errorf("%s already exists (use -f to overwrite)", dst)
	}
	rep, err := container.Decode(base, dst)
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "wrote %s (%d bytes, SHA-256 verified) using %d/%d intact shards\n", dst, rep.Header.FileSize, rep.Good(), len(rep.Shards))
	return nil
}

func parseInts(s string) ([]int, error) {
	var r []int
	for _, p := range strings.Split(s, ",") {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		v, err := strconv.Atoi(p)
		if err != nil || v < 0 {
			return nil, fmt.Errorf("bad shard index %q", p)
		}
		r = append(r, v)
	}
	return r, nil
}

func cmdDamage(args []string, out io.Writer) error {
	fs := newFlags("damage", out)
	del := fs.String("delete", "", "comma-separated shard indices to delete")
	flip := fs.String("flip", "", "comma-separated shard indices to corrupt by flipping bytes")
	silent := fs.String("silent", "", "comma-separated shard indices to corrupt AND re-stamp with a valid checksum (bit rot a CRC cannot see)")
	trunc := fs.String("truncate", "", "comma-separated shard indices to truncate")
	n := fs.Int("n", 5, "bytes to flip per -flip shard")
	seed := fs.Int64("seed", 1, "random seed")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 1 {
		return fmt.Errorf("damage needs exactly one BASE")
	}
	if *n < 1 {
		return fmt.Errorf("-n must be >= 1")
	}
	base := fs.Arg(0)
	r := rand.New(rand.NewSource(*seed))
	dl, err := parseInts(*del)
	if err != nil {
		return err
	}
	fl, err := parseInts(*flip)
	if err != nil {
		return err
	}
	tr, err := parseInts(*trunc)
	if err != nil {
		return err
	}
	sl, err := parseInts(*silent)
	if err != nil {
		return err
	}
	if len(dl)+len(fl)+len(tr)+len(sl) == 0 {
		return fmt.Errorf("nothing to do: pass -delete, -flip, -silent or -truncate")
	}
	for _, i := range sl {
		if err := container.SilentCorrupt(base, i, *n, r); err != nil {
			return err
		}
		fmt.Fprintf(out, "silently corrupted %d byte(s) of shard %d (checksums re-stamped)\n", *n, i)
	}
	for _, i := range dl {
		if err := os.Remove(container.ShardPath(base, i)); err != nil {
			return err
		}
		fmt.Fprintf(out, "deleted shard %d\n", i)
	}
	for _, i := range fl {
		p := container.ShardPath(base, i)
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		if len(b) <= container.HeaderSize {
			return fmt.Errorf("%s has no payload to corrupt", p)
		}
		for j := 0; j < *n; j++ {
			b[container.HeaderSize+r.Intn(len(b)-container.HeaderSize)] ^= byte(1 + r.Intn(255))
		}
		if err := os.WriteFile(p, b, 0o644); err != nil {
			return err
		}
		fmt.Fprintf(out, "corrupted %d byte(s) of shard %d\n", *n, i)
	}
	for _, i := range tr {
		p := container.ShardPath(base, i)
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		if err := os.WriteFile(p, b[:len(b)/2], 0o644); err != nil {
			return err
		}
		fmt.Fprintf(out, "truncated shard %d to %d bytes\n", i, len(b)/2)
	}
	return nil
}
