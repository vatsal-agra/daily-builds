# Tricolor — PLAN

## Concept
**Tricolor** is a garbage-collector laboratory: a word-addressed managed heap with a tiny
mutator machine (registers + heap objects), and **five interchangeable collectors** behind one trait:

| id | collector | moves? | notes |
|----|-----------|--------|-------|
| `ms` | stop-the-world mark-sweep | no | best-fit free-space manager, coalescing, padding |
| `semi` | Cheney semispace copying | yes | forwarding pointers, breadth-first copy |
| `gen` | generational: copying nursery + mark-sweep old space | yes | write barrier + remembered set, promotion, major/minor |
| `inc-dijkstra` | incremental tri-colour, insertion barrier | no | allocate-black, root rescan at termination, incremental sweep |
| `inc-yuasa` | incremental tri-colour, deletion (snapshot) barrier | no | snapshot-at-the-beginning |
| `inc-none` | incremental, **no barrier** | no | deliberately unsound — exists so the tooling can prove it catches lost objects |

Everything runs on real simulated memory (`Vec<u64>` words, tagged values, object headers, forwarding
words, colour bits) — not on Rust `Rc`/`Box` graphs — so fragmentation, forwarding, headers and padding are real.

## Why it's interesting
GC bugs are the nastiest class of bugs (silent corruption, "works until the heap is under pressure").
The interesting engineering is the *verification story*: every collector is checked against a
no-GC **oracle** by differential fuzzing (the canonical reachable graph — BFS-numbered, address-independent —
must be identical after every program), a **heap verifier** walks raw memory after each cycle, and the
incremental collector has a **tri-colour invariant checker** that runs *between every mutator step*.
Removing a barrier makes the tools light up — mutation testing of the collectors themselves.

## Architecture
```
src/value.rs     tagged Value (null / i63 int / ref), header bit layout
src/space.rs     FreeSpace: best-fit BTreeMap/BTreeSet manager over word ranges, coalescing
src/gc.rs        Collector trait, Stats/Pause, Oom, shared marking helpers
src/marksweep.rs src/semispace.rs src/generational.rs src/incremental.rs
src/oracle.rs    NoGc reference collector (never frees)
src/prog.rs      mutator ops, script parser (`repeat`), interpreter, snapshot/digest
src/workloads.rs workload generators (lists, trees, ring, random-graph) + fuzz program generator
src/verify.rs    heap verifier + tricolour invariant checker
src/report.rs    text tables, HTML report (pause timeline SVG, heap-map strips)
src/main.rs      CLI: gen / run / bench / fuzz / demo
tests/           integration tests + differential fuzz
```
Mutator model: 8 registers (the root set, owned by the collector so moving GCs can update them),
ops `new/int/null/mov/set/seti/get/gc/repeat`. Field index is taken modulo the object's field count so
any random program is well-defined. The oracle is just another `Collector`, so one interpreter runs all.

## Features
Required (core):
1. **R1 Heap + mutator machine + oracle differential harness** — tagged words, headers, script language with loops,
   canonical snapshot + digest, no-GC oracle, run-everything-and-compare.
2. **R2 Mark-sweep + free-space manager + heap verifier** — best-fit, coalescing, split/pad, linear heap walk checks.
3. **R3 Copying collectors: Cheney semispace and generational** (nursery/old, write barrier, remembered set, promotion,
   pretenuring of large objects, major+minor cycles).
4. **R4 Incremental tri-colour collector** with Dijkstra insertion and Yuasa deletion barriers, allocate-black,
   incremental marking and sweeping interleaved with the mutator, plus the tri-colour invariant checker.

Stretch:
5. **S1 Differential fuzzer with bug injection** (mutation testing: no-barrier, skipped remset, …) that must find the bugs.
6. **S2 Benchmark + HTML report** — pause-time timeline SVG, throughput, max pause, heap-map strips for every collector.
7. **S3 Mark-compact (sliding, Lisp-2 style) collector** — sixth collector, eliminates fragmentation.
8. **S4 Workload generators** (list churn, binary trees, ring buffer, random graph) emitting plain script text.

Stack: Rust stable, zero dependencies, `cargo test` + bash `verify.sh`.
