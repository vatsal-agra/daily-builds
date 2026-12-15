"""Hyper-parameter tuning by coordinate search on out-of-sample log loss.

The periods are split chronologically: the first ``1 - holdout`` fraction is
used to *choose* parameters, the remaining periods are only used to *report*
how the chosen parameters do on games neither the fit nor the search saw.
(All predictions are one-step-ahead anyway; the holdout additionally guards
against overfitting the search itself.)
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .bt import BradleyTerry
from .elo import Elo
from .evaluate import evaluate
from .glicko2 import Glicko2
from .matches import MatchLog
from .trueskill import TrueSkill

GRIDS = {
    "elo": {"k": [4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80], "home": [0, 25, 50, 75, 100, 150]},
    "glicko2": {"tau": [0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1.0, 1.2],
                "rd": [150, 200, 250, 300, 350], "home": [0, 25, 50, 75, 100, 150]},
    "trueskill": {"beta": [1.0, 2.0, 3.0, 4.1667, 5.5, 7.0, 9.0],
                  "draw_probability": [0.01, 0.05, 0.1, 0.2, 0.3, 0.4],
                  "tau": [0.0, 0.0833, 0.2, 0.4, 0.8]},
    "bt": {"prior": [0.1, 0.25, 0.5, 1.0, 2.0, 4.0, 8.0]},
}
DEFAULTS = {
    "elo": {"k": 24, "home": 0},
    "glicko2": {"tau": 0.5, "rd": 350, "home": 0},
    "trueskill": {"beta": 25 / 6, "draw_probability": 0.1, "tau": 25 / 300},
    "bt": {"prior": 1.0},
}
CLASSES = {"elo": Elo, "glicko2": Glicko2, "trueskill": TrueSkill, "bt": BradleyTerry}


@dataclass
class TuneResult:
    system: str
    best: dict
    default_tune_loss: float
    best_tune_loss: float
    default_holdout_loss: float
    best_holdout_loss: float
    evaluations: int
    holdout_games: int = 0


def tune(log: MatchLog, system: str, holdout: float = 0.3, burn_in: int = 0,
         max_rounds: int = 4) -> TuneResult:
    if system not in GRIDS:
        raise ValueError(f"unknown system {system!r}")
    if not 0 < holdout < 1:
        raise ValueError("holdout must be in (0, 1)")
    n = len(log.periods())
    cut = max(burn_in + 1, int(round(n * (1 - holdout))))
    if cut >= n:
        raise ValueError(f"not enough rating periods ({n}) to split off a holdout; "
                         "add '@' period markers or lower --holdout")
    tune_periods, hold_periods = range(burn_in, cut), range(cut, n)
    grid = dict(GRIDS[system])
    has_home = any(m.home is not None for m in log.matches)
    if not has_home:
        grid.pop("home", None)
    has_draw = any(len(set(m.ranks)) < len(m.ranks) for m in log.matches)
    cls = CLASSES[system]
    cache: dict[tuple, float] = {}

    def loss(params: dict, periods: range) -> float:
        key = (tuple(sorted(params.items())), periods.start, periods.stop)
        if key not in cache:
            s = evaluate(log, lambda: cls(**params), system, score_periods=periods)
            if s.skipped:
                raise ValueError(s.skipped)
            cache[key] = s.log_loss if s.n else math.inf
        return cache[key]

    current = dict(DEFAULTS[system])
    if not has_home:
        current.pop("home", None)
    if system == "trueskill" and not has_draw:
        grid["draw_probability"] = [0.0] + grid["draw_probability"]
    default_params = dict(current)
    best_loss = loss(current, tune_periods)
    for _ in range(max_rounds):
        improved = False
        for name, values in grid.items():
            for v in values:
                trial = dict(current, **{name: v})
                l = loss(trial, tune_periods)
                if l < best_loss - 1e-12:
                    best_loss, current, improved = l, trial, True
        if not improved:
            break
    hold_n = sum(len(m.teams) * (len(m.teams) - 1) // 2 for m in log.matches if m.period >= cut)
    return TuneResult(system, current, loss(default_params, tune_periods), best_loss,
                      loss(default_params, hold_periods), loss(current, hold_periods), len(cache), hold_n)
