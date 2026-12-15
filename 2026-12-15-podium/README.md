# Podium

A from-scratch skill-rating and tournament laboratory in pure Python (stdlib only):
Elo, Glicko-2, TrueSkill and Bradley–Terry, plus Swiss pairing done with a
from-scratch Edmonds blossom matcher.

**Status:** Phase 5 done: 69 unit tests and a 9-step `demo.sh` are green, and 7 of 7 hand-made
mutants were caught by the tests. Phase 4: all 4 stretch features shipped (simulator + evaluation, tuner,
HTML report, tournament-format study), plus polish. Phase 3: the four required features work end-to-end and an adversarial review
(self plus an independent reviewer agent) found 20 issues, all fixed. See [REVIEW.md](REVIEW.md).
See [PLAN.md](PLAN.md).

## Quick try

```sh
./podium.sh rate examples/club.matches                 # all four systems
./podium.sh rate examples/kart.matches -s trueskill    # 6-way races
./podium.sh predict examples/club.matches ada gia
./podium.sh predict examples/doubles.matches ana+bo cy+dee -s trueskill
./podium.sh quality examples/kart.matches mo lu kai
./podium.sh tourney new examples/players.txt -r 4 -o t.json
./podium.sh tourney pair t.json
./podium.sh tourney result t.json ada 1-0 finn
./podium.sh tourney standings t.json
```

## Built so far

- **Elo + Glicko-2** — Glicko-2 matches Glickman's worked example (1464.05 / 151.52 / 0.05999).
- **TrueSkill** — factor-graph EP for teams and N-way finishes; matches the published
  1-v-1 (29.396/7.171), draw (25.000/6.458) and 4-player FFA numbers; match quality.
- **Bradley–Terry** — MM algorithm, prior pseudo-games, Fisher-information standard errors,
  existence check for the pure MLE.
- **Tournaments** — Swiss via max-weight matching (blossom verified against brute force on
  3000 random graphs), round robin (Berger), knockout (standard seeding), Buchholz /
  Sonneborn–Berger, JSON state, export to a match file.

## Stretch features (phase 4)

- `podium simulate` / `podium evaluate`: seeded leagues with drifting true skills; one-step-ahead
  log loss, Brier, accuracy, calibration and Kendall τ against the truth.
- `podium tune`: coordinate search over each system's parameters, with a chronological holdout
  that flags overfitting honestly.
- `podium report`: a self-contained HTML report (light/dark, mobile-safe, hover tooltips).
  See `examples/report.html`.
- `podium formats`: Monte Carlo study of how often Swiss / round robin / knockout crown the truly best player.
