"""Tournament engine: Swiss, round robin and knockout, with persistent JSON state.

Swiss pairing is solved as a maximum-weight perfect matching (blossom.py) on
the complete graph of players (plus a BYE vertex if the field is odd).  Edge
weights encode a strict lexicographic priority, from most to least
important:

1. no rematches (and nobody gets a second bye);
2. minimise the sum of squared score differences between opponents;
3. avoid pairing two players who both need the same colour;
4. inside a score group, pair the top half against the bottom half
   (1 v n/2+1, 2 v n/2+2, ... — the FIDE Dutch shape).

Each tier's weight exceeds the largest possible total of all tiers below it,
so the matching optimises them in order.  The BYE goes to a low-scoring,
low-ranked player who has not had one.

Round robin uses Berger tables (circle method).  Knockout uses standard
seeding (1 v 16, 8 v 9, ...) with byes for the top seeds when the field is
not a power of two.
"""

from __future__ import annotations

import json
import math
import os
import random
from dataclasses import dataclass

from .blossom import max_weight_matching

FORMATS = ("swiss", "roundrobin", "knockout")
RESULTS = {"1-0": (1.0, 0.0), "0-1": (0.0, 1.0), "1/2-1/2": (0.5, 0.5)}
ALIASES = {"1/2": "1/2-1/2", "1/2-1/2": "1/2-1/2", "draw": "1/2-1/2", "=": "1/2-1/2", "½-½": "1/2-1/2",
           "0.5-0.5": "1/2-1/2", "1-0": "1-0", "0-1": "0-1", "win": "1-0", "loss": "0-1"}


class TournamentError(ValueError):
    pass


def normalise_result(text: str) -> str:
    t = text.strip().lower().replace(" ", "")
    if t in ALIASES:
        return ALIASES[t]
    raise TournamentError(f"unknown result {text!r} (use 1-0, 0-1 or 1/2)")


def flip(result: str) -> str:
    return {"1-0": "0-1", "0-1": "1-0"}.get(result, result)


@dataclass
class Standing:
    rank: int
    name: str
    score: float
    games: int
    wins: int
    draws: int
    losses: int
    buchholz: float
    sonneborn: float
    rating: float
    note: str = ""
    reached: float = 0.0     # knockout: round reached (champion = rounds + 1)


def seeding_order(size: int) -> list[int]:
    """Bracket slot order for seeds 1..size (size a power of two)."""
    order = [1]
    while len(order) < size:
        m = 2 * len(order) + 1
        order = [x for s in order for x in (s, m - s)]
    return order


