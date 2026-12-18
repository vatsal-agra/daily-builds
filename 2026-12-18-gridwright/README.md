# Gridwright — crossword construction studio

> Status: **shipped.** All 4 required and all 4 stretch features. `go test ./...` and `./demo.sh` are green: 21 CLI and API checks plus 20 browser checks.
> Docs: [PLAN.md](PLAN.md) (design) · [REVIEW.md](REVIEW.md) (adversarial review, 17 findings, all fixed).

Gridwright is a from-scratch tool for **building** American-style crosswords. You lay out a grid, check it against the genre's rules, and **autofill** it with real words from a scored 120k-word list. You can see which words fit any entry without breaking its crossings. Then you write clues, export a `.puz` or `.ipuz` file that Across Lite and other solvers open, or play the puzzle in the browser.

It's written in Go 1.24 with the standard library only. The studio is a vanilla HTML/CSS/JS page embedded in the binary.

![The studio: 9-Across is cleared. The candidate panel ranks HATES and HADES as fitting every crossing, strikes through words that would break one, and previews the hovered word as ghost letters.](docs/studio.png)

## Run it

```sh
cd 2026-12-18-gridwright
go build -o gridwright ./cmd/gridwright

./gridwright serve                         # studio at http://127.0.0.1:8080
./gridwright match 'C?O?S'                 # words matching a pattern, best first
./gridwright check examples/broken.txt     # rule check (exit 1 on errors)
./gridwright fill examples/standard15.txt -min 40
./gridwright fill examples/stuck15.txt -min 40   # proves it can't be filled and names the dead entry
./gridwright gen 15 > mygrid.txt           # symmetric, rule-valid pattern that a test fill has filled
./gridwright analyze filled.txt            # fill-quality report
./gridwright export filled.txt -clues clues.txt -title "My puzzle" -o my.puz
./gridwright show my.puz                   # print any .puz / .ipuz / text grid with its clues

go test ./...                              # unit, oracle and API tests
./demo.sh                                  # every feature end to end (+ browser e2e when Playwright is installed)
```

Grid text format: one row per line. `#` is a block, `.` is an empty cell, and letters are filled cells. Lines starting with `;` are comments. Clue files use lines like `1A: Clue` or `12-Down. Clue`. Any wordlist in the common `WORD;score` format works with `-words FILE`.

**Studio keys:**

- Letters type into the grid.
- <kbd>.</kbd>, <kbd>Space</kbd> or right-click toggles a block, with its symmetric partner when symmetry is on.
- <kbd>Enter</kbd> switches direction; <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> moves to the next or previous entry.
- <kbd>Ctrl+Z</kbd> / <kbd>Ctrl+Shift+Z</kbd> undo and redo; <kbd>Ctrl+Enter</kbd> autofills.
- On phones, tap a cell to type, and use the **Block** button.

## Features

### Required

1. **Wordlist engine and pattern matcher.**
   - Loads scored `WORD;score` lists and normalises entries: `ice cream` → `ICECREAM`, `café` → `CAFE`, `straße` → `STRASSE`.
   - Duplicates keep their best score; scores are clamped and bad lines are reported.
   - Every length bucket is sorted by score, so a minimum-score filter is just a prefix of the bucket.
   - Each bucket has a bitset per (position, letter), so `C?O?S` is three bitset ANDs.
2. **Grid model and rule checker.**
   - Numbering and slot extraction.
   - Hard rules, each reported with the exact cells involved: 180° rotational symmetry, all-over interlock (connectivity), no entries under 3 letters, every white cell checked, no duplicate entries.
   - Density conventions (78 words and 1/6 blocks for a 15×15) apply to grids of 11×11 and up.
3. **CSP autofill engine.**
   - Slots are variables and domains are word bitsets. AC-3 propagates over the crossings using per-position letter masks. Masks are cached per search node: domains only shrink, so a stale mask is a valid upper bound and recomputing it scans only letters that are still possible.
   - It picks the next slot by **dom/wdeg** (domain size over failure weight, kept across restarts). Candidate words are ordered by one-step lookahead (the product of the crossing domains they leave) plus word score.
   - It enforces no duplicates, including entries completed only through crossings, and has a minimum word score.
   - Randomised restarts run with a growing node budget, and a fill can be cancelled (the server wires it to the request context).
   - A search that runs to exhaustion **proves** a grid unfillable. When a fill fails, it names the dead entry, for example "3-Down (???Z): all 13 matching words conflict with crossing entries", or the tightest spots by failure count.
   - **Fill entry** fills one slot while setting aside dead slots elsewhere.
