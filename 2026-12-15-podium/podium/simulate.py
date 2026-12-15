"""Seeded population simulator with latent, drifting skills.

Gives the evaluation harness something with a known ground truth: every
player has a true Elo-scale skill that random-walks between periods, and
results are drawn from it.

* ``mode="pairs"``: head-to-head games.  P(A beats B) is logistic in the
  true skill difference (the Elo/Bradley–Terry model), with draws carved out
  of the decisive probability in proportion to how even the game is.
  ``matchmaking`` (0..1) is the chance an opponent is picked among the
  player's nearest neighbours in true skill instead of uniformly.
* ``mode="ffa"``: free-for-all races of ``field`` players; each player's
  performance is skill + Gaussian noise and they finish in that order (the
  Thurstone/TrueSkill model).
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

from .matches import Match, MatchLog


@dataclass
class Simulation:
    log: MatchLog
    truth: dict[str, list[float]] = field(default_factory=dict)   # skill per period

    def final_truth(self) -> dict[str, float]:
        return {p: v[-1] for p, v in self.truth.items()}


def simulate(players: int = 30, periods: int = 20, games: int = 40, seed: int = 0,
             spread: float = 200.0, drift: float = 15.0, draw_rate: float = 0.15,
             mode: str = "pairs", field_size: int = 6, perf_sd: float = 150.0,
             matchmaking: float = 0.5, newcomers: int = 0) -> Simulation:
    if players < 2:
        raise ValueError("need at least two players")
    if periods < 1 or games < 1:
        raise ValueError("periods and games must be positive")
    if spread < 0 or drift < 0 or perf_sd <= 0:
        raise ValueError("spread and drift must be >= 0 and perf_sd > 0")
    if not 0 <= draw_rate < 1:
        raise ValueError("draw_rate must be in [0, 1)")
    if not 0 <= matchmaking <= 1:
        raise ValueError("matchmaking must be in [0, 1]")
    if mode not in ("pairs", "ffa"):
        raise ValueError("mode must be 'pairs' or 'ffa'")
    if mode == "ffa" and not 2 <= field_size <= players:
        raise ValueError(f"field size must be between 2 and the number of players ({players})")
    if newcomers < 0:
        raise ValueError("newcomers must be >= 0")
    rng = random.Random(seed)
    width = len(str(players + newcomers * periods))
    skill: dict[str, float] = {}
    truth: dict[str, list[float]] = {}
    counter = 0

    def add_player() -> None:
        nonlocal counter
        counter += 1
        name = f"p{counter:0{width}d}"
        skill[name] = 1500.0 + rng.gauss(0.0, spread)
        truth[name] = []

    for _ in range(players):
        add_player()
    log = MatchLog(explicit_periods=True)
    for period in range(periods):
        if period > 0:
            for p in skill:
                skill[p] += rng.gauss(0.0, drift)
            for _ in range(newcomers):
                add_player()
        log.period_labels.append(f"period {period + 1}")
        names = list(skill)
        ranked = sorted(names, key=lambda p: skill[p])
        pos = {p: i for i, p in enumerate(ranked)}
        for _ in range(games):
            if mode == "pairs":
                a = rng.choice(names)
                if rng.random() < matchmaking:
                    i = pos[a]
                    window = [ranked[j] for j in range(max(0, i - 3), min(len(ranked), i + 4)) if j != i]
                    b = rng.choice(window)
                else:
                    b = rng.choice([p for p in names if p != a])
                e = 1.0 / (1.0 + 10.0 ** ((skill[b] - skill[a]) / 400.0))
                pd = draw_rate * (1.0 - abs(2.0 * e - 1.0))
                u = rng.random()
                if u < pd:
                    log.matches.append(Match([(a,), (b,)], [0, 0], period))
                elif u < pd + (1.0 - pd) * e:
                    log.matches.append(Match([(a,), (b,)], [0, 1], period))
                else:
                    log.matches.append(Match([(b,), (a,)], [0, 1], period))
            else:
                entrants = rng.sample(names, field_size)
                perf = {p: skill[p] + rng.gauss(0.0, perf_sd) for p in entrants}
                order = sorted(entrants, key=lambda p: -perf[p])
                log.matches.append(Match([(p,) for p in order], list(range(field_size)), period))
        for p in skill:
            truth[p].append(skill[p])
    # late joiners have shorter histories: pad the front with their first skill so
    # every list holds exactly one value per period (index = period)
    for p, hist in truth.items():
        if len(hist) < periods:
            truth[p] = [hist[0]] * (periods - len(hist)) + hist
    return Simulation(log, truth)


def kendall_tau(xs: list[float], ys: list[float]) -> float:
    """Kendall's tau-b between two equally long sequences (O(n^2), fine here)."""
    n = len(xs)
    if n < 2:
        return math.nan
    conc = disc = tx = ty = 0
    for i in range(n):
        for j in range(i + 1, n):
            dx = xs[i] - xs[j]
            dy = ys[i] - ys[j]
            if dx == 0 and dy == 0:
                continue
            if dx == 0:
                tx += 1
            elif dy == 0:
                ty += 1
            elif (dx > 0) == (dy > 0):
                conc += 1
            else:
                disc += 1
    den = math.sqrt((conc + disc + tx) * (conc + disc + ty))
    return (conc - disc) / den if den else math.nan
