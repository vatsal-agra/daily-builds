# Agora — a social-choice laboratory

**Status: Phase 5 (verification) complete. 79 unit tests and a 35-check `./verify.sh` all pass.** Plan: [PLAN.md](PLAN.md) · Review: [REVIEW.md](REVIEW.md) (14 findings, all fixed).

Agora counts an election with 19 single-winner methods, runs STV and seat
apportionment, and *audits* any method on any profile by searching for concrete,
re-verified counterexamples to the classic fairness criteria.

## Working now (Python 3.10+, standard library only)
```bash
python3 -m agora methods                                   # list everything
python3 -m agora count examples/tennessee.txt              # all 19 methods side by side
python3 -m agora count examples/tennessee.txt -m irv --explain
python3 -m agora pairwise examples/tennessee.txt           # matrix, Condorcet, Smith, Schwartz
python3 -m agora stv examples/stv_dessert.blt --rule meek  # multi-winner STV (WIGM or Meek)
python3 -m agora apportion examples/alabama.txt --seats 10 -m hamilton --alabama 5:30
python3 -m agora audit examples/irv_monotonicity.txt -m irv
```

Required features implemented: profile engine (text/BLT/CSV), 19 single-winner
methods with explanations, STV + apportionment with paradox scans, criteria auditor.

## Review (Phase 3)
An oracle fuzzer audits all 19 methods on random strict, truncated/tied and score
profiles; any tie-free counterexample to a criterion that theory says the method
satisfies would be a bug. Brute-force cross-checks cover Kemeny, Smith/Schwartz,
round-tripping, STV vs IRV and apportionment invariants; mutation testing showed
which bugs only known-answer tests can catch. Run the tests with
`python3 -m unittest discover tests`.

## Stretch features (Phase 4) — all four shipped
```bash
python3 -m agora committee examples/committee.txt          # AV/SAV/PAV/seq-PAV/Phragmén + JR/PJR/EJR
python3 -m agora yee -m irv -o yee.png                     # Yee diagram PNG
python3 -m agora simulate --model spatial --trials 300     # Condorcet efficiency + VSE per method
python3 -m agora report examples/tennessee.txt -o report.html
python3 -m agora serve                                     # web studio at http://127.0.0.1:8765/
```
