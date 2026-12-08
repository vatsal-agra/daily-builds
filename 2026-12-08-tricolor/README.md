# Tricolor — a garbage-collector laboratory

A from-scratch **GC lab in Rust (zero dependencies)**: a word-addressed managed heap, a tiny mutator machine,
and **six interchangeable collectors**, all verified against a no-GC oracle by differential fuzzing, a raw-memory
heap verifier, and a live tri-colour invariant checker. Deliberately broken collectors prove the checkers work.

| id | collector |
|----|-----------|
| `ms` | stop-the-world mark-sweep, best-fit coalescing free-space manager |
| `semi` | Cheney semispace copying |
| `mc` | sliding Lisp-2 mark-compact |
| `gen` | generational: copying nursery + mark-sweep old space, write barrier, remembered set, pretenuring |
| `inc-dijkstra` | incremental tri-colour, insertion barrier, allocate-black, incremental sweep |
| `inc-yuasa` | incremental tri-colour, deletion (snapshot-at-beginning) barrier |
| `inc-none`, `gen-noremset`, `ms-keepmarks` | **intentionally broken** (mutation-test targets) |

## Run it
```
cargo build --release
./verify.sh                                              # 28 end-to-end checks + cargo tests → ALL GREEN
B=target/release/tricolor
$B run -w lists -n 300 --verify 500                      # every collector vs oracle
$B demo                                                  # directed bug scenarios: broken collectors get caught
$B fuzz --seeds 200 --stress                             # differential fuzzing
$B fuzz --inject                                         # mutation test of the fuzzer itself
$B bench -n 3000 --html report.html                      # timings, pause timeline, heap-occupancy strips
$B gen trees -n 50 > t.gc && $B run t.gc --gc gen        # workloads are plain scripts
```
`examples/report.html` is a sample report. Script language: `new rD n`, `int rD k`, `null rD`, `mov rD rS`,
`set rO[i] rS`, `seti rO[i] k`, `get rD rO[i]`, `gc`, `repeat N { … }` (8 registers = the root set; field index is
taken modulo the object's size so any program is well-defined).

## Features
1. Simulated memory (tagged `u64` words, headers with colour/forwarding/pad bits) + mutator machine + script parser/printer.
2. Oracle (`NoGc`) and address-independent canonical snapshot/digest; lockstep differential runs with per-op comparison.
3. Mark-sweep with best-fit coalescing free space; linear heap-walk verifier cross-checking free-list bookkeeping.
4. Cheney semispace; sliding mark-compact (3-pass, forwarding in header bits).
5. Generational GC: nursery, promotion into one carved block, remembered set, emergency mark-sweep path, pretenuring, major/minor.
6. Incremental tri-colour: Dijkstra & Yuasa barriers, quota-paced marking and sweeping, strong/weak invariant checker run between ops.
7. Fuzzer with idiom-biased program generator, `--stress`, `--quota/--trigger` knobs, bug injection with detection scores.
8. Benchmarks + self-contained HTML report (log-scale pause chart, pause timeline, heap strips, light/dark).
9. Four workload generators; op budget, int-range and heap-size guards; line-numbered script errors.

## Why this today
No GC had appeared in the repo's history, and GC correctness is the purest case of "how do you know it's right?":
the interesting part is the verification apparatus, not just the collectors.

## Findings worth knowing
See `REVIEW.md` (10 issues, e.g. a verifier false positive, a fuzzer that couldn't find a barrier-less collector, quadratic sizing).
Limitations: Dijkstra's termination root rescan is a stop-the-world pause; generational promotes on first survival;
free-list bookkeeping lives in Rust maps beside the FREE headers; wall-clock pauses include timer overhead — use the "work" columns for comparison.

## Where a human could take this next
Survivor spaces/aging; concurrent (threaded) marking with real atomics; card marking instead of a remembered set;
parallel copying; region-based (G1-style) collection; a typed object layout with finalizers/weak refs; compiling a small
language onto the machine; shrinking failing fuzz programs automatically (delta debugging).
