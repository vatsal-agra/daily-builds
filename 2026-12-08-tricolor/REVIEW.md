# REVIEW — adversarial pass on Tricolor (Phase 3)

I attacked the Phase-2 build as a hostile reviewer: ran every collector on abusive inputs, tried to make
the *checking tools themselves* lie (false positives and false negatives), and profiled for lazy shortcuts.
Every item below was reproduced, fixed, and pinned by a regression test (`tests/review.rs`) or an
`examples/` script exercised by `verify.sh`.

| # | Severity | Finding | Reproduction | Fix |
|---|----------|---------|--------------|-----|
| 1 | high | **Verifier false positive.** During the incremental *sweep* phase, garbage objects ahead of the sweeper legitimately point at already-freed neighbours; the verifier reported "dangling reference" on a perfectly correct `inc-dijkstra` run (`lists` workload, op 2134). | `run -w lists -n 40 --verify 97` | `verify_regions` takes a `skip_fields` predicate; the incremental collector skips WHITE objects ahead of the sweep pointer (they are doomed by definition). |
| 2 | high | **The fuzzer could not find the planted bug.** `inc-none` (no barrier at all) passed 300 random programs with 0 failures — the safety net was decorative. Lost-object bugs need a long mark phase, a long chain and a pointer *moved* from an unscanned object into a scanned one; uniform random ops almost never do that. | `fuzz --gc inc-none --quota 1 --len 3000 --seeds 300` → 0 failures | Generator now emits *idioms* (cons-chains, load/store/erase pointer moves); collectors accept `--quota/--trigger` so cycles are always in flight; plus a deterministic directed program (`examples/hide-the-pointer.gc`) that loses the object every time without a barrier. Detection went 0/300 → 9/300 random, 1/1 directed. |
| 3 | high | **Quadratic oracle sizing.** `oracle_peak` did a full BFS of the live set every 8 ops: `lists -n 20000` ran >2 min before the first collector started. | `run -w lists -n 20000` | Adaptive sampling interval (`max(8, live/64)`) with a growth pad (`interval × largest object`), still a sound upper bound. |
| 4 | medium | **Quadratic oracle comparison cadence.** Default compare-every-1000-ops cost ~30 s on a 3.5M-op run (full canonical snapshot each time). | same run | Default is now `ops/50` (≥1000), computed statically with a saturating op counter; the final state is *always* compared. 83 s → 3.5 s for 5 collectors. |
| 5 | medium | **`FreeSpace::free` re-zeroed the whole merged block on every free**, making sweep O(n²) when a big free block keeps absorbing small corpses. | code read + profile | Scrub only the released range (plus the absorbed neighbour's header word). |
| 6 | medium | **Silent integer truncation.** `int r0 4611686018427387904` is accepted, then loses its top bit in the 63-bit tag, so the *program* meant something different from what ran. | script `int r0 4611686018427387904` | Parser rejects integers outside ±2^62 with a line-numbered error. |
| 7 | medium | **Runaway program hangs the tool** (`repeat 1000000000000 { … }`), including inside the oracle pre-pass. | `run b.gc` never returns | `--max-ops` budget enforced by the interpreter and the sizing pre-pass; loop iterations are counted so an empty body cannot spin forever (the sizing pre-pass originally ticked only on ops, so `repeat 1000000000000 { }` hung it even with a budget — found by the regression test itself, fixed with iteration ticks). Clean error message. |
| 8 | medium | **`--heap 10000000000` aborts with an allocator panic** (backtrace to the user). | `run -w lists --heap 10000000000` | Hard limit (2 GiB) with a readable error. |
| 9 | low | Generational `verify` used `Vec::contains` per old object (quadratic on big remembered sets). | code read | `HashSet`. |
| 10 | low | No test proved that the checkers **catch** broken collectors, only that correct ones pass. | — | Three injected-bug collectors (`inc-none`, `gen-noremset`, `ms-keepmarks`) + tests asserting each is *detected* (verifier invariant, tri-colour checker, or oracle mismatch). |

## Things I attacked that held up
* Tiny heaps (64–760 words, 120 seeds × 4 collectors, verify + compare after every op): every failure is a clean
  `out of memory`; never a panic, corruption, or divergence before OOM (`tiny_heaps_oom_cleanly_never_corrupt`).
* `--stress` (collect before *every* allocation) differential fuzz: 0 divergences across all collectors.
* Malformed scripts: unknown ops, bad registers (`r9`), missing `}`/stray `}`, wrong arity — all give line-numbered errors.
* Objects bigger than the nursery are pretenured; objects bigger than a semispace give a clean OOM.
* Generational promotion with a fragmented old space: the emergency mark-sweep path is exercised by tiny-heap sweeps.

## Known limitations (documented, not bugs)
* Dijkstra's termination root-rescan is a stop-the-world pause proportional to what the rescan newly shades;
  the pause-time report shows it as the largest incremental pause.
* The generational collector promotes on first survival (no survivor spaces / aging).
* Free-list bookkeeping lives in Rust maps next to the heap words (FREE headers are still written and cross-checked).
