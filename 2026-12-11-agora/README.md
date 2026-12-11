# Agora — a social-choice laboratory

Agora counts elections every way that has ever been seriously proposed, shows its
work round by round, and then **attacks the result**. For any ballot profile and
any of 19 counting methods, it searches for concrete counterexamples to the classic
fairness criteria and re-verifies each one before showing it:

> *If 10 voters who cast `B > C > A` had moved the winner A to the top of their
> ballots, A would have **lost** to C.* (IRV non-monotonicity)
>
> *If those same 10 voters had stayed home, C would win: a result they prefer.* (no-show paradox)
>
> *The 61 voters who prefer C to A can elect C by all voting `C`.* (manipulation)

Every finding comes with the edited ballot file, so you can paste it back in and
re-count it yourself.

It also covers proportional representation: STV with exact Gregory transfers and
Meek's method, seat apportionment with Alabama/population/new-states paradox
scanners, and approval-based committees with JR/PJR/EJR checks. A spatial-model lab
renders Yee diagrams and measures how often each method picks the Condorcet winner
or maximises voter satisfaction. There's a self-contained HTML report and a local
web studio.

**Pure Python 3.10+, standard library only.** About 4,000 lines of code, a 345-line
hand-styled web UI, and about 1,000 lines of tests.

![Count tab](samples/studio-count.png)

## Run it
```bash
cd 2026-12-11-agora
python3 -m agora methods                                    # list everything
python3 -m agora count examples/tennessee.txt               # all 19 methods side by side
python3 -m agora count examples/tennessee.txt -m irv --explain
python3 -m agora pairwise examples/tennessee.txt            # matrix, Condorcet, Smith, Schwartz
python3 -m agora audit examples/irv_monotonicity.txt -m irv # hunt for counterexamples
python3 -m agora stv examples/stv_dessert.blt --rule meek   # multi-winner STV
python3 -m agora apportion examples/parliament.txt --seats 10 -m all --threshold 0.05
python3 -m agora apportion examples/alabama.txt --seats 10 -m hamilton --alabama 5:30
python3 -m agora committee examples/committee.txt           # AV/SAV/PAV/Phragmén + JR/PJR/EJR
python3 -m agora yee -m irv -o yee.png                      # Yee diagram
python3 -m agora simulate --model spatial --trials 300      # Monte Carlo method comparison
python3 -m agora report examples/tennessee.txt -o report.html
python3 -m agora serve                                      # web studio: http://127.0.0.1:8765/
./verify.sh                                                 # the full verification gate
```
Every command accepts `--json`. Errors exit with status 2 and a line-numbered message.

### Ballot format
```
title: Tennessee capital
candidates: Memphis, Nashville, Chattanooga, Knoxville   # optional: inferred otherwise
seats: 2                                                  # for STV / committees
tiebreak: Nashville, Memphis, Chattanooga, Knoxville      # optional: declared tie order
42: Memphis > Nashville > Chattanooga > Knoxville         # weight: ranking
3: Chattanooga > Knoxville = Nashville                    # '=' is a tie; unlisted = tied last
5: A=5, B=2, C=0                                          # score ballot
4: {A, C}                                                 # approval ballot
```
The standard **BLT** format used by STV software and **CSV** files (rank or score
columns, optional `count` column) are also accepted.

## Features
### Required (all shipped)
1. **Profile engine.** Ranked ballots with ties, truncation and exact rational
   weights; score and approval ballots. Three input formats with line-numbered
   validation. Pairwise matrix, Condorcet winner/loser, Smith and Schwartz sets.
2. **19 single-winner methods with explanations.** Plurality, anti-plurality,
   two-round runoff, IRV, Coombs, Bucklin, Borda, Nanson, Baldwin, Black, Copeland,
   Minimax, Schulze, Ranked Pairs, Kemeny–Young (exact subset DP, up to 12
   candidates), approval, score, STAR and majority judgment. Each method reports its
   winner, its social ranking, a structured round-by-round log and every tie-break it
   needed. IRV and STV break ties by looking back at earlier rounds.
3. **Proportional representation.**
   - STV with the Droop quota, using the Weighted Inclusive Gregory method (exact
     `Fraction` transfers) or Meek's method (keep factors, 40-digit decimals).
   - Eight apportionment methods: D'Hondt, Sainte-Laguë, modified Sainte-Laguë,
     Adams, Dean, Huntington–Hill (squared priorities, so no square roots), Hamilton
     and Droop largest remainder.
   - Thresholds, a quota-rule check and a witness divisor interval.
   - Scanners for the Alabama, population and new-states paradoxes.
4. **Criteria auditor.** Covers 12 criteria: Condorcet winner, Condorcet loser,
   majority, mutual majority, Smith, monotonicity, participation (no-show),
   later-no-harm, IIA/spoilers, ISDA, independence of clones, and coalition
   manipulation.
   - Static criteria are decided directly.
   - Counterfactual criteria are searched exhaustively over simple moves: k voters of
     one ballot type change, a loser is deleted, a candidate is cloned, or a
     coalition casts a common strategic ballot.
   - Each finding is labelled with what social-choice theory says about that method,
     and is flagged when it only works through a tie-break.