4. **Web construction studio.**
   - Grid editor with symmetric block placement, typing and keyboard navigation, undo and redo (including across size changes), and work saved in the browser.
   - Live **candidate panel**: every word that fits the selected entry, split into "fits all crossings" and "breaks a crossing". Each word shows a score bar and a flexibility number (the geometric mean of the crossing domains it leaves). Hovering previews the word as ghost letters.
   - Autofill of the whole grid or one entry. Autofilled letters are blue and can be cleared on their own.
   - Rules panel with error highlights, and a clue editor with a clue bar above the grid.
   - Light and dark themes; works on phones.

### Stretch (all shipped)

5. **Pattern generator.**
   - Grows a random symmetric pattern one block pair at a time. Every row and column run stays 0 or at least 3 long (so every cell is checked), the grid stays connected, and over-long runs are broken first.
   - Each candidate pattern is then **screened by a test fill**, because random layouts with stacked long entries can be impossible with a single-word list.
6. **`.puz` / `.ipuz` export and import.**
   - The binary Across Lite format: header, solution, state, Latin-1 strings, CIB, overall and masked "ICHEATED" checksums. Imports verify the checksums.
   - Verified against the independent **puzpy** library.
   - ipuz v2 JSON export, and import that accepts both clue formats.
7. **Play mode.** Solve your own puzzle: the solution is hidden, check or reveal by cell, word or grid, with a timer, pause, wrong-letter slashes, revealed-cell flags and completion detection.
8. **Fill-quality analyzer.** Average and lowest word score, a score histogram, the weakest entries (click one to jump to it), average Scrabble value, pangram and missing letters, letter distribution, and shared stems (FIRE / CAMPFIRE, RACED / RACERS).

### Measured

- A standard 78-word 15×15 fills in about 30 ms at minimum score 40, and in a few seconds at 50.
- The brute-force oracle test agrees with the engine on 300 random tiny wordlists.
- The server runs race-clean under concurrent fills.

## Why this today

The ledger has a lot of puzzle *solvers* (Sudoku, Nonogram, Sokoban, Minesweeper, Rubik) but nothing that **constructs** puzzles, and nothing built on natural language.

Crossword fill is a real-world CSP with an unusual shape:

- Domains run to tens of thousands of words.
- Every cell is shared by exactly two variables.
- The goal is *quality*, not just satisfiability.

The engineering is genuinely interesting: bitset arc consistency, proofs of unfillability, and the diagnosis that tells a constructor *where* their grid is stuck. It also adds up to a tool people actually use. Constructors pay for software that does exactly this.

## Where a human could take this next

- **A better wordlist.** This one is built from word frequencies (wordfreq), so it has no multi-word phrases (ICECREAM, ONETIME…), which are essential for open themeless grids. It also scores fame rather than crossword quality. Loading a curated phrase list such as Spread the Wordlist through `-words` would immediately make 15×15 themelesses and 21×21s much easier to fill.
- **Smarter search for open grids.** Add conflict-directed backjumping or nogood learning, and fill multiple stacked long slots at once.
- **Theme tools.** Find theme-entry sets, place theme entries symmetrically and generate a grid around them, plus rebus squares and circled cells (which `.puz` supports through extension sections).
- **Clue assistance.** A clue database lookup, or an LLM drafting first-pass clues for the constructor to rewrite.
- **Collaboration.** Shared grids, comments, and a construction history.

## Layout

```
wordlist/  scored list loader, normaliser, bitset index, pattern match
grid/      model, numbering, rule checker, pattern generator
fill/      CSP autofill engine + candidate viability
analyze/   fill-quality report
puz/       .puz (with checksums) and ipuz codecs
server/    JSON API + embedded studio (server/static)
cmd/gridwright/  CLI
data/      words.dict (120,805 words, CC BY-SA 4.0 from wordfreq; see ATTRIBUTION.md)
tools/mkdict.py  regenerates words.dict
examples/  standard, seeded, stuck, broken and mini grids
tests/ui_e2e.js  Playwright end-to-end test of the studio
```
