# Gridwright — Plan

## Concept

Gridwright is a **crossword construction studio** built from scratch. It covers the
whole constructor's workflow for American-style crosswords: design a grid, check it
against the genre's rules, **autofill** it with real words from a scored wordlist,
write clues, then export a playable `.puz` / `.ipuz` file or solve it in the browser.

The core is a constraint-satisfaction engine. Every slot (an across or down
entry) is a variable. Its domain is the set of words of that length that still
fit. Crossing cells are binary constraints. The engine runs on per-position
letter bitsets, so a pattern like `C?A??S` is a handful of 64-bit ANDs.

## Why it's interesting

- The ledger has puzzle *solvers* (Sudoku, Nonogram, Sokoban, Minesweeper, Rubik)
  but no puzzle *construction* build, and no natural-language puzzle at all.
  Crossword fill is a real-world, hard CSP. Domains run to tens of thousands of
  words, every cell is shared by two variables, and the goal is **quality**, not
  just satisfiability. Professional constructors pay for tools that do exactly
  this.
- It mixes algorithmic depth (arc consistency, MRV, lookahead value ordering,
  conflict diagnosis, restarts) with a genuinely usable product (an editor UI
  and real file formats).

## Architecture

```
gridwright/                  Go 1.24, standard library only
  wordlist/   .dict loader ("WORD;score"), normalisation, per-length index,
              per-(position,letter) bitsets, pattern matching
  grid/       grid model, numbering, slot extraction, rule checker,
              symmetry, connectivity, pattern generator
  fill/       CSP autofill: domains as bitsets, AC-3 propagation over
              crossings, MRV + lookahead value ordering, no-duplicate rule,
              quality floor, randomized restarts, dead-slot diagnosis
  analyze/    fill-quality report (scores, weakest entries, Scrabble value,
              pangram, letter distribution)
  puz/        Across Lite .puz writer + reader with all checksums; ipuz JSON
  server/     HTTP JSON API + embedded single-page studio (vanilla JS/CSS)
  cmd/gridwright/  CLI: match, check, fill, gen, analyze, export, serve
data/words.dict    ~200k scored English words derived from wordfreq (CC BY-SA 4.0)
tools/mkdict.py    regenerates data/words.dict from the wordfreq wheel
```

The wordlist is built from the `wordfreq` frequency table. A word's score is
derived from its Zipf frequency, so common words score high and obscure ones
low. Any user list in the standard `WORD;score` format can be loaded instead.

## Features

| # | Feature | Status |
|---|---------|--------|
| 1 | **Wordlist engine + pattern matcher.** Loads scored `.dict` lists, normalises entries (`ice cream` → `ICECREAM`), indexes them by length with per-position letter bitsets, answers `?` patterns ranked by score. CLI `match`. | required |
| 2 | **Grid model + rule checker.** Parses text grids, numbers cells, extracts slots, checks the American rules: 180° rotational symmetry, all-over interlock (connectivity), no entries under 3 letters, every white cell checked, black-square ratio. Every violation is reported with its location. CLI `check`. | required |
| 3 | **CSP autofill engine.** Fills any partial grid while keeping pre-placed letters. AC-3 over crossings, MRV slot choice, lookahead value ordering (prefers words that keep crossings viable), no duplicate entries, a minimum word score, node limit plus randomized restarts. When a grid can't be filled it names the slot(s) whose domain was wiped out. CLI `fill`. | required |
| 4 | **Web construction studio.** Browser editor: click to toggle blocks (with optional symmetry), type letters, arrow and tab navigation, live numbering, rule-check badges. A candidate panel for the selected slot shows each word's crossing viability. Autofill (whole grid or selection), clue editor. | required |
| 5 | **Grid pattern generator.** Random symmetric, rule-valid patterns at a target block count, with a fillability screen. CLI `gen`. | stretch |
| 6 | **.puz / .ipuz export and import.** Writes the binary Across Lite format with the CIB, overall and masked checksums, and reads it back (checksums verified). Also exports ipuz JSON. | stretch |
| 7 | **Play mode.** Solve the puzzle in the browser: check and reveal by cell, word or grid, timer, completion detection. | stretch |
| 8 | **Fill-quality analyzer.** Score histogram, weakest entries, average Scrabble value, pangram check, letter distribution, duplicate-stem detection. CLI `analyze`. | stretch |

## Gates

- Phase 2: features 1–4 each demonstrated end-to-end.
- Phase 3: REVIEW.md, every finding fixed, plus regression tests.
- Phase 4: at least one stretch feature (aim for all four), polished UI and errors.
- Phase 5: `go test ./...` plus `demo.sh` exercising every feature, green.
