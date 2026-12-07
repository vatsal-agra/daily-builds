# Minkowski
Lattice reduction & cryptanalysis lab (Python 3, stdlib only). See PLAN.md.

**Status: Phase 3 (adversarial review) done — see REVIEW.md (15 findings, all fixed, each a regression test).** Phase 2 delivered: Working end-to-end:
- exact integral LLL + independent certificate checker + HNF (`reduce`, `hnf`)
- exact SVP/CVP enumeration, Babai, BKZ (`svp`, `cvp`, `reduce --bkz`)
- knapsack attack on Merkle–Hellman (`knapsack`)
- Coppersmith small roots: stereotyped RSA message, partial-factor (`coppersmith`)
- bonus already in: minimal-polynomial finder (`minpoly`)

```
python3 -m minkowski reduce -m "1 1 1;-1 0 2;3 5 6"
python3 -m minkowski knapsack -n 40
python3 -m minkowski coppersmith partial-factor
python3 -m minkowski minpoly "sqrt(2)+sqrt(3)"
```

**Phase 5 done:** 38 unit tests + 16-check `demo.sh` green (found and fixed bug #16 in REVIEW.md).

**Phase 4 done:** stretch features minpoly, BKZ-β and the self-contained HTML report (`python3 -m minkowski report`, light/dark/phone-checked in headless Chromium) shipped; CLI input validation polished.
