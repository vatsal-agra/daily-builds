"""Automatic schematic layout for the web panel.

Railway control panels draw track as a *schematic*: horizontal lines in lanes, with
diagonal legs at points. This module works it out from topology alone:

1. orientation: give every element a left-to-right direction consistent with its
   neighbours (BFS over links);
2. x: longest-path layering left to right, so parallel tracks line up between points
   (ties are broken in BFS order, which copes with loops and reversing layouts);
3. lanes: explicit ``lane=`` hints win; otherwise an element inherits its neighbour's
   lane, and the element hanging off a points' reverse leg steps one lane away.

The result gives screen coordinates for every element end, plus the polyline for every
way through every element, which the panel uses to draw track, routes and trains.
"""
from __future__ import annotations

import math
from collections import deque

from .layout import Layout

LANE_H = 70.0
GAP = 26.0
MARGIN_X = 70.0
MARGIN_Y = 70.0


def _width(length: float, kind: str) -> float:
    if kind == "points":
        return 70.0
    return max(90.0, min(260.0, 50.0 + 9.0 * math.sqrt(length)))


def _left_ends(kind: str, orient: int) -> tuple[str, ...]:
    if kind == "track":
        return ("a",) if orient > 0 else ("b",)
    return ("toe",) if orient > 0 else ("n", "r")


