# Podium — plan

## Concept

Podium is a from-scratch **skill-rating and tournament laboratory** in pure Python
(stdlib only). Feed it match results — head-to-head games, free-for-all races,
or team matches — and it rates every player with four different families of
rating system, predicts future results, runs Swiss / round-robin / knockout
tournaments with proper pairing, and *measures* which rating system actually
predicts best on your data.

It is the repo's first **rating-systems / paired-comparison / tournament-design**
build. Agora (2026-12-11) aggregated *preferences* (voting); Podium estimates
*latent skill* from noisy outcomes — a statistics and inference problem, not a
social-choice one.

## Why it's interesting

Every competitive game, sports league, chess federation and matchmaking server
runs one of these systems, yet they are usually used as black boxes. They are
genuinely different mathematical objects:

* **Elo** — stochastic gradient descent on a logistic model.
* **Glicko-2** — an approximate Bayesian filter with a rating deviation and a
  volatility solved by Illinois-method root finding.
* **TrueSkill** — expectation propagation on a factor graph with truncated
  Gaussians; handles teams and N-way finishes natively.
* **Bradley–Terry** — the offline maximum-likelihood answer (MM algorithm),
  with standard errors from the Fisher information.

Swiss pairing is a weighted perfect-matching problem; doing it right needs
Edmonds' blossom algorithm, which most hobby pairing programs avoid.

## Architecture

```
podium/
  matches.py     match-file parser (A > B = C, teams with +, periods, comments) + writer
  elo.py         Elo (K, home advantage, draws, FFA decomposition)
  glicko2.py     Glicko-2 (Glickman 2012, rating periods, Illinois volatility solve)
  trueskill.py   Gaussian algebra, factor graph EP (teams, N-way ranks, draws), match quality
  bt.py          Bradley–Terry MM fit, prior pseudo-games, Fisher-information std errors
  blossom.py     Edmonds maximum-weight matching (general graphs, O(n^3))
  tournament.py  Swiss (blossom pairing, rematch avoidance, colours, byes), round robin
                 (Berger tables), knockout bracket seeding, tiebreaks, JSON state
  simulate.py    seeded population simulator with latent drifting skills
  evaluate.py    online one-step-ahead evaluation: log loss, Brier, accuracy, Kendall tau
  tune.py        hyper-parameter search minimising log loss
  report.py      self-contained HTML report (leaderboard, histories, calibration)
  cli.py         `podium` command
```

## Features

| # | Feature | Status |
|---|---------|--------|
| 1 | **Elo + Glicko-2 engines** — Elo with K-factor, draws, home advantage; Glicko-2 exactly per Glickman's paper (verified against its worked example), rating periods, inactivity RD growth | required |
| 2 | **TrueSkill engine** — factor-graph expectation propagation for arbitrary teams and N-way rankings with ties, partial play not needed; draw margin from draw probability; match quality; verified against the published 1-v-1 numbers | required |
| 3 | **Bradley–Terry MLE** — Hunter's MM algorithm, ties as half-wins, weak prior so undefeated players stay finite, standard errors via Fisher information, Elo-scale output | required |
| 4 | **Tournament engine** — Swiss pairing as maximum-weight matching (from-scratch Edmonds blossom) with no rematches, score-group preference, colour balance, byes; round robin via Berger tables; knockout seeding; Buchholz / Sonneborn–Berger tiebreaks; persistent JSON tournament state driven from the CLI | required |
| 5 | **Simulator + evaluation harness** — seeded populations with drifting latent skills; every system rated online, scored one-step-ahead by log loss, Brier, accuracy and rank correlation with the truth | stretch |
| 6 | **Hyper-parameter tuner** — search K / τ / β / draw settings to minimise predictive log loss | stretch |
| 7 | **HTML report** — leaderboard per system, rating-history chart, calibration plot, head-to-head prediction matrix, all inline SVG | stretch |
| 8 | **Tournament-format study** — Monte Carlo: how often does each format (Swiss k rounds, round robin, knockout) crown the truly best player? | stretch |

## Verification strategy

* Glicko-2 against Glickman's worked example (1464.06 / 151.52 / 0.05999).
* TrueSkill against the published reference values (1-v-1 win 29.396/7.171,
  draw 25.000/6.458), symmetry and conservation properties for FFA/teams.
* Blossom against brute-force enumeration on hundreds of random graphs.
* Bradley–Terry recovers known strengths from large simulated samples; gradient
  is zero at the fit.
* Swiss: no rematches over many random tournaments, byes distributed correctly.
