# Inferno — a Datalog engine from scratch (Rust, zero dependencies)

Inferno evaluates **Datalog**: you write facts and Horn rules, it computes *every* fact that follows —
recursively, set-at-a-time, and with a guarantee of termination. It is the repo's first
deductive-database / logic-programming build, in the family of Souffle, CodeQL and Datomic's query engine.

```prolog
parent(alice, bob). parent(bob, dave). parent(dave, hugo).
ancestor(X, Y) :- parent(X, Y).
ancestor(X, Z) :- parent(X, Y), ancestor(Y, Z).
?- ancestor(alice, X).
```
```
$ inferno explain family.dl 'ancestor(alice, dave)'
ancestor(alice, dave)   [rule 1, round 2]
│  via  ancestor(X, Z) :- parent(X, Y), ancestor(Y, Z).
├─ parent(alice, bob)   [fact]
└─ ancestor(bob, dave)   [rule 0, round 1]
   │  via  ancestor(X, Y) :- parent(X, Y).
   └─ parent(bob, dave)   [fact]
```

## Run it
```
cargo build --release            # no dependencies; Rust 2021
./target/release/inferno run examples/family.dl --stats
./target/release/inferno query   examples/family.dl 'ancestor(X, hugo)'
./target/release/inferno explain examples/policy.dl 'allowed(alice, prod, deploy)'
./target/release/inferno whynot  examples/policy.dl 'allowed(dave, repo, write)'
./target/release/inferno magic   examples/samegen.dl 'sg(l, X)' --show
./target/release/inferno plan    examples/family.dl      # strata + join plans
./target/release/inferno check   examples/network.dl     # parse + safety + stratification
./target/release/inferno bench                           # naive vs semi-naive vs magic sets
./target/release/inferno fuzz --cases 500                # differential fuzzing
./target/release/inferno repl [file.dl]                  # interactive
cargo test --release && ./demo.sh                        # 39 tests + 14-check end-to-end demo
```
Options: `--naive`, `--no-prov` (skip provenance, less memory), `--max-tuples N` (default 1 000 000), `--stats`, `--all`.

## Language
| Construct | Example |
|---|---|
| fact / rule / query | `e(a, b).` · `t(X,Z) :- t(X,Y), e(Y,Z).` · `?- t(a, X).` |
| symbols, strings, integers | `bob`, `"hello world"` (same as a symbol if it spells one), `-3` (i64) |
| negation (stratified) | `unreachable(X) :- node(X), not reach(X).` |
| comparison | `X != Y`, `<`, `<=`, `>`, `>=`, `=` (symbols sort by text; every integer sorts before every symbol) |
| arithmetic | `N = M + 1`, `*`, `/` (truncating), `mod` (Euclidean), unary `-`; bindable anywhere, head args may be expressions |
| aggregates in heads | `total(R, sum(T)) :- revenue(R, _, T).` — `count`, `sum`, `min`, `max`; group = the other head args |
| wildcard / comments | `_`, `% to end of line` |

Aggregates range over the **distinct body solutions** (all variables, wildcards included — Souffle-style), so
`count(X)` over `p(X, _)` counts rows; project first (`q(X) :- p(X, _).`) to count distinct values. A group with no
solutions produces no tuple. There are no nested terms/functors (that is what keeps it Datalog and terminating).

## Features
1. **Parser with positioned diagnostics** — caret-rendered errors, long-line windowing, nesting limit, arity-keyed
   predicates (`p/1` ≠ `p/2`), singleton-variable lint, typo hints for undefined query predicates.
2. **Range-restriction (safety) analysis** — a greedy scheduler orders literals so every variable is bound before use
   (assignment chains like `Z = Y*10, Y = X+1` work in any written order); unsafe rules are rejected with the variable named.
3. **Semi-naive bottom-up engine** — per-(rule, Δ-literal) join plans, lazily-maintained hash indexes per bound-column
   mask, partition-point delta windows into indexes, SCC-by-SCC evaluation, non-linear recursion handled by multiple
   delta variants, derivation limit for runaway arithmetic recursion.
4. **Stratified negation & aggregation** — Tarjan SCCs on the predicate dependency graph; a strict edge inside an SCC is
   rejected with the offending cycle (`p/1 --not/aggregate--> q/1 --> r/1 …`).