def schematic(layout: Layout) -> dict:
    els = layout.elements
    names = list(els)
    # ---- orientation ---------------------------------------------------------------
    orient: dict[str, int] = {}
    for start in names:
        if start in orient:
            continue
        orient[start] = 1
        q = deque([start])
        while q:
            cur = q.popleft()
            for end in els[cur].ends:
                nb = layout.links.get((cur, end))
                if nb is None or nb[0] in orient:
                    continue
                cur_left = end in _left_ends(els[cur].kind, orient[cur])
                # a right end joins the neighbour's left end, and vice versa
                nb_el = els[nb[0]]
                want_left = not cur_left
                o = 1 if (nb[1] in _left_ends(nb_el.kind, 1)) == want_left else -1
                orient[nb[0]] = o
                q.append(nb[0])

    def is_left(el: str, end: str) -> bool:
        return end in _left_ends(els[el].kind, orient[el])

    # ---- x positions -----------------------------------------------------------------
    preds: dict[str, set[str]] = {n: set() for n in names}
    for (el, end), (nel, nend) in layout.links.items():
        if not is_left(el, end) and is_left(nel, nend) and nel != el:
            preds[nel].add(el)
    xl: dict[str, float] = {}
    width = {n: _width(els[n].length, els[n].kind) for n in names}
    indeg = {n: len(preds[n]) for n in names}
    order = deque(sorted((n for n in names if indeg[n] == 0), key=names.index))
    succ: dict[str, set[str]] = {n: set() for n in names}
    for n, ps in preds.items():
        for p in ps:
            succ[p].add(n)
    done = []
    while len(done) < len(names):
        if not order:
            # cycle: break it at the first unplaced element in declaration order
            rest = [n for n in names if n not in done and n not in order]
            order.append(rest[0])
            indeg[rest[0]] = 0
        n = order.popleft()
        if n in done:
            continue
        done.append(n)
        placed = [xl[p] + width[p] + GAP for p in preds[n] if p in xl]
        xl[n] = max(placed) if placed else MARGIN_X
        for s in sorted(succ[n], key=names.index):
            indeg[s] -= 1
            if indeg[s] <= 0 and s not in done:
                order.append(s)
    # stretch each element to meet its right-hand neighbours
    xr = {}
    for n in names:
        rights = [xl[s] - GAP for s in succ[n] if xl[s] - GAP > xl[n] + 20]
        xr[n] = min(rights) if rights else xl[n] + width[n]

    # ---- lanes ----------------------------------------------------------------------
    lane: dict[str, float] = {n: float(els[n].lane) for n in names if els[n].lane is not None}
    if not lane:
        lane[names[0]] = 0.0

    def r_link(cur, end, nb):
        return (els[cur].kind == "points" and end == "r") or (els[nb[0]].kind == "points" and nb[1] == "r")

    while len(lane) < len(names):
        # 1. spread along straight links (same lane) from everything placed so far
        q = deque(n for n in names if n in lane)
        while q:
            cur = q.popleft()
            for end in els[cur].ends:
                nb = layout.links.get((cur, end))
                if nb and nb[0] not in lane and not r_link(cur, end, nb):
                    lane[nb[0]] = lane[cur]
                    q.append(nb[0])
        if len(lane) == len(names):
            break
        # 2. take one diverging (reverse-leg) link: the element on a reverse leg sits a lane out
        stepped = False
        for cur in names:
            if cur not in lane:
                continue
            for end in els[cur].ends:
                nb = layout.links.get((cur, end))
                if nb and nb[0] not in lane:
                    step = 1.0 if (els[cur].kind == "points" and end == "r") else 0.0
                    if els[nb[0]].kind == "points" and nb[1] == "r":
                        step -= 1.0
                    if step == 0.0:  # reverse leg to reverse leg (a crossover): next lane out
                        step = 1.0
                    lane[nb[0]] = lane[cur] + step
                    stepped = True
                    break
            if stepped:
                break
        if not stepped:  # a disconnected piece: put it below everything else
            rest = [n for n in names if n not in lane]
            lane[rest[0]] = max(lane.values()) + 2

    lo = min(lane.values())

    def y_of(lv: float) -> float:
        return MARGIN_Y + (lv - lo) * LANE_H

    # ---- end coordinates ---------------------------------------------------------------
    ends: dict[str, list[float]] = {}
    paths: dict[str, dict[str, list[list[float]]]] = {}
    for n in names:
        e = els[n]
        y = y_of(lane[n])
        L, R = xl[n], xr[n]
        if e.kind == "track":
            a_x, b_x = (L, R) if orient[n] > 0 else (R, L)
            ends[f"{n}.a"] = [a_x, y]
            ends[f"{n}.b"] = [b_x, y]
            paths[n] = {"a>b": [[a_x, y], [b_x, y]], "b>a": [[b_x, y], [a_x, y]]}
        else:
            nb = layout.links.get((n, "r"))
            other = lane[nb[0]] if nb else lane[n] + 1
            if other == lane[n]:
                other = lane[n] + 1
            ry = y_of(lane[n] + (0.5 if other > lane[n] else -0.5))
            toe_x, heel_x = (L, R) if orient[n] > 0 else (R, L)
            knee_x = toe_x + (heel_x - toe_x) * 0.3
            ends[f"{n}.toe"] = [toe_x, y]
            ends[f"{n}.n"] = [heel_x, y]
            ends[f"{n}.r"] = [heel_x, ry]
            toe, nn, rr, knee = [toe_x, y], [heel_x, y], [heel_x, ry], [knee_x, y]
            paths[n] = {
                "toe>n": [toe, nn],
                "n>toe": [nn, toe],
                "toe>r": [toe, knee, rr],
                "r>toe": [rr, knee, toe],
            }
    # boundaries / buffers / signals
    boundaries = {name: ends[f"{el}.{end}"] for (el, end), name in layout.boundaries.items()}
    buffers = {f"{el}.{end}": ends[f"{el}.{end}"] for el, end in layout.buffers}
    signals = {}
    for s in layout.signals.values():
        x, y = ends[f"{s.element}.{s.end}"]
        # travel direction leaving through this end: towards +x if it is a right end
        right = not is_left(s.element, s.end)
        signals[s.name] = {"x": x, "y": y, "dir": 1 if right else -1}
    xs = [p[0] for p in ends.values()]
    ys = [p[1] for p in ends.values()]
    return {
        "ends": ends,
        "paths": paths,
        "boundaries": boundaries,
        "buffers": buffers,
        "signals": signals,
        "labels": {n: [(xl[n] + xr[n]) / 2, y_of(lane[n])] for n in names},
        "width": max(xs) + MARGIN_X,
        "height": max(ys) + MARGIN_Y,
        "min_x": min(xs) - MARGIN_X,
        "min_y": min(ys) - MARGIN_Y,
    }
