"""Spatial voting lab: Yee diagrams and Monte Carlo method statistics.

Voters and candidates live in the unit square.  Each voter ranks candidates by
Euclidean distance (closer = better).  Cardinal methods get *honest normalised
scores*: the voter's nearest candidate gets the maximum, the farthest gets 0,
the rest linearly in between (rounded to integers 0..max).

A Yee diagram colours each point of the square by who wins when a Gaussian
cloud of voters is centred there.  The same voter offsets are reused at every
pixel, so the picture is a deterministic function of (candidates, method, seed).
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass

from .png import encode_png
from .profile import Ballot, Profile, ranking_from_scores
from .single import METHODS, MethodError, canonical

PALETTE = [(37, 99, 235), (220, 38, 38), (22, 163, 74), (217, 119, 6), (147, 51, 234),
           (8, 145, 178), (219, 39, 119), (101, 163, 13), (71, 85, 105), (234, 88, 12)]


@dataclass
class Cand:
    name: str
    x: float
    y: float


def offsets(voters: int, sigma: float, seed: int) -> list[tuple[float, float]]:
    rng = random.Random(seed)
    return [(rng.gauss(0, sigma), rng.gauss(0, sigma)) for _ in range(voters)]


def profiles_from_utilities(names: list[str], utils: list[list[float]], max_score: int = 10):
    """Build (ranked, score) profiles from per-voter utilities (higher = better)."""
    n = len(names)
    rk: dict = {}
    sc: dict = {}
    for u in utils:
        order = tuple(sorted(range(n), key=lambda c: (-u[c], c)))
        rk[order] = rk.get(order, 0) + 1
        hi, lo = max(u), min(u)
        if hi - lo < 1e-12:
            s = tuple([max_score] * n)
        else:
            s = tuple(int(round(max_score * (u[c] - lo) / (hi - lo))) for c in range(n))
        sc[s] = sc.get(s, 0) + 1
    ranked = Profile(list(names), [Ballot(tuple(frozenset([c]) for c in o), w) for o, w in rk.items()], "ranked")
    score = Profile(list(names), [Ballot(ranking_from_scores(s), w, s) for s, w in sc.items()], "score", max_score)
    return ranked, score


def _is_cardinal(key: str) -> bool:
    return METHODS[key][2] == "cardinal"


def winner_at(key: str, cands: list[Cand], cx: float, cy: float, offs) -> tuple[int, bool]:
    utils = [[-math.hypot(cx + dx - c.x, cy + dy - c.y) for c in cands] for dx, dy in offs]
    ranked, score = profiles_from_utilities([c.name for c in cands], utils)
    r = METHODS[key][0](score if _is_cardinal(key) else ranked)
    return r.winner, bool(r.tiebreaks)


def validate_cands(cands: list[Cand]) -> None:
    if not 2 <= len(cands) <= len(PALETTE):
        raise MethodError(f"need between 2 and {len(PALETTE)} candidates")
    if len({c.name for c in cands}) != len(cands):
        raise MethodError("candidate names must be distinct")
    for c in cands:
        if not (0 <= c.x <= 1 and 0 <= c.y <= 1) or math.isnan(c.x) or math.isnan(c.y):
            raise MethodError(f"candidate {c.name} must lie in the unit square [0,1]x[0,1]")


def yee_grid(cands: list[Cand], method: str, res: int = 64, sigma: float = 0.2, voters: int = 120,
             seed: int = 1) -> tuple[list[list[int]], list[list[bool]]]:
    key = canonical(method)
    validate_cands(cands)
    if not 4 <= res <= 256:
        raise MethodError("resolution must be between 4 and 256")
    if not 0.01 <= sigma <= 1:
        raise MethodError("sigma must be between 0.01 and 1")
    if not 5 <= voters <= 2000:
        raise MethodError("voters must be between 5 and 2000")
    offs = offsets(voters, sigma, seed)
    grid, ties = [], []
    for j in range(res):
        cy = 1 - (j + 0.5) / res           # row 0 is the top of the image
        row, trow = [], []
        for i in range(res):
            w, t = winner_at(key, cands, (i + 0.5) / res, cy, offs)
            row.append(w)
            trow.append(t)
        grid.append(row)
        ties.append(trow)
    return grid, ties


def render_yee(grid, ties, cands: list[Cand], scale: int = 4, markers: bool = True) -> bytes:
    res = len(grid)
    size = res * scale
    px = [[(0, 0, 0)] * size for _ in range(size)]
    for j in range(res):
        for i in range(res):
            r, g, b = PALETTE[grid[j][i]]
            if ties[j][i]:                  # tie-broken cells: hatched darker
                r, g, b = (r * 6 // 10, g * 6 // 10, b * 6 // 10)
            col = (r, g, b)
            for yy in range(j * scale, (j + 1) * scale):
                rowp = px[yy]
                for xx in range(i * scale, (i + 1) * scale):
                    rowp[xx] = col
    rad = max(4, size // 40)
    for k, c in enumerate(cands if markers else []):
        cx, cy = c.x * size, (1 - c.y) * size
        for yy in range(max(0, int(cy - rad - 2)), min(size, int(cy + rad + 3))):
            for xx in range(max(0, int(cx - rad - 2)), min(size, int(cx + rad + 3))):
                d = math.hypot(xx + 0.5 - cx, yy + 0.5 - cy)
                if d <= rad - 2:
                    px[yy][xx] = PALETTE[k]
                elif d <= rad:
                    px[yy][xx] = (255, 255, 255)
                elif d <= rad + 1.5:
                    px[yy][xx] = (17, 24, 39)
    return encode_png(size, size, px)


def yee_png(cands, method, res=64, sigma=0.2, voters=120, seed=1, scale=4, markers=True) -> tuple[bytes, dict]:
    grid, ties = yee_grid(cands, method, res, sigma, voters, seed)
    share = {c.name: 0 for c in cands}
    for row in grid:
        for w in row:
            share[cands[w].name] += 1
    total = res * res
    stats = {"area": {k: v / total for k, v in share.items()},
             "tie_cells": sum(sum(r) for r in ties) / total}
    return render_yee(grid, ties, cands, scale, markers), stats


# ------------------------------------------------------------- Monte Carlo

def simulate(model: str = "spatial", trials: int = 200, voters: int = 51, ncand: int = 4,
             methods=None, seed: int = 1, sigma: float = 0.25) -> dict:
    if model not in ("spatial", "impartial"):
        raise MethodError("model must be 'spatial' or 'impartial'")
    if not 1 <= trials <= 100000 or not 1 <= voters <= 10000 or not 2 <= ncand <= 10:
        raise MethodError("trials 1..100000, voters 1..10000, candidates 2..10")
    keys = [canonical(m) for m in (methods or METHODS)]
    rng = random.Random(seed)
    names = [chr(65 + i) for i in range(ncand)]
    stats = {k: {"cw_hits": 0, "ties": 0, "util_gain": 0.0, "wins": [0] * ncand} for k in keys}
    agree = {a: {b: 0 for b in keys} for a in keys}
    cw_trials = 0
    best_gain = 0.0
    for _ in range(trials):
        if model == "impartial":
            utils = [[rng.random() for _ in range(ncand)] for _ in range(voters)]
        else:
            cpos = [(rng.random(), rng.random()) for _ in range(ncand)]
            vpos = [(0.5 + rng.gauss(0, sigma), 0.5 + rng.gauss(0, sigma)) for _ in range(voters)]
            utils = [[-math.hypot(vx - cx, vy - cy) for cx, cy in cpos] for vx, vy in vpos]
        ranked, score = profiles_from_utilities(names, utils)
        cw = ranked.condorcet_winner()
        if cw is not None:
            cw_trials += 1
        U = [sum(u[c] for u in utils) for c in range(ncand)]
        avg = sum(U) / ncand
        best_gain += max(U) - avg
        winners = {}
        for k in keys:
            r = METHODS[k][0](score if _is_cardinal(k) else ranked)
            w = r.winner
            winners[k] = w
            s = stats[k]
            s["wins"][w] += 1
            s["util_gain"] += U[w] - avg
            if r.tiebreaks:
                s["ties"] += 1
            if cw is not None and w == cw:
                s["cw_hits"] += 1
        for a in keys:
            for b in keys:
                if winners[a] == winners[b]:
                    agree[a][b] += 1
    rows = []
    for k in keys:
        s = stats[k]
        rows.append({"method": k, "label": METHODS[k][1],
                     "condorcet_efficiency": s["cw_hits"] / cw_trials if cw_trials else None,
                     "vse": s["util_gain"] / best_gain if best_gain else None,
                     "tie_rate": s["ties"] / trials})
    return {"model": model, "trials": trials, "voters": voters, "candidates": ncand, "seed": seed,
            "condorcet_winner_rate": cw_trials / trials, "rows": rows,
            "agreement": {a: {b: agree[a][b] / trials for b in keys} for a in keys}}


def format_simulation(res: dict) -> str:
    out = [f"{res['trials']} {res['model']} elections, {res['voters']} voters, {res['candidates']} candidates "
           f"(seed {res['seed']}); Condorcet winner existed in {res['condorcet_winner_rate']:.1%}"]
    out.append(f"  {'method':<22} {'Condorcet eff.':>14} {'VSE':>7} {'tie-breaks':>10}")
    for r in sorted(res["rows"], key=lambda r: -(r["vse"] if r["vse"] is not None else -9)):
        ce = f"{r['condorcet_efficiency']:.1%}" if r["condorcet_efficiency"] is not None else "-"
        vse = f"{r['vse']:.3f}" if r["vse"] is not None else "-"
        out.append(f"  {r['label']:<22} {ce:>14} {vse:>7} {r['tie_rate']:>10.1%}")
    out.append("  VSE = (utility of winner - average) / (best possible - average), summed over trials")
    return "\n".join(out)