5. **Provenance** — every derived tuple records rule + full variable binding + round; `explain` prints the proof tree
   (shared sub-proofs are printed once, negation and comparisons shown as checked facts).
6. **Aggregates** — `count/sum/min/max` with grouping, overflow-checked, feeding later strata.
7. **Magic sets** — adornment propagation with left-to-right SIPS (using the same planner ordering), magic predicates,
   guarded rules, seed fact; auto-refuses programs with negation/aggregation in the reachable slice.
   `inferno magic` evaluates both ways and **verifies the answers are identical**.
8. **`whynot`** — for a missing fact, per rule: unifies the head, searches for the deepest partial proof, and names the
   blocking literal (`no fact matches parent(c, a)`, `not deny(c) fails because that fact IS derivable`, `X != Y is false here (b != b)`).
9. **Naive evaluator + differential fuzzer** — the same plans without deltas serve as an oracle; `fuzz` generates random
   safe/stratified/terminating programs and checks naive ≡ semi-naive ≡ no-provenance ≡ magic.
10. **REPL, benchmark harness, `plan` viewer** (`scan Δ`, `index on col …`, `filter`, `assign`).

## Numbers (release build, this container)
| workload | strategy | ms | tuples derived |
|---|---|---:|---:|
| transitive closure, chain(100) | naive | 33 | 5 050 |
| | semi-naive | 1.5 | 5 050 |
| | magic `tc(0,X)` | 0.2 | 100 |
| same-generation, binary tree (1 023 nodes) | semi-naive (all pairs) | 213 | 349 525 |
| | magic `sg(700,X)` | 3.1 | 1 032 |
| reach, random graph (1 200 v, subcritical) | semi-naive | 2.0 | 4 256 |
| | magic `reach(0,X)` | 0.8 | 18 |

A 1 200-node chain (720 600 closure tuples, with full provenance) evaluates in ~0.35 s.

## Verification
`cargo test --release` — 39 tests, all green: closure vs a Floyd–Warshall oracle across 3 rule shapes × naive/semi-naive on
25 random graphs; complement-via-negation vs oracle; aggregates vs a Rust `BTreeMap` oracle; exact tuple counts; every derived
fact in 300 random programs re-validated by an *independent* proof checker (head matches env, premises exist in a strictly
earlier round, negated facts absent, comparisons hold); 600 random programs × 4 evaluators (+ ~900 magic-set query checks);
`whynot` cross-checked against evaluation on 500+ candidate facts; CLI golden/exit-code tests; a REPL session.
Mutation checks: making negation ignore absence and removing the magic guard were both caught by the suite. `REVIEW.md` records the
adversarial pass (10 findings, all fixed).

## Why I built this today
The ledger is full of engines for *procedural* problems (compilers, codecs, physics, SAT) but had no logic-programming or
query-evaluation build, and Datalog is the cleanest place to see three classical evaluation strategies — naive, semi-naive, magic
sets — computing the *same* answers with wildly different work. That makes correctness checkable by construction
(three evaluators, one oracle) and the performance story honest and measurable.

## Where a human could take this next
- **Incremental maintenance** (DRed / counting) so adding or retracting a fact updates the fixpoint instead of recomputing it.
- **Magic sets for stratified programs** (supplementary magic + negation-aware adornment) and **subsumptive tabling**.
- **Lattice aggregation in recursion** (`min` inside the fixpoint → shortest paths without a hop bound), à la Flix/Datafrog.
- **Parallel evaluation**: rounds are embarrassingly parallel across delta plans; partition indexes by key hash.
- **Compact storage**: interned columnar tuples, B-tree/trie indexes, worst-case-optimal (leapfrog) joins for cyclic queries.
- **Typed declarations, `.input`/`.output` CSV I/O**, a web explorer for proof trees, and a Souffle/CodeQL-compatible front end.

## Layout
`src/parser.rs` lexer+parser · `src/analyze.rs` safety, scheduling, SCCs, lints · `src/engine.rs` relations, plans, executor, fixpoints, aggregates ·
`src/explain.rs` proof trees + whynot · `src/magic.rs` rewriting · `src/fuzz.rs` generator + differential harness · `src/main.rs` CLI/REPL/bench ·
`tests/integration.rs` · `examples/` · `demo.sh` · `PLAN.md` · `REVIEW.md`.
