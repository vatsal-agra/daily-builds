# Agora — a social-choice laboratory

## Concept
Agora counts elections every way that has ever been seriously proposed, shows its
work round by round, and then **attacks the result**: for any ballot profile and
counting method it searches for concrete, re-runnable counterexamples to the
classic fairness criteria — "if 3 of these voters had *raised* the winner on their
ballots, the winner would have lost" (non-monotonicity), "if these 4 voters had
stayed home they would have got a better result" (no-show paradox), "this group
can elect their favourite by burying the winner" (manipulation), "removing a
losing candidate flips the result" (spoiler effect).

It also does proportional representation (STV with exact Gregory transfers and
Meek's method, seat apportionment with Alabama-paradox scans, approval-based
committees) and a spatial-model lab that renders Yee diagrams and measures how
often each method picks the Condorcet winner or maximises voter utility.

## Why it is interesting
Arrow and Gibbard–Satterthwaite say every reasonable voting method fails some
fairness property — but *which* ones, and *for this election*? Agora turns those
theorems into an instrument: feed it a real or invented election and get back
the exact ballot edits that expose each method's weak spot, each one verified
by re-running the count. Nothing in this repo's ledger touches social choice,
mechanism design or apportionment.

## Architecture (Python 3 standard library only)
```
agora/
  profile.py     Ballot / Profile model, parsers (Agora text, BLT, CSV), pairwise
                 matrix, Condorcet winner/loser, Smith & Schwartz sets
  tiebreak.py    deterministic, declared tie-breaking (every use is logged)
  single.py      single-winner methods -> Result(winners, ranking, rounds, notes)
  stv.py         multi-winner STV: Droop quota, WIGM (exact Fractions) and Meek
  apportion.py   divisor + largest-remainder apportionment, quota check,
                 Alabama / population paradox scanners, house-size sweep
  committee.py   approval-based committees: AV, SAV, PAV (exact + seq), seq-Phragmén,
                 JR / PJR / EJR checker
  audit.py       criteria auditor: searches for counterexamples, re-verifies them
  spatial.py     spatial voting model, Yee diagrams, Monte Carlo statistics
  png.py         minimal PNG encoder (zlib) for Yee diagrams
  report.py      self-contained HTML report
  cli.py         `python -m agora ...`
  server.py      stdlib http.server JSON API + web studio (web/index.html)
```
All arithmetic that decides an outcome is exact (`int` / `Fraction`); floats are
only used for the spatial model geometry and statistics.

## Features
### Required
1. **Profile engine** — ranked ballots with ties and truncation, score/approval
   ballots, weights; three input formats (Agora text, the standard BLT format used
   by STV software, CSV), validation with line-numbered errors, pairwise matrix,
   Condorcet winner/loser, Smith and Schwartz sets.
2. **Single-winner methods with explanations** — at least 18 methods: plurality,
   anti-plurality, two-round runoff, IRV, Coombs, Bucklin, Borda, Nanson, Baldwin,
   Copeland, Minimax, Schulze, Ranked Pairs, Kemeny–Young (exact subset DP),
   Black, approval, score, STAR, majority judgment. Each returns winners, a full
   ranking where defined, a structured round-by-round log, and logged tie-breaks.
3. **Proportional representation** — STV (Droop quota; WIGM with exact rational
   transfers and Meek's method with keep factors) plus seat apportionment
   (D'Hondt/Jefferson, Sainte-Laguë/Webster, Adams, Dean, Huntington–Hill,
   Hamilton/Hare and Droop largest remainder) with quota-rule check and
   Alabama-paradox / population-paradox scanners.
4. **Criteria auditor** — for any profile × method, searches for and *re-verifies*
   concrete counterexamples: Condorcet winner/loser, majority, mutual majority,
   monotonicity (raise the winner → loses; lower a loser → wins), participation
   (no-show and "add ballots"), independence of irrelevant alternatives / spoilers,
   clone independence, and coalition manipulation (burying / compromising).
   Each finding carries the modified profile, so it can be pasted back in.

### Stretch
5. **Spatial lab** — voters in a 2-D issue space; Yee diagrams rendered to PNG
   for any method; Monte Carlo statistics (Condorcet efficiency, voter-satisfaction
   efficiency, method-agreement matrix) under impartial culture and spatial models.
6. **Web studio** — local web app: profile editor with examples, all methods
   side-by-side, pairwise heat-grid, IRV/STV round charts, auditor findings,
   apportionment and Yee-diagram tabs with draggable candidates; light/dark.
7. **Approval-based committees** — AV, SAV, PAV (exact for small instances,
   sequential otherwise), sequential Phragmén, and a JR/PJR/EJR property checker.
8. **HTML report** — one self-contained file per election: every method's
   result, pairwise matrix, rounds and audit findings.

## Gates
- Phase 2: features 1–4 run end-to-end from the CLI on real inputs.
- Phase 3: REVIEW.md with every issue fixed.
- Phase 5: unit tests against hand-computed / published examples (e.g. the
  Tennessee capital example, Schulze's own examples, the 1880 Alabama paradox
  numbers), plus a `verify.sh` demo that runs every command.
