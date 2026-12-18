# Gridwright — crossword construction studio

> Status: **Phase 5 (verification) complete:** `go test ./...` and `./demo.sh` (21 checks, plus 20 browser checks) are green. All 4 required and 4 stretch features shipped. Review: [REVIEW.md](REVIEW.md), plan: [PLAN.md](PLAN.md).

Gridwright is a from-scratch crossword construction studio: grid editor, rule checker,
CSP autofill over a scored wordlist, and clue editing. Go 1.24, standard library only.

## Quick start

```sh
go build -o gridwright ./cmd/gridwright
./gridwright serve                       # studio at http://127.0.0.1:8080
./gridwright match 'C?O?S'               # pattern search
./gridwright check examples/broken.txt   # rule checker (exit 1 on errors)
./gridwright fill examples/standard15.txt -min 40
./gridwright fill examples/stuck15.txt   # explains why it can't be filled
```

## Working so far

1. **Wordlist + pattern matcher.** 120,827 scored words (derived from wordfreq), per-position letter bitsets.
2. **Rule checker.** Symmetry, connectivity, minimum length, unchecked cells, density, duplicates.
3. **Autofill.** AC-3 over crossings, dom/wdeg slot choice, lookahead value ordering, no duplicates, restarts, dead-slot diagnosis. A standard 15×15 fills in about 30 ms at minimum score 40.
4. **Web studio.** Grid editing with symmetry, live candidate panel with crossing viability, autofill (whole grid or one entry), undo/redo, clue editor, rules panel.

## Tests

```sh
go test ./...   # wordlist, grid rules, fill (incl. a 300-case brute-force oracle), regressions from REVIEW.md
```
