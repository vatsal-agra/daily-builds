# REVIEW — adversarial pass (Phase 3)

I attacked the Phase 2 build with hostile inputs (`/tmp` corpus: duplicate-binding queries, non-terminating
arithmetic recursion, zero-arity predicates, assignment chains, circular assignments, 200 000-deep parentheses,
missing dots, unterminated strings, overflow, divide-by-zero, typo'd predicates) plus a scale test
(1 200-node chain = 720 k closure tuples; a random 3 000-node non-linear closure).

| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| 1 | bug | `?- parent(X, _).` printed `X = a` **twice**: answer rows were a bag, so wildcards leaked multiplicity into answers (and into `explain`, which explained the same binding repeatedly). | `query()` now returns a deduplicated set. |
| 2 | crash | A 200 000-deep parenthesised expression **overflowed the stack** (recursive-descent without a depth bound) and aborted the process with no diagnostic. | Expression nesting limited to 200 for parentheses and unary minus; clean positioned error. |
| 3 | UX | The diagnostic for that input echoed the whole 400 KB source line to the terminal. | `Diag::render` windows long lines (~100 chars) around the caret with `…` markers. |
| 4 | UX | A query on an unknown predicate (`?- pp(X).` when `p/1` exists) silently answered "0 answers" — typos look like logic. | Warning `pp/1 has no facts and no rules (did you mean …?)`, also suggests same-name/different-arity predicates. |
| 5 | UX | Runtime errors (`division by zero`, overflow, type errors) named no rule, leaving the user to hunt. | Errors now append `while evaluating rule N (line L): <rule text>`. |
| 6 | UX | "end of input" parse errors pointed at a phantom empty line after the final newline. | EOF token takes the position of the last real token. |
| 7 | perf/stats | A non-recursive SCC ran one extra empty semi-naive round (inflating `rounds`, wasting a plan-setup pass). | Loop exits right after the base round when the SCC has no recursive literal. |
| 8 | safety | Default derivation limit of 5 M tuples with per-tuple provenance (boxed env) would exhaust memory before tripping on runaway `n(X) :- n(Y), X = Y+1`. | Default lowered to 1 M (`--max-tuples` to raise); verified the runaway case now stops quickly with an explanatory error. |
| 9 | UX | `explain` trees printed the `via` line under the wrong indentation guide, so connectors looked detached from their parent. | `via` lines now sit on the tree's vertical guide. |
| 10 | doc | Aggregate semantics (distinct body *bindings*, wildcards included) were undocumented and surprising for `count(X)` over `p(X, _)`. | Documented explicitly in README (Souffle-style; use a projection predicate to count distinct values). |

Checked and found **correct** (no change): assignment chains (`X = Y, Y = 3`), circular assignment correctly rejected
as unsafe, zero-arity predicates, negative literals and unary minus, symbol/string unification (`"abc"` ≡ `abc`),
integer overflow detection, mixed Int/Symbol ordering, non-linear recursion (`tc :- tc, tc`) delta variants,
stratification error path for self-negation (`win :- move, not win`).

**Known limits kept (documented, not bugs):** no nested terms/functions (pure Datalog), integers are `i64`
only, and a recursive program that mints new numbers can legitimately be infinite (limit guard catches it).

Fresh run-through of the hostile corpus after the fixes: none of the findings above reproduce.
