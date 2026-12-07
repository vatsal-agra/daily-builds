# Minkowski — exact lattice reduction & cryptanalysis lab

Python 3 standard library only (no NumPy, no mpmath, no crypto libraries). Every algorithm works in exact
big-integer / `Fraction` arithmetic, and every headline result is re-checked by an independent verifier.

```
python3 -m minkowski reduce -m "1 1 1;-1 0 2;3 5 6"       # LLL + certificate
python3 -m minkowski svp -m "201 37;1648 297"              # exact shortest vector
python3 -m minkowski cvp -m "201 37;1648 297" -t "67 103"  # exact closest vector
python3 -m minkowski knapsack -n 40                        # break Merkle-Hellman, no private key
python3 -m minkowski coppersmith partial-factor            # factor N from half of p's bits
python3 -m minkowski coppersmith stereotyped --bits 384    # RSA e=3 with known message prefix
python3 -m minkowski minpoly "sqrt(2)+sqrt(3)"             # -> x^4 - 10*x^2 + 1
python3 -m minkowski report --out report.html              # live HTML report (light/dark)
./demo.sh                                                  # 16 CLI checks + 38 unit tests
```
Needs Python ≥ 3.9. Tests: `python3 -m unittest discover -s tests` (~25 s).

## What it is
Lattices — integer combinations of basis vectors — are the geometry behind a surprising amount of cryptanalysis and
number theory. Minkowski builds the stack from the ground up: a reduction algorithm, an exact search engine on top of
it, and three applications that turn "find a short vector" into broken cryptosystems and discovered equations.

## Features
**Required**
1. **Integral LLL** (Cohen Alg. 2.6.7): fraction-free, tracks the unimodular transform, any δ ∈ (¼, 1], rectangular
   bases. An *independent* certifier re-derives `U·B = R`, `det U = ±1`, size-reduction and Lovász in `Fraction`s;
   it is tested to fail on tampered output. Plus Hermite normal form with its own checker.
2. **Exact SVP / CVP** by Schnorr–Euchner enumeration in rational arithmetic (provably shortest/closest), Babai
   nearest-plane, coefficients reported in the *original* basis, node caps with clean errors. Verified against brute force.
3. **Knapsack cryptanalysis**: Merkle–Hellman keygen/encrypt/decrypt and the CJLOSS lattice attack that recovers
   plaintexts from the public key alone (6/6 up to n=56, density ≈ 0.87). Spurious shorter relations are handled by exact
   ball enumeration. Generic subset-sum solver, cross-checked against meet-in-the-middle; honest `None` when it can't.
4. **Coppersmith small roots** (Howgrave-Graham lattice, mod N and mod an unknown divisor): RSA stereotyped
   messages (e = 2, 3) and factoring N from the top half of p, with exact big-integer root extraction.

**Stretch**
5. **Minimal polynomials / integer relations** from an arbitrary-precision expression evaluator (`sqrt cbrt root exp ln
   sin cos pi e phi`), re-verified at double precision; π and e correctly yield nothing. Finds the degree-8
   `x^8 - 60x^6 + 782x^4 - 3180x^2 + 3481` for `sqrt(3)+sqrt(5)+sqrt(7)`.
6. **BKZ-β** built on the exact enumerator (unimodular insertion of the block-SVP vector), checked to stay in the same lattice.
7. **HTML report** with live experiments, 2-D basis picture, Gram–Schmidt profiles, attack tables; light/dark/phone checked.

**Secondary:** full CLI with validated inputs and clean errors (no tracebacks), `REVIEW.md` with 16 findings.

## Layout
`minkowski/{lll,enum,linalg,knapsack,coppersmith,polyroots,minpoly,numtheory,report,cli}.py` (~1,700 lines) ·
`tests/` (~350 lines, 38 tests) · `PLAN.md` · `REVIEW.md` · `demo.sh`.

## Honest limits
Pure Python: LLL is fine to dimension ~60 with moderate entries; exact enumeration/BKZ to ~25–30 dimensions;
Coppersmith to lattice dimension ~48 (e.g. 512-bit N, e=3, 128 unknown bits takes seconds, not milliseconds).
Knapsack at n ≥ 64 can exceed the enumeration cap and report failure. `minpoly` output is numerical evidence, not a proof.

## Why I chose this today
The repo had Datalog, SAT, SMT, TLS, codecs, solvers — but nothing from the geometry of numbers. LLL is one algorithm
that quietly powers a dozen unrelated attacks; building it exactly, certifying it, and then *using* it three ways was
the most satisfying scope I could finish completely. Two of the best moments were bugs the tests exposed: the answer
hiding behind shorter spurious vectors, and `decimal`'s default 28-digit context silently rounding the lattice.

## Where a human could take this next
- Floating-point (L²/fplll-style) LLL and pruned/extreme-pruning enumeration or sieving for much higher dimension.
- Bivariate Coppersmith (Boneh–Durfee, small private exponent) and multivariate lattices.
- LWE / NTRU toy-parameter attacks (primal uSVP embedding), and a lattice-based signature to break.
- Port the inner loops to Rust/C for 100× speed; an interactive 3-D basis-reduction visualiser.
