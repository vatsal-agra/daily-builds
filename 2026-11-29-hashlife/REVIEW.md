# Adversarial review (phase 3)

Method: re-read every file as a hostile reviewer, then attacked the built binary with
chaotic soups, absurd inputs, and huge jumps. Each finding got a regression test
(`life/review_test.go`) and a fix. "Fresh run-through" = full `go test ./...` plus the CLI
smoke script, zero findings reproduce.

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| F1 | **High** | `FormatRLE` line wrapping looked at `s[cut]` instead of `s[cut-1]`, so it could end a line on a bare run count (`...2b2` / `o...`). Written files re-parsed with the wrong shape — silent data corruption on any pattern with rows longer than 70 chars. Confirmed: test failed on the old code with `line ends in a bare number`. | Break only where the preceding byte is not a digit. |
| F2 | Medium | Parser accepted `A`/`B`/`O` as alive/dead letters. In multi-state RLE `A`,`B` are *states 1,2*, so a Wireworld/Generations file would load as garbage Life instead of failing. | Only `b`, `.`, `o` accepted; everything else is a clear error. |
| F2b | Low | `x`/`y` cursor in the RLE body could overflow int64 via thousands of huge runs. | Guard: cursor > 2^40 → error. |
| F3 | **High** | No memory bound. A 300x300 soup advanced 2^24 gens grows the intern table without limit until the OOM-killer ends the process (and a future web server). | Node limit (default 4M) enforced inside `join` while stepping; overflow panics internally, is recovered, state is left untouched, returns `ErrMemory`. |
| F4 | Low | `Advance(2^61)` reported "universe too large", blaming space for a *time* problem. | Dedicated "generation count … beyond supported maximum" error. |
| F5 | Medium | Node table and memo cache were never reclaimed: long interactive sessions (web viewer) leak forever. | `GC()` (mark from root, drop memo); auto-run before a step once the table passes limit/4; also run after an `ErrMemory` abort. |

Checked and found OK: B0 rejection, empty universe, jump additivity, differential vs naive
over 6 rules x random soups, Set/Get at coordinates ±10^6, bbox memoization (an earlier
version of BBox was exponential on 10^11-cell patterns: caught while demoing `2^40` gun
runs — fixed in phase 2 before commit of phase 3), `render` with explicit/implicit window.

Not an issue but noted: `Cells()`/`-o` refuse patterns above 10M live cells with an
explanatory error rather than writing a gigantic file.

## Addendum (found during phase 5 verification)

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| F6 | Medium (test infra) | The naive oracle dropped live cells with zero neighbours, so rules containing `S0` (e.g. `B3/S012345678`) disagreed with Hashlife. Investigated both sides: Hashlife was right, the oracle was wrong. | Oracle now seeds isolated live cells into its count map; S0 rules are now differentially verified. |
| F7 | Low | Detector's "no repetition" message did not say it was bounded by a search limit. | Message now explains (growing, chaotic or period too long). |

Test expectations I got wrong while writing phase 5 (not product bugs): glider centring offset,
trailing dead cells omitted by RLE (`bo$` not `bob$`), and 2^58 generations being legitimately valid.