### Stretch (all four shipped)
5. **Spatial lab.**
   - Yee diagrams rendered to PNG by a hand-written encoder. Pixels that needed a
     tie-break are shaded darker.
   - Monte Carlo statistics under 2-D spatial or impartial-culture models: Condorcet
     efficiency, voter-satisfaction efficiency, tie-break rate, and a method
     agreement matrix.
6. **Web studio.** Four tabs: Count, Audit, Proportional and Spatial.
   - Every method side by side, with expandable working and a pairwise heat-grid.
   - Audit findings with a "load counterexample into the editor" button.
   - STV, committee and apportionment tables.
   - Draggable Yee diagrams and the Monte Carlo table.
   - Light/dark themes and a mobile layout.
7. **Approval committees.** AV, SAV, exact PAV, sequential PAV and sequential
   Phragmén, with exact JR / PJR / EJR checkers that report a violating group as
   the witness.
8. **HTML report.** One self-contained file with every method's result, the
   head-to-head grid, IRV rounds, STV, a 19 × 12 fairness-audit matrix, and
   expandable counterexamples.

## How it was verified
- **Theory as an oracle.** Random profiles of three kinds are fed to all 19
  methods: strict, truncated with ties, and score ballots. The auditor then runs
  every criterion. A tie-free counterexample to a criterion the method provably
  satisfies is a bug.
  - It found one: my theory table wrongly credited Nanson with ISDA.
  - Mutation testing showed this oracle catches 5 of 7 planted bugs. The two
    survivors satisfy every criterion, so they are covered by exact known-answer
    tests.
- **Brute-force and independent cross-checks.**
  - Kemeny vs all n! rankings.
  - Smith/Schwartz sets vs their set definitions.
  - Divisor methods vs an independent bisection implementation (more than 500
    cases).
  - 1-seat STV vs IRV, and text round-trips.
  - PAV always satisfies EJR and Phragmén always satisfies PJR.
- **Published worked examples.**
  - Tennessee: plurality, Borda (126/194/173/107), Kemeny score 393, and Bucklin
    round 2.
  - The strongest-path matrix from the Schulze article.
  - The Wikipedia STV food election.
  - D'Hondt / Sainte-Laguë textbook allocations.
  - The Alabama-paradox toy example.
- **Interfaces.**
  - The CLI is tested through subprocesses.
  - The HTTP API is tested on every endpoint, including bad JSON, oversized bodies
    and 404s.
  - HTML escaping is tested against hostile titles.
  - A headless-Chromium UI test covers every tab, dragging, the error path, dark
    mode and the mobile width.
- `./verify.sh` runs all of the above plus every CLI feature and regenerates
  `samples/`: 35 checks, all green. [REVIEW.md](REVIEW.md) lists all 16 bugs the
  adversarial review and verification found, and how each was fixed.

Sample outputs in `samples/` include `report_tennessee.html`, `yee_*.png`, the
`simulate_*.txt` tables and the `audit_*.txt` counterexamples.

## Why this, today
The ledger has 140-odd builds: compilers, solvers, codecs, physics, cryptography,
consensus protocols. None of them touches **social choice**, which is the
mathematics of how groups decide.

It's a rare field where famous impossibility theorems (Arrow,
Gibbard–Satterthwaite) meet things people actually argue about. Should a city
adopt ranked-choice voting? Is STAR better than approval? Why did that party lose
a seat when the legislature grew?

The interesting engineering is the auditor. It turns those theorems into an
instrument that, for *this* election, hands you the exact ballots that expose a
method's weak spot. It is also its own test oracle: theory says which
counterexamples must never exist.

## Where a human could take this next
- **Real election data.** Import PrefLib, or the Scottish and Minneapolis/Portland
  cast-vote records, and run the auditor at scale to measure how often
  non-monotonicity or spoilers *actually* occur. This needs an incremental
  re-count, since each audit currently re-counts from scratch.
- **Smarter counterexample search.** Use ILP/SAT formulations of manipulation and
  monotonicity (the repo already has a SAT solver and an LP solver) to find
  *minimal* counterexamples and certify their absence, instead of searching a
  bounded move set.
- **More rules.** Ranked-robin, Smith//IRV and Tideman's alternative; STV variants
  (Scottish rules with rounding, ERS97, CPO-STV); Monroe and Chamberlin–Courant
  committees; biproportional apportionment.
- **Strategic equilibria.** Iterate best responses in the spatial model to compare
  methods under strategic, not just honest, voting (a VSE with strategy).
- **Publishable explainer.** The web studio, extended with guided "paradox tours",
  would make a strong civic-education site for ballot-measure debates.

## Layout
```
agora/       profile.py result.py single.py stv.py apportion.py audit.py committee.py
             spatial.py png.py report.py server.py cli.py web/index.html
examples/    tennessee, schulze_wikipedia, irv_monotonicity, stv_dessert (.txt/.blt),
             committee, scores, parliament, alabama, bad (deliberately invalid)
tests/       79 unittest tests + ui_check.js (Playwright)
samples/     outputs regenerated by verify.sh
PLAN.md  REVIEW.md  verify.sh
```
