# Inferno — PLAN

## Concept
**Inferno** is a from-scratch **Datalog engine** in Rust (zero dependencies): a logic-programming
language where a program is a set of facts and Horn rules, and running it means computing *every*
fact that follows. It is the repo's first deductive-database / logic-programming build, and the
engine family behind Souffle, Datomic's query language, CodeQL and Doop-style static analyses.

## Why it's interesting
- Datalog is the sweet spot between SQL and Prolog: recursive, declarative, and *guaranteed to
  terminate* (without arithmetic in recursion), so the interesting problem is purely evaluation
  strategy.
- The classic algorithms are all here and all checkable against each other: naive fixpoint,
  **semi-naive** (delta) evaluation, **stratification** for negation/aggregation, and **magic-sets**
  goal-directed rewriting. Three independent evaluators give a built-in differential oracle.
- Every derived fact carries **provenance**: ask `explain path(a,d)` and get the real proof tree
  (rule, variable bindings, premises); ask `whynot path(d,a)` and get the exact literal that blocks
  every candidate rule.

## Architecture
```
 source ──lexer/parser──▶ Program (interned symbols, preds keyed by name/arity, rules, facts, queries)
                              │
              analyze: safety (range restriction, literal scheduling) ─ dependency graph
                       ─ Tarjan SCCs ─ stratification check (negation/aggregation cycles rejected)
                              │
                plan: per (rule, delta-literal) greedy join order, bound-column masks, step list
                              │
 engine: relations = dedup'd tuple vecs + lazily-maintained hash indexes per (pred, bound mask)
         SCC-by-SCC: base round, then semi-naive delta rounds until fixpoint; provenance recorded
         at first derivation (rule, env, premise ids, round)
                              │
   magic: adorned-program + magic-predicate rewrite for a bound query  ─┐
   naive: oracle evaluator (same plans, no deltas)  ───────────────────┴▶ differential tests
   explain / whynot ▶ proof trees / blocking-literal reports
   CLI: run | query | explain | whynot | plan | check | bench | repl
```

## Features
| # | Feature | Tier |
|---|---------|------|
| 1 | Parser with positioned, caret-rendered diagnostics; arity-keyed predicates; range-restriction (safety) analysis | **required** |
| 2 | Semi-naive bottom-up engine: hash-indexed joins, greedy join planner, arithmetic + comparison builtins (`X = A+1`, `<`, `mod`...), derivation limit | **required** |
| 3 | Stratified negation: SCC dependency analysis, unstratifiable programs rejected with the offending cycle | **required** |
| 4 | Provenance: `explain` prints real proof trees (rule, bindings, premises, derivation round) | **required** |
| 5 | Aggregates in rule heads: `count / sum / min / max` with grouping, stratified like negation | stretch |
| 6 | Magic-sets rewrite: goal-directed evaluation of bound queries, verified equal to bottom-up and instrumented to show tuples saved | stretch |
| 7 | `whynot`: explains why a fact is NOT derivable, per rule, naming the first blocking literal | stretch |
| 8 | Naive-vs-semi-naive-vs-magic benchmark + differential fuzzer; interactive REPL | stretch |

## Definition of done
All gates in the daily-build brief: tests green (incl. differential: naive ≡ semi-naive ≡ magic on
random programs), review findings fixed, README + ledger shipped.
