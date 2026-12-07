# Minkowski — a lattice-reduction & lattice-cryptanalysis lab

## Concept
Lattices are the hidden engine behind a startling amount of mathematics: LLL breaks
knapsack cryptosystems, finds small roots of polynomial congruences (Coppersmith),
recovers minimal polynomials of algebraic numbers, and underpins post-quantum crypto.
Minkowski builds the whole stack from scratch in pure Python (stdlib only, exact
big-integer arithmetic): reduction, certification, exact enumeration, and three real
attacks that *use* the reduction.

## Why interesting
- The repo has no lattice / geometry-of-numbers build (no LLL, no Coppersmith, no integer relations).
- It is "certified": every reduced basis is re-checked by an independent rational-arithmetic
  checker (unimodular transform, size-reduction, Lovász), the same trust pattern as other builds here.
- Attacks are real: Merkle–Hellman keys are broken without the private key; RSA factors are
  recovered from half their bits; `sqrt(2)+sqrt(3)` is turned into `x^4 - 10x^2 + 1`.

## Architecture
```
minkowski/
  linalg.py      exact integer/Fraction linear algebra: dot, Bareiss det, Gram-Schmidt, HNF
  lll.py         integral LLL (Cohen Alg. 2.6.7) with unimodular transform + independent certifier
  enum.py        Schnorr-Euchner exact enumeration: SVP, CVP, Babai; BKZ built on top
  numtheory.py   Miller-Rabin, prime generation, egcd, modinv, isqrt
  knapsack.py    Merkle-Hellman keygen/encrypt + CJLOSS lattice attack + generic subset-sum
  polyroots.py   exact integer-root finder for big-coefficient polynomials
  coppersmith.py Howgrave-Graham/Coppersmith small roots mod N and mod divisor b|N
  minpoly.py     arbitrary-precision expression evaluator + LLL integer-relation finder
  report.py      self-contained HTML report (inline SVG, light/dark)
  cli.py         `python -m minkowski ...`
tests/           unittest suite incl. differential/brute-force oracles
```

## Features
| # | Feature | Status |
|---|---------|--------|
| 1 | Integral LLL with unimodular transform, delta parameter, **independent certificate checker**, HNF | **required** |
| 2 | Exact SVP / CVP by Schnorr–Euchner enumeration (+ Babai nearest plane), brute-force verified | **required** |
| 3 | Knapsack cryptanalysis: Merkle–Hellman keygen + CJLOSS attack + generic subset-sum, density report incl. honest failure above the density bound | **required** |
| 4 | Coppersmith small roots: stereotyped-message RSA and partial-factor recovery, exact integer root extraction | **required** |
| 5 | Minimal polynomial / integer-relation finder with arbitrary-precision expression evaluator, verified at doubled precision | stretch |
| 6 | BKZ-β reduction on top of exact enumeration, with quality comparison vs LLL | stretch |
| 7 | Self-contained HTML report: 2-D basis reduction picture, attack outcomes, timing | stretch |
| 8 | CLI covering all of the above | secondary |
