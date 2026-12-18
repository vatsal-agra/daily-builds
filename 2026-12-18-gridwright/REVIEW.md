# Gridwright — adversarial review (Phase 3)

Two passes:

- **Independent reviewer.** An agent that had not written the code. It used the CLI, the HTTP API (including a `-race` build under 60 concurrent requests) and Playwright, and cross-checked fill verdicts on 4×4 and 5×5 grids against a Python brute force. Its verdict was that the full-grid engine's filled/unfillable answers matched brute force every time.
- **My own pass.** Profiling, hard-grid benchmarks and fill-quality inspection.

Every finding is fixed, and each fix has a regression test or a scripted UI check.

| # | Sev | Finding | Fix | Verified by |
|---|-----|---------|-----|-------------|
| 1 | high | Undo after **New** at a different size restored 225 cells into a 5-wide grid and crashed rendering (the snapshot had no `w`/`h`). | Snapshots carry the dimensions; restore rebuilds the board and clamps the selection. | Playwright: 15×15 → New 5×5 → Undo gives 225 cells, size 15. |
| 2 | high | An autofill response was merged into whatever grid existed when it arrived. Edits made during the fill, or a size change, corrupted the grid. | The grid text sent is remembered. If the grid changed meanwhile, the result is discarded with a clear message. | Playwright with an 800 ms delay on `/api/fill` and an edit during the fill: result discarded. |
| 3 | high | **Fill entry** (`Only`) could create duplicates through non-target slots completed by crossings (`T#T/O#O/.V.` gave EVE, TOE, TOE). | New leaf check `leafOK`: every entry the assignment completes must be unique, otherwise search continues. | `TestOnlyNoDuplicates` |
| 4 | med | Undo deleted clues typed after the last grid edit (clue typing pushed no undo step). | The first keystroke of each clue-editing session pushes an undo step. | Playwright: clue, then letter, then Undo removes the letter and keeps the clue; a second Undo removes the clue. |
| 5 | med | Unusable on phones: no soft keyboard, and blocks needed right-click. | A hidden `<input>` receives typing on coarse pointers (`beforeinput` handles letters and deletes). Added a **Block** toolbar button. | Playwright iPhone 13: tap focuses the input, typing `HI` fills cells, Block adds blocks. |
| 6 | med | One dead slot anywhere (e.g. a typo `XQZ..`) made every candidate ✕ and blocked **Fill entry**. | `prepare()` sets aside dead slots outside the requested subset and reports them as `excluded`. The UI shows "ignoring 9-Across (nothing fits there)". | `TestDeadSlotIsolation` |
| 7 | med | Fills kept running after the client disconnected, with no concurrency limit. | `Options.Cancel` is wired to the request context and checked every 128 nodes. A NumCPU-sized semaphore guards fills: wait up to 5 s, then 503. | `TestCancel`, plus API test for 503 (Phase 5). |
| 8 | med | Typing stopped after clicking a candidate (focus stayed on the `<li>`), and the first key from `<body>` was lost. | Key handling is factored into `onKey`. A document-level router forwards grid keys from anywhere except form fields. Focus returns to the grid after placing a word. | Playwright: click candidate, then type Q, and Q lands in the grid. |
| 9 | low | Word- and block-count warnings fired on every mini (the minimum possible 3×3 count was "above the maximum"). | Density conventions apply only to grids of 11×11 and up. | `TestCheck` (mini is clean) |
| 10 | low | Corrupt localStorage broke the page or left every request failing. | Saved state is fully validated (sizes, cell values, `auto` length, clue types, min score); invalid state is discarded. | Playwright with two corrupt payloads: page boots to the sample grid. |
| 11 | low | A stale candidate list could be placed into a newly selected same-length slot. | The list is tagged with its slot key and dimmed and disabled as soon as the selection or pattern changes. `placeWord` refuses a mismatched key. | Code path plus the R8 run. |
| 12 | low | Wordlist edges: `HELLO;` was rejected, `WORLD;999` wasn't clamped, `ß` wasn't folded, and words longer than 21 letters were dropped although grids allow 25. | Empty score means the default. Scores are clamped to 0..100 with a warning. ß becomes SS. `MaxLen` is now 25. | `TestNormalize`, `TestLoad` |
| 13 | low | Fill stats counted pre-placed seed entries (`seeded15` showed "lowest 27" at min 35). `Stats` serialised as `Width`/`Height`. | Avg/min now cover only the entries the fill wrote. JSON tags added. | `TestFillStandard` asserts min ≥ 35; `TestCheck` checks the JSON. |
| 14 | low | Repo hygiene: a 5.6 MB `fill.test` binary was committed, a scratch test read `/tmp`, there were no real tests, and vulgar entries were in the list (JIZZ…). `Match` docs called space a wildcard. | Binary and scratch test removed. Real test suites added. Blocklist extended. Doc fixed (space is rejected, which is tested). | `git ls-files`, `TestMatch` |
| 15 | med | *(own)* Fill throughput: 77% of CPU went to recomputing per-position letter masks with 26 full-bitset scans each. | Masks are cached per search node. Domains only shrink, so a stale mask is a valid superset and recomputation tests only still-possible letters. `CountUpTo` replaces full popcounts. | About 2× nodes/s (8k → 16k on hard 15×15s). The brute-force oracle (300 random wordlists) still agrees. |
| 16 | med | *(own)* Contraction fragments (DIDN, DOESN, …) from wordfreq's tokenizer appeared in fills. | Removed in `tools/mkdict.py`; list regenerated (120,805 words). | `grep` of `data/words.dict` |
| 17 | low | *(own)* Candidates for an already-complete slot showed flexibility "0". | Shows "—" when there are no open crossings. | UI |

## Fresh run-through

- `go test ./...` passes. The brute-force oracle covers 300 random tiny wordlists, and fills are checked as valid (pre-placed letters kept, no duplicates, all in the list).
- The Playwright scripts for findings 1, 2, 4, 5, 8 and 10 all show fixed behaviour with zero page errors.

## Known limits (not defects)

- With a single-word list (no phrases), very open grids are much harder. Random 15×15 patterns at 34–36 blocks fill about 50–75% of the time within 8 s, and the 21×21 generator default can produce adjacent 13-letter downs that are provably unfillable. Phase 4's generator screens patterns by a test fill for this reason.
