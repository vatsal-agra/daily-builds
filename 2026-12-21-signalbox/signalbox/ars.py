"""Automatic Route Setting (ARS).

Every tick, each running train with a destination looks ahead for the next signal on its
path. Within ``lookahead`` metres of it, ARS works out every route sequence from that
signal to the destination and requests the first route of the shortest sequence the
interlocking will grant. ARS can only *ask*. Every request still passes through the
interlocking's safety checks, so a bad ARS decision costs time, never safety.

ARS also watches for deadlock. A train that wants a route but finds every candidate
blocked waits for the trains holding the sections it needs. A cycle in that wait-for
graph means no train in it can ever move, and ARS reports it.
"""
from __future__ import annotations

from collections import deque

from .tablegen import InterlockingTable


class ARS:
    def __init__(self, table: InterlockingTable, lookahead: float = 900.0, confirm: float = 120.0,
                 hops: int = 2):
        self.confirm = confirm
        self.hops = hops
        self.table = table
        self.layout = table.layout
        self.lookahead = lookahead
        self.waiting: dict[str, dict] = {}  # train -> {"signal", "since", "blockers", "reason"}
        self.deadlocks: list[tuple[float, list[str]]] = []
        self.set_count: dict[str, int] = {}
        self.wait_time: dict[str, float] = {}
        self.unroutable: set[tuple[str, str]] = set()
        self._plans: dict[tuple[str, str], list[list[str]]] = {}

    # ---- planning -----------------------------------------------------------------
    def plans(self, signal: str, dest: str) -> list[list[str]]:
        """All simple route sequences from ``signal`` to ``dest``, shortest (metres) first."""
        key = (signal, dest)
        if key in self._plans:
            return self._plans[key]
        out = []
        q = deque([(signal, [], 0.0, frozenset([signal]))])
        while q and len(out) < 32:
            sig, seq, dist, seen = q.popleft()
            for r in self.table.routes_from(sig):
                length = sum(self.layout.elements[s].length for s in r.sections)
                if r.exit_kind in ("boundary", "buffer"):
                    if r.exit == dest:
                        out.append((dist + length, seq + [r.id]))
                elif r.exit not in seen and len(seq) < 24:
                    q.append((r.exit, seq + [r.id], dist + length, seen | {r.exit}))
        out.sort(key=lambda x: (x[0], x[1]))
        self._plans[key] = [seq for _, seq in out]
        return self._plans[key]

    def next_signal(self, sim, tr) -> tuple[str, float] | None:
        """First signal ahead of the train's head, following current point settings."""
        from .sim import OUTSIDE

        el, entry, _ = tr.trail[-1]
        if el == OUTSIDE:
            return None
        dist = self.layout.elements[el].length - tr.head_off
        for _ in range(64):
            e = self.layout.elements[el]
            if e.kind == "track":
                ex = e.exits_from(entry)[0]
            elif entry != "toe":
                ex = "toe"
            else:
                pos = sim.ixl.moving[el] or sim.ixl.pos[el]
                ex = "n" if pos == "N" else "r"
            end = (el, ex)
            if end in self.layout.signal_at:
                return self.layout.signal_at[end], dist
            if end in self.layout.boundaries or end in self.layout.buffers:
                return None
            if dist > self.lookahead + 2000:
                return None
            el, entry = self.layout.links[end]
            dist += self.layout.elements[el].length
        return None

    # ---- main loop ------------------------------------------------------------------
    def _handle_signal(self, sim, tr, sig: str, first: bool) -> str | None:
        """Make sure the train has a route from ``sig``; returns that route or None."""
        ixl = sim.ixl
        active = [rid for rid, st in ixl.routes.items() if self.table.routes[rid].entry == sig and not st.entered]
        if active:
            if first:
                self.waiting.pop(tr.name, None)
            return active[0]
        plans = self.plans(sig, tr.dest)
        if not plans:
            if first and (tr.name, sig) not in self.unroutable:
                self.unroutable.add((tr.name, sig))
                sim.log(f"ARS: no route from {sig} leads to {tr.dest} for train {tr.name}")
            return None
        firsts = []
        for p in plans:
            if p[0] not in firsts:
                firsts.append(p[0])
        reasons = {}
        for rid in firsts:
            res = ixl.request(rid)
            if res:
                self.set_count[tr.name] = self.set_count.get(tr.name, 0) + 1
                w = self.waiting.pop(tr.name, None) if first else None
                sim.log(f"ARS: set {rid} for train {tr.name}"
                        + (f" after waiting {sim.t - w['since']:.0f}s" if w else ""))
                return rid
            reasons[rid] = res.reason
        if first:
            blockers = set()
            for rid in firsts:
                blockers |= self._blockers(sim, rid, tr.name)
            w = self.waiting.get(tr.name)
            if w is None or w["signal"] != sig:
                self.waiting[tr.name] = {"signal": sig, "since": sim.t, "blockers": blockers,
                                         "reason": reasons[firsts[0]]}
                sim.log(f"ARS: train {tr.name} waits at {sig}: {reasons[firsts[0]]}")
            else:
                w["blockers"] = blockers
            self.wait_time[tr.name] = self.wait_time.get(tr.name, 0.0) + sim.dt
        return None

    def step(self, sim):
        ixl = sim.ixl
        for tr in sim.trains.values():
            if tr.state != "running" or not tr.dest:
                self.waiting.pop(tr.name, None)
                continue
            ns = self.next_signal(sim, tr)
            if ns is None:
                self.waiting.pop(tr.name, None)
                continue
            hop = 0
            while ns is not None and hop < self.hops:
                sig, dist = ns
                if dist > self.lookahead:
                    break
                rid = self._handle_signal(sim, tr, sig, first=(hop == 0))
                if rid is None:
                    break
                r = self.table.routes[rid]
                if r.exit_kind != "signal":
                    break
                ns = (r.exit, dist + sum(self.layout.elements[x].length for x in r.sections))
                hop += 1
        self._detect_deadlock(sim)

    def _blockers(self, sim, rid: str, me: str) -> set[str]:
        """Trains that occupy, or hold through their routes, what route rid needs."""
        r = self.table.routes[rid]
        need = set(r.sections) | set(r.overlap_sections) | set(r.points) | set(r.flank)
        owners = set()
        for s in need:
            owners |= sim.occupied.get(s, set())
            lock = sim.ixl.path_lock.get(s)
            if lock:
                owners |= self._route_trains(sim, lock)
            for o in sim.ixl.ov_lock.get(s, {}):
                owners |= self._route_trains(sim, o)
        for p in set(r.points) | set(r.flank):
            for o in sim.ixl.plocks.get(p, {}):
                owners |= self._route_trains(sim, o)
        owners.discard(me)
        return owners

    def _route_trains(self, sim, rid: str) -> set[str]:
        r = self.table.routes[rid]
        area = set(r.sections) | set(r.approach)
        return {name for s in area for name in sim.occupied.get(s, set())}

    def _detect_deadlock(self, sim):
        """Report each strongly connected set of trains that has stood still, waiting for
        each other, for longer than ``confirm`` seconds. Waits that time out by themselves
        (overlap and approach timers, points moving) are over well before that."""
        for t, w in self.waiting.items():
            tr = sim.trains[t]
            if tr.v > 0:
                w["still_since"] = None
            elif w.get("still_since") is None:
                w["still_since"] = sim.t
        stuck = {
            t: {b for b in w["blockers"] if b in self.waiting}
            for t, w in self.waiting.items()
            if w.get("still_since") is not None and sim.t - w["still_since"] >= self.confirm
        }
        stuck = {t: {b for b in bs if b in stuck} for t, bs in stuck.items()}
        reported = {frozenset(c) for _, c in self.deadlocks}
        for comp in _sccs(stuck):
            if len(comp) < 2 and not any(t in stuck[t] for t in comp):
                continue
            key = frozenset(comp)
            if any(key <= r for r in reported):
                continue
            # a deadlock that grew to take in more trains replaces the smaller report
            self.deadlocks = [(t, c) for t, c in self.deadlocks if not frozenset(c) < key]
            self.deadlocks.append((sim.t, sorted(comp)))
            reported.add(key)
            detail = "; ".join(f"{t} waits at {self.waiting[t]['signal']} for {', '.join(sorted(stuck[t]))}"
                               for t in sorted(comp))
            sim.log(f"ARS: DEADLOCK between {', '.join(sorted(comp))}: {detail}")

    # ---- reporting -----------------------------------------------------------------
    def snapshot(self) -> dict:
        return {
            "waiting": {t: {**w, "blockers": sorted(w["blockers"])} for t, w in self.waiting.items()},
            "deadlocks": [[t, c] for t, c in self.deadlocks],
            "set_count": dict(self.set_count),
        }

    def report(self) -> list[str]:
        out = ["ARS summary:"]
        for t in sorted(set(self.set_count) | set(self.wait_time)):
            out.append(f"  {t:6s} routes set {self.set_count.get(t, 0):2d}   time waiting {self.wait_time.get(t, 0):6.1f}s")
        for t, c in self.deadlocks:
            out.append(f"  DEADLOCK detected at t={t:.1f}s between {', '.join(c)}")
        if not self.deadlocks:
            out.append("  no deadlocks")
        return out


def _sccs(graph: dict[str, set[str]]) -> list[list[str]]:
    """Tarjan's strongly connected components."""
    index: dict[str, int] = {}
    low: dict[str, int] = {}
    on: set[str] = set()
    stack: list[str] = []
    out: list[list[str]] = []
    counter = [0]

    def visit(v):
        index[v] = low[v] = counter[0]
        counter[0] += 1
        stack.append(v)
        on.add(v)
        for w in sorted(graph.get(v, ())):
            if w not in index:
                visit(w)
                low[v] = min(low[v], low[w])
            elif w in on:
                low[v] = min(low[v], index[w])
        if low[v] == index[v]:
            comp = []
            while True:
                w = stack.pop()
                on.discard(w)
                comp.append(w)
                if w == v:
                    break
            out.append(sorted(comp))

    for v in sorted(graph):
        if v not in index:
            visit(v)
    return out
