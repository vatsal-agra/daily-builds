"""Online, one-step-ahead evaluation of rating systems.

For every rating period, each system first *predicts* every game in the
period from what it knew before the period, and only then sees the results.
So every prediction is genuinely out-of-sample.  N-side matches are scored
pairwise (every pair of sides is one prediction).

Metrics (draws are a target of 0.5):
* log loss  — mean binary cross-entropy (coin flip = ln 2 = 0.693)
* Brier     — mean squared error of the expected score (coin flip = 0.25)
* accuracy  — on decisive pairs, how often the favourite won (ties of
  prediction count half)
* calibration — the favourite's predicted expected score, bucketed in
  0.05-wide bins from 0.5 to 1, against the score the favourite actually got
* Kendall tau of final ratings vs. the true skills, when a truth is known
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from .base import RatingError
from .matches import MatchLog
from .simulate import kendall_tau


@dataclass
class Score:
    system: str
    n: int = 0
    log_loss: float = math.nan
    brier: float = math.nan
    accuracy: float = math.nan
    tau: float = math.nan
    calibration: list[tuple[float, float, int]] = field(default_factory=list)
    skipped: str = ""


def evaluate(log: MatchLog, make, name: str, burn_in: int = 0,
             truth: dict[str, float] | None = None, score_periods: range | None = None) -> Score:
    """Evaluate one system.  ``make()`` returns a fresh rating-system instance."""
    system = make()
    out = Score(name)
    periods = log.periods()
    try:
        for group in periods:
            for m in group:
                system.check(m)
    except RatingError as e:
        out.skipped = str(e)
        return out
    preds: list[tuple[float, float]] = []
    for k, group in enumerate(periods):
        scored = k >= burn_in and (score_periods is None or k in score_periods)
        if scored:
            for m in group:
                for i in range(len(m.teams)):
                    for j in range(i + 1, len(m.teams)):
                        h = None if m.home is None else (0 if m.home == i else (1 if m.home == j else None))
                        e = system.expected(m.teams[i], m.teams[j], h)
                        preds.append((e, m.score_for(i, j)))
        system.update_period(group)
    out.n = len(preds)
    if preds:
        ll = br = acc = 0.0
        dec = 0
        for e, s in preds:
            ec = min(max(e, 1e-9), 1 - 1e-9)
            ll -= s * math.log(ec) + (1 - s) * math.log(1 - ec)
            br += (e - s) ** 2
            if s != 0.5:
                dec += 1
                if e == 0.5:
                    acc += 0.5
                elif (e > 0.5) == (s == 1.0):
                    acc += 1
        out.log_loss = ll / len(preds)
        out.brier = br / len(preds)
        out.accuracy = acc / dec if dec else math.nan
        # Calibration is folded onto the favourite: match files list the winner
        # first, so "side i" is not a random side and unfolded bins would be biased.
        bins: list[list[float]] = [[0.0, 0.0, 0] for _ in range(10)]
        for e, s in preds:
            if e < 0.5:
                e, s = 1.0 - e, 1.0 - s
            b = min(int((e - 0.5) * 20), 9)
            bins[b][0] += e
            bins[b][1] += s
            bins[b][2] += 1
        out.calibration = [(pe / c, ps / c, int(c)) for pe, ps, c in bins if c]
    if truth:
        rows = system.leaderboard()
        common = [r for r in rows if r.name in truth]
        if name == "trueskill":
            est = [r.extra["mu"] for r in common]       # rank by mean, not the conservative bound
        else:
            est = [r.rating for r in common]
        out.tau = kendall_tau(est, [truth[r.name] for r in common])
    out.system_obj = system  # type: ignore[attr-defined]
    return out


def coin_score(log: MatchLog, burn_in: int = 0) -> Score:
    """The know-nothing baseline: predict 0.5 for everything."""
    out = Score("coin flip")
    outcomes = [m.score_for(i, j) for m in log.matches if m.period >= burn_in
                for i in range(len(m.teams)) for j in range(i + 1, len(m.teams))]
    out.n = len(outcomes)
    if outcomes:
        out.log_loss = math.log(2)          # soft targets: ln 2 whatever the outcome
        out.brier = sum((0.5 - s) ** 2 for s in outcomes) / len(outcomes)
        out.accuracy = 0.5
    return out
