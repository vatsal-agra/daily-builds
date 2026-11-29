package main

import (
	"flag"
	"fmt"
	"io"

	"hashlife/life"
)

func cmdDetect(args []string, stdin io.Reader, out io.Writer) error {
	fs := flag.NewFlagSet("detect", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	max := fs.Uint64("max", 2000, "largest period to look for")
	src, err := splitArgs(fs, args)
	if err != nil {
		return err
	}
	if *max == 0 || *max > 1_000_000 {
		return fmt.Errorf("-max must be within 1..1000000")
	}
	p, err := loadSource(src, stdin)
	if err != nil {
		return err
	}
	b, err := life.Detect(p.Rule, p.Cells, *max)
	if err != nil {
		return err
	}
	fmt.Fprintln(out, b)
	return nil
}
