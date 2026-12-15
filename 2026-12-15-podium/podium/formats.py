"""Tournament-format study: which format best finds the truly best player?

Monte Carlo over many simulated fields.  Each trial draws true skills,
seeds the field by a *noisy* rating (seeding is never perfect), and plays
every candidate format with the real tournament engine — so Swiss trials
use the actual blossom pairings, knockouts the actual bracket.  Results are
drawn from the true skills (Elo logistic model, draws for non-knockout
games).  Reported per format: games played, P(true best wins), P(winner is
in the true top 3), mean true rank of the winner, and Kendall tau between
the final standings and the true order.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass

from .simulate import kendall_tau
from .tournament import Tournament


@dataclass
class FormatResult:
    label: str
    games: float
    p_best: float
    p_top3: float
    mean_rank: float
    tau: float
    p_best_se: float


def study(players: int = 16, trials: int = 200, seed: int = 0, spread: float = 200.0,
          seed_noise: float = 100.0, draw_rate: float = 0.2,
          swiss_rounds: list[int] | None = None) -> list[FormatResult]:
    if players < 3:
        raise ValueError("need at least three players")
    if trials < 1:
        raise ValueError("need at least one trial")
    if spread <= 0 or seed_noise < 0:
        raise ValueError("spread must be > 0 and seed noise >= 0")
    rng = random.Random(seed)
    max_swiss = players - 1 + players % 2
    if swiss_rounds is None:
        base = math.ceil(math.log2(players))
        swiss_rounds = sorted({r for r in (base, base + 2) if 1 <= r <= max_swiss})
    for r in swiss_rounds:
        if not 1 <= r <= max_swiss:
            raise ValueError(f"a {players}-player Swiss can have 1..{max_swiss} rounds")
    formats = [(f"swiss {r} rounds", "swiss", r) for r in swiss_rounds]
    formats += [("round robin", "roundrobin", None), ("knockout", "knockout", None)]
    acc = {label: {"games": 0, "best": 0, "top3": 0, "rank": 0, "tau": 0.0, "tau_n": 0}
           for label, _, _ in formats}
    for _ in range(trials):
        true = {f"t{i:03d}": 1500.0 + rng.gauss(0, spread) for i in range(players)}
        order = sorted(true, key=lambda p: -true[p])
        true_rank = {p: i + 1 for i, p in enumerate(order)}
        seeded = [(p, true[p] + rng.gauss(0, seed_noise)) for p in true]
        for label, fmt, rounds in formats:
            t = Tournament.create(seeded, fmt, rounds)
            trng = random.Random(rng.random())
            while not t.is_finished():
                t.pair_next_round()
                t.simulate_round(trng, strength=true.__getitem__, draw_rate=draw_rate)
            st = t.standings()
            winner = st[0].name
            a = acc[label]
            a["games"] += sum(len(r["games"]) for r in t.rounds)
            a["best"] += winner == order[0]
            a["top3"] += true_rank[winner] <= 3
            a["rank"] += true_rank[winner]
            tau = kendall_tau([-r.rank for r in st], [true[r.name] for r in st])
            if not math.isnan(tau):
                a["tau"] += tau
                a["tau_n"] += 1
    out = []
    for label, _, _ in formats:
        a = acc[label]
        p = a["best"] / trials
        out.append(FormatResult(label, a["games"] / trials, p, a["top3"] / trials,
                                a["rank"] / trials, a["tau"] / a["tau_n"] if a["tau_n"] else math.nan,
                                math.sqrt(p * (1 - p) / trials)))
    return out