class Tournament:
    def __init__(self, data: dict) -> None:
        self.data = data

    # -- construction / persistence ----------------------------------------------
    @classmethod
    def create(cls, players: list[tuple[str, float]], fmt: str = "swiss",
               rounds: int | None = None, name: str = "Tournament",
               bye_points: float | None = None) -> "Tournament":
        if fmt not in FORMATS:
            raise TournamentError(f"unknown format {fmt!r}; choose from {', '.join(FORMATS)}")
        names = [p for p, _ in players]
        if len(names) < 2:
            raise TournamentError("a tournament needs at least two players")
        dup = {n for n in names if names.count(n) > 1}
        if dup:
            raise TournamentError(f"duplicate player name(s): {', '.join(sorted(dup))}")
        if "BYE" in names:
            raise TournamentError("'BYE' is reserved")
        n = len(names)
        if bye_points is None:
            bye_points = 1.0 if fmt == "swiss" else 0.0
        elif fmt != "swiss" and bye_points != 0:
            raise TournamentError(f"--bye-points only applies to Swiss; in a {fmt} a bye is worth nothing")
        if bye_points not in (0.0, 0.5, 1.0):
            raise TournamentError("bye points must be 0, 0.5 or 1")
        seeded = sorted(players, key=lambda pr: (-pr[1], pr[0]))
        data = {
            "name": name, "format": fmt, "bye_points": bye_points,
            "players": [{"name": p, "rating": r, "seed": i + 1} for i, (p, r) in enumerate(seeded)],
            "rounds": [],
        }
        if fmt == "swiss":
            if rounds is None:
                rounds = max(1, math.ceil(math.log2(n)))
            if not 1 <= rounds <= n - 1 + (n % 2):
                raise TournamentError(
                    f"a {n}-player Swiss can have at most {n - 1 + (n % 2)} rounds "
                    "(any more and someone must meet an opponent twice)")
        elif fmt == "roundrobin":
            data["schedule"] = berger_schedule([p["name"] for p in data["players"]])
            full = len(data["schedule"])
            if rounds is not None and rounds not in (full,):
                raise TournamentError(f"a {n}-player round robin has exactly {full} rounds")
            rounds = full
        else:
            size = 1 << (n - 1).bit_length()
            full = size.bit_length() - 1
            if rounds is not None and rounds != full:
                raise TournamentError(f"a {n}-player knockout has exactly {full} rounds")
            rounds = full
        data["rounds_planned"] = rounds
        return cls(data)

    @classmethod
    def load(cls, path: str) -> "Tournament":
        try:
            with open(path, encoding="utf-8") as fh:
                data = json.load(fh)
        except OSError as e:
            raise TournamentError(f"cannot read {path}: {e.strerror}") from None
        except json.JSONDecodeError as e:
            raise TournamentError(f"{path} is not valid tournament JSON: {e}") from None
        problem = cls._validate(data)
        if problem:
            raise TournamentError(f"{path} is not a valid Podium tournament file: {problem}")
        return cls(data)

    @staticmethod
    def _validate(data) -> str | None:
        if not isinstance(data, dict):
            return "top level is not an object"
        if data.get("format") not in FORMATS:
            return "missing or unknown 'format'"
        for key, typ in (("players", list), ("rounds", list), ("rounds_planned", int),
                         ("bye_points", (int, float)), ("name", str)):
            if not isinstance(data.get(key), typ):
                return f"missing or malformed {key!r}"
        names = set()
        for p in data["players"]:
            if not (isinstance(p, dict) and isinstance(p.get("name"), str)
                    and isinstance(p.get("rating"), (int, float)) and isinstance(p.get("seed"), int)):
                return "malformed player entry"
            names.add(p["name"])
        if len(names) != len(data["players"]) or len(names) < 2:
            return "player names must be unique and at least two"
        for k, rnd in enumerate(data["rounds"], 1):
            if not isinstance(rnd, dict) or not isinstance(rnd.get("games"), list):
                return f"round {k} is malformed"
            for g in rnd["games"]:
                if not (isinstance(g, dict) and g.get("white") in names and g.get("black") in names
                        and (g.get("result") is None or g.get("result") in RESULTS)):
                    return f"round {k} has a malformed game"
            if any(b not in names for b in rnd.get("byes", [])):
                return f"round {k} has an unknown bye player"
        if data["format"] == "roundrobin" and not isinstance(data.get("schedule"), list):
            return "round robin without a schedule"
        if data["format"] == "knockout" and data["rounds"] and not isinstance(data["rounds"][-1].get("slots"), list):
            return "knockout round without bracket slots"
        return None

    def save(self, path: str) -> None:
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(self.data, fh, indent=2)
            fh.write("\n")
        os.replace(tmp, path)

    # -- basic queries --------------------------------------------------------------
    @property
    def fmt(self) -> str:
        return self.data["format"]

    @property
    def rounds(self) -> list[dict]:
        return self.data["rounds"]

    @property
    def names(self) -> list[str]:
        return [p["name"] for p in self.data["players"]]

    def rating(self, name: str) -> float:
        for p in self.data["players"]:
            if p["name"] == name:
                return p["rating"]
        raise TournamentError(f"no player {name!r}")

    def round_complete(self, rnd: dict) -> bool:
        return all(g["result"] is not None for g in rnd["games"])

    def is_finished(self) -> bool:
        return (len(self.rounds) == self.data["rounds_planned"]
                and all(self.round_complete(r) for r in self.rounds))

    def history(self):
        """Per player: list of (opponent or None for bye, colour, points)."""
        h: dict[str, list] = {n: [] for n in self.names}
        for rnd in self.rounds:
            for g in rnd["games"]:
                w, b, res = g["white"], g["black"], g["result"]
                if res is None:
                    h[w].append((b, "W", None))
                    h[b].append((w, "B", None))
                else:
                    pw, pb = RESULTS[res]
                    h[w].append((b, "W", pw))
                    h[b].append((w, "B", pb))
            for bye in rnd.get("byes", []):
                h[bye].append((None, "-", rnd.get("bye_points", self.data["bye_points"])))
        return h

    def scores(self) -> dict[str, float]:
        return {n: sum(pts for _, _, pts in games if pts is not None)
                for n, games in self.history().items()}

    # -- pairing ---------------------------------------------------------------------
    def pair_next_round(self) -> dict:
        if self.rounds and not self.round_complete(self.rounds[-1]):
            missing = [f"{g['white']}-{g['black']}" for g in self.rounds[-1]["games"] if g["result"] is None]
            raise TournamentError(
                f"round {len(self.rounds)} is not finished; missing: {', '.join(missing)}")
        if len(self.rounds) >= self.data["rounds_planned"]:
            raise TournamentError("all rounds have been played; the tournament is over")
        if self.fmt == "swiss":
            rnd = self._pair_swiss()
        elif self.fmt == "roundrobin":
            rnd = self._pair_roundrobin()
        else:
            rnd = self._pair_knockout()
        self.rounds.append(rnd)
        return rnd

    def _colour_pref(self, games) -> int:
        cols = [c for _, c, _ in games if c in "WB"]
        if not cols:
            return 0
        diff = cols.count("W") - cols.count("B")
        if diff <= -2 or cols[-2:] == ["B", "B"]:
            return 2
        if diff >= 2 or cols[-2:] == ["W", "W"]:
            return -2
        if diff < 0 or (diff == 0 and cols[-1] == "B"):
            return 1
        if diff > 0 or (diff == 0 and cols[-1] == "W"):
            return -1
        return 0

    def _pair_swiss(self) -> dict:
        hist = self.history()
        scores = self.scores()
        seed = {p["name"]: p["seed"] for p in self.data["players"]}
        order = sorted(self.names, key=lambda n: (-scores[n], seed[n]))
        n = len(order)
        rank = {name: i for i, name in enumerate(order)}
        s2 = {name: int(round(2 * scores[name])) for name in order}
        group_size: dict[int, int] = {}
        for name in order:
            group_size[s2[name]] = group_size.get(s2[name], 0) + 1
        pref = {name: self._colour_pref(hist[name]) for name in order}
        played = {name: {o for o, _, _ in hist[name] if o is not None} for name in order}
        had_bye = {name: any(o is None for o, _, _ in hist[name]) for name in order}

        maxd = max(s2.values()) + 2
        maxs = max(s2.values())
        rounds_left = self.data["rounds_planned"] - len(self.rounds) - 1

        def strong_clash(x: str, y: str) -> bool:
            return pref[x] * pref[y] > 0 and abs(pref[x]) == 2 and abs(pref[y]) == 2

        def build(forbidden: set) -> list[tuple[int, int, int]]:
            # Per-edge tier values, most important first.  Every perfect matching
            # has the same number of edges (and exactly one bye edge if n is odd),
            # so summing each tier separately and stacking the tiers with
            # multipliers larger than everything below gives a strict
            # lexicographic optimum.
            raw = []
            for a in range(n):
                for b in range(a + 1, n):
                    x, y = order[a], order[b]
                    d = s2[x] - s2[y]
                    mild = 1 if pref[x] * pref[y] > 0 and not strong_clash(x, y) else 0
                    shape = 0
                    if s2[x] == s2[y]:
                        g = group_size[s2[x]]
                        shape = 4 * n * n - (2 * abs(rank[x] - rank[y]) - g) ** 2
                    legal = y not in played[x] and frozenset((x, y)) not in forbidden
                    raw.append((a, b, [int(legal), 0, int(not strong_clash(x, y)),
                                       maxd * maxd - d * d, 1 - mild, shape]))
            if n % 2:
                for a in range(n):
                    x = order[a]
                    # bye: to someone without one, from the lowest score group,
                    # lowest-ranked inside it
                    raw.append((a, n, [int(not had_bye[x]), maxs - s2[x], 1, maxd * maxd, 1, rank[x]]))
            ntiers = 6
            mult = [1] * ntiers
            for t in range(ntiers - 2, -1, -1):
                below = sum(max(r[2][k] for r in raw) * mult[k] for k in range(t + 1, ntiers))
                mult[t] = (n // 2 + 1) * below + 1
            return [(a, b, sum(v * m for v, m in zip(vals, mult))) for a, b, vals in raw]

        def feasible_next(mate: list[int]) -> bool:
            """Can the round after this one still be paired without violations?"""
            if rounds_left <= 0:
                return True
            used = {frozenset((order[a], order[mate[a]])) for a in range(n) if mate[a] < n}
            bye_now = {order[a] for a in range(n) if mate[a] == n}
            e = [(a, b, 1) for a in range(n) for b in range(a + 1, n)
                 if order[b] not in played[order[a]] and frozenset((order[a], order[b])) not in used]
            if n % 2:
                e += [(a, n, 1) for a in range(n) if not had_bye[order[a]] and order[a] not in bye_now]
            m2 = max_weight_matching(e, maxcardinality=True) if e else []
            return len(e) > 0 and sum(1 for v in m2 if v >= 0) == n + n % 2

        def clean(mate: list[int]) -> bool:
            for a in range(n):
                m = mate[a]
                if m == n and had_bye[order[a]]:
                    return False
                if 0 <= m < n and order[m] in played[order[a]]:
                    return False
            return True

        mate = max_weight_matching(build(set()), maxcardinality=True)
        if clean(mate) and not feasible_next(mate):
            # one-round lookahead: demote one pairing at a time and keep the best
            # alternative that is still clean and leaves next round pairable
            for a in range(n):
                b = mate[a]
                if not a < b < n:
                    continue
                alt = max_weight_matching(build({frozenset((order[a], order[b]))}), maxcardinality=True)
                if clean(alt) and feasible_next(alt):
                    mate = alt
                    break
        games, byes, rematches, repeat_byes = [], [], 0, 0
        done = set()
        for a in range(n):
            m = mate[a]
            if a in done:
                continue
            if m == n:
                byes.append(order[a])
                if had_bye[order[a]]:
                    repeat_byes += 1
                done.add(a)
                continue
            if m < 0:
                raise TournamentError("internal error: matching left a player unpaired")
            done.update((a, m))
            x, y = order[a], order[m]
            if y in played[x]:
                rematches += 1
            games.append(self._orient(x, y, pref, rank, len(games)))
        games.sort(key=lambda g: min(rank[g["white"]], rank[g["black"]]))
        rnd = {"games": games, "byes": byes}
        if rematches:
            rnd["rematches"] = rematches
        if repeat_byes:
            rnd["repeat_byes"] = repeat_byes
        return rnd

    @staticmethod
    def _orient(x: str, y: str, pref, rank, board: int) -> dict:
        px, py = pref[x], pref[y]
        if px > py:
            white = x
        elif py > px:
            white = y
        else:
            top, bottom = (x, y) if rank[x] < rank[y] else (y, x)
            if px == 0:                         # first round: alternate boards
                white = top if board % 2 == 0 else bottom
            else:                               # same need: higher-ranked gets it
                white = top if px > 0 else bottom
        black = y if white == x else x
        return {"white": white, "black": black, "result": None}

    def _pair_roundrobin(self) -> dict:
        sched = self.data["schedule"][len(self.rounds)]
        games, byes = [], []
        for w, b in sched:
            if w is None or b is None:
                byes.append(w or b)
            else:
                games.append({"white": w, "black": b, "result": None})
        # in a round robin a bye earns nothing: everyone sits out exactly once
        return {"games": games, "byes": byes, "bye_points": 0.0}

    def _pair_knockout(self) -> dict:
        if not self.rounds:
            names = self.names               # already in seed order
            size = 1 << (len(names) - 1).bit_length()
            slots = [names[s - 1] if s <= len(names) else None for s in seeding_order(size)]
        else:
            slots = self.data["advancing"]
        games, byes = [], []
        for i in range(0, len(slots), 2):
            a, b = slots[i], slots[i + 1]
            if b is None:
                byes.append(a)
            elif a is None:
                byes.append(b)
            else:
                games.append({"white": a, "black": b, "result": None, "slot": i // 2})
        rnd = {"games": games, "byes": byes, "bye_points": 0.0, "slots": slots}
        return rnd

    # -- results ---------------------------------------------------------------------
    def record(self, a: str, b: str, result: str, round_no: int | None = None) -> dict:
        res = normalise_result(result)
        if not self.rounds:
            raise TournamentError("no round has been paired yet (run 'pair' first)")
        idx = len(self.rounds) - 1 if round_no is None else round_no - 1
        if not 0 <= idx < len(self.rounds):
            raise TournamentError(f"round {round_no} does not exist")
        if self.fmt == "knockout":
            if res == "1/2-1/2":
                raise TournamentError("knockout games need a winner (play a tiebreak and record it)")
            if idx != len(self.rounds) - 1:
                raise TournamentError("knockout results can only be changed in the current round")
        for g in self.rounds[idx]["games"]:
            if (g["white"], g["black"]) == (a, b):
                g["result"] = res
                break
            if (g["white"], g["black"]) == (b, a):
                g["result"] = flip(res)
                break
        else:
            for k, rnd in enumerate(self.rounds):
                if any({g["white"], g["black"]} == {a, b} for g in rnd["games"]):
                    raise TournamentError(
                        f"{a} and {b} are not paired in round {idx + 1}; they met in round "
                        f"{k + 1} — add '--round {k + 1}' to correct that result")
            for name in (a, b):
                if name not in self.names:
                    raise TournamentError(f"no player named {name!r} in this tournament")
            raise TournamentError(f"{a} and {b} are not paired in round {idx + 1}")
        if self.fmt == "knockout" and self.round_complete(self.rounds[idx]):
            self._advance()
        return g

    def _advance(self) -> None:
        rnd = self.rounds[-1]
        slots = rnd["slots"]
        nxt = []
        winners = {}
        for g in rnd["games"]:
            winners[g["slot"]] = g["white"] if g["result"] == "1-0" else g["black"]
        for i in range(0, len(slots), 2):
            a, b = slots[i], slots[i + 1]
            nxt.append(winners.get(i // 2, a if b is None else b))
        self.data["advancing"] = nxt

    def simulate_round(self, rng: random.Random, strength=None, draw_rate: float = 0.0) -> None:
        """Fill every open game of the current round with a simulated result.

        ``strength(name)`` returns an Elo-scale rating (default: seeding rating).
        Draws happen with probability ``draw_rate`` scaled by closeness.
        """
        if not self.rounds:
            raise TournamentError("no round has been paired yet")
        strength = strength or self.rating
        for g in self.rounds[-1]["games"]:
            if g["result"] is not None:
                continue
            e = 1.0 / (1.0 + 10 ** ((strength(g["black"]) - strength(g["white"])) / 400))
            pd = 0.0 if self.fmt == "knockout" else draw_rate * (1 - abs(2 * e - 1))
            u = rng.random()
            if u < pd:
                res = "1/2-1/2"
            elif u < pd + (1 - pd) * e:
                res = "1-0"
            else:
                res = "0-1"
            self.record(g["white"], g["black"], res)

    # -- standings ---------------------------------------------------------------------
    def standings(self) -> list[Standing]:
        if self.fmt == "knockout":
            return self._knockout_standings()
        hist = self.history()
        scores = self.scores()
        total_rounds = self.data["rounds_planned"]
        # FIDE virtual opponent for an unplayed round R (Swiss bye):
        #   Sv = score before R + (1 - points from the bye) + 0.5 * (rounds - R)
        virtual: dict[str, list[tuple[float, float]]] = {n: [] for n in self.names}
        running = {n: 0.0 for n in self.names}
        for k, rnd in enumerate(self.rounds, 1):
            bp = rnd.get("bye_points", self.data["bye_points"])
            for bye in rnd.get("byes", []):
                if self.fmt == "swiss":
                    sv = running[bye] + (1.0 - bp) + 0.5 * (total_rounds - k)
                    virtual[bye].append((sv, bp))
            for g in rnd["games"]:
                if g["result"] is not None:
                    pw, pb = RESULTS[g["result"]]
                    running[g["white"]] += pw
                    running[g["black"]] += pb
            for bye in rnd.get("byes", []):
                running[bye] += bp
        rows = []
        for n, games in hist.items():
            real = [(o, p) for o, _, p in games if o is not None and p is not None]
            buch = sum(scores[o] for o, _ in real) + sum(sv for sv, _ in virtual[n])
            sb = sum(scores[o] * p for o, p in real) + sum(sv * p for sv, p in virtual[n])
            rows.append(Standing(0, n, scores[n], len(real), sum(1 for _, p in real if p == 1),
                                 sum(1 for _, p in real if p == 0.5), sum(1 for _, p in real if p == 0),
                                 buch, sb, self.rating(n)))
        rows.sort(key=lambda r: (-r.score, -r.buchholz, -r.sonneborn, -r.rating, r.name))
        for i, r in enumerate(rows):
            r.rank = i + 1
        return rows

    def _knockout_standings(self) -> list[Standing]:
        hist = self.history()
        out_round = {}
        for k, rnd in enumerate(self.rounds):
            for g in rnd["games"]:
                if g["result"] is not None:
                    loser = g["black"] if g["result"] == "1-0" else g["white"]
                    out_round[loser] = k + 1
        total = self.data["rounds_planned"]
        rows = []
        for n, games in hist.items():
            real = [(o, p) for o, _, p in games if o is not None and p is not None]
            if n in out_round:
                note = f"out in round {out_round[n]}"
                reach = out_round[n]
            elif self.is_finished():
                note, reach = "champion", total + 1
            else:
                note, reach = "still in", total + 0.5
            rows.append(Standing(0, n, float(sum(p for _, p in real)), len(real),
                                 sum(1 for _, p in real if p == 1), 0,
                                 sum(1 for _, p in real if p == 0), 0.0, 0.0, self.rating(n), note))
            rows[-1].reached = reach
        rows.sort(key=lambda r: (-r.reached, -r.rating, r.name))
        for i, r in enumerate(rows):
            r.rank = i + 1
        return rows

    def winner(self) -> str | None:
        if not self.is_finished():
            return None
        return self.standings()[0].name

    # -- export ----------------------------------------------------------------------
    def to_match_text(self) -> str:
        """Finished games as a Podium match file; one period per round, white = home."""
        lines = [f"# {self.data['name']} ({self.fmt})"]
        for k, rnd in enumerate(self.rounds):
            lines.append(f"@ round {k + 1}")
            for g in rnd["games"]:
                if g["result"] is None:
                    continue
                w, b = g["white"], g["black"]
                if g["result"] == "1-0":
                    lines.append(f"*{w} > {b}")
                elif g["result"] == "0-1":
                    lines.append(f"{b} > *{w}")
                else:
                    lines.append(f"*{w} = {b}")
        return "\n".join(lines) + "\n"


def berger_schedule(names: list[str]) -> list[list[tuple]]:
    """Round-robin rounds by the circle method; None marks the bye."""
    p: list = list(names)
    if len(p) % 2:
        # the bye takes the fixed slot: every real player then rotates and the
        # colours alternate perfectly (equal whites and blacks for everyone)
        p.insert(0, None)
    n = len(p)
    rounds = []
    for r in range(n - 1):
        pairs = []
        for i in range(n // 2):
            a, b = p[i], p[n - 1 - i]
            if i == 0:
                pair = (a, b) if r % 2 == 0 else (b, a)
            else:
                pair = (a, b) if i % 2 == 0 else (b, a)
            pairs.append(pair)
        rounds.append(pairs)
        p = [p[0]] + [p[-1]] + p[1:-1]
    return rounds


def load_players(path: str) -> list[tuple[str, float]]:
    """Players file: one ``name [rating]`` per line; '#' comments allowed."""
    from .matches import NAME_RE
    out = []
    try:
        fh = open(path, encoding="utf-8")
    except OSError as e:
        raise TournamentError(f"cannot read {path}: {e.strerror}") from None
    with fh:
        for lineno, raw in enumerate(fh, 1):
            line = raw.split("#", 1)[0].strip()
            if not line:
                continue
            parts = line.split()
            if len(parts) > 2 or not NAME_RE.match(parts[0]):
                raise TournamentError(f"{path}:{lineno}: expected 'name [rating]', got {line!r}")
            try:
                rating = float(parts[1]) if len(parts) == 2 else 1500.0
            except ValueError:
                raise TournamentError(f"{path}:{lineno}: rating {parts[1]!r} is not a number") from None
            if not math.isfinite(rating):
                raise TournamentError(f"{path}:{lineno}: rating must be finite")
            out.append((parts[0], rating))
    return out
