"""Exhaustive safety verification of the interlocking.

Breadth-first search over every reachable state of the *real* interlocking engine
(the same ``Interlocking`` class the simulator uses), driven by an abstract environment:

* the signaller may request or cancel any route at any time, and swing any free points;
* point machines finish moving at arbitrary moments; timers expire at arbitrary moments;
* up to N trains appear at any boundary whose first section is free;
* each abstract train occupies one section and moves one section at a time. It may pass
  a signal only if it is *authorised*: it saw a proceed aspect at that signal and has not
  stopped since. Approach locking exists because a train that saw a proceed aspect may
  be unable to stop when the signal is replaced. The environment may make an authorised
  train stop once its signal is at danger. An approach-locking timer may only expire when
  no authorised train is waiting in front of the signal, which models "the timer is
  longer than any braking time".

Every transition is checked against these invariants:

* COLLISION: a train moves into an occupied section;
* DERAILMENT: a train enters moving points, or trails through points set the wrong way;
* POINTS MOVED UNDER TRAIN: occupied points are moving;
* UNPROTECTED MOVE: a train enters a section that no route has locked for it, or passes
  a signal into a route that signal does not own, or runs over points set against the
  route that locks them.

On a violation the search returns the shortest trace that leads to it.
"""
from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass, field

from .interlocking import FAULTS, Interlocking
from .tablegen import InterlockingTable


@dataclass
class VerifyResult:
    safe: bool
    complete: bool
    states: int
    transitions: int
    depth: int
    seconds: float
    trains: int
    faults: list
    violation: str | None = None
    trace: list = field(default_factory=list)
    routes_set: set = field(default_factory=set)
    signals_cleared: set = field(default_factory=set)
    total_routes: int = 0
    total_signals: int = 0
    max_states: int = 0

    def summary(self) -> str:
        fl = f" with fault(s) {', '.join(self.faults)}" if self.faults else ""
        lines = []
        if self.safe and self.complete:
            lines.append(f"SAFE: all {self.states:,} reachable states explored{fl} ({self.trains} train(s)).")
        elif self.safe:
            lines.append(
                f"NO VIOLATION FOUND in {self.states:,} states{fl}, but the search was cut off at "
                f"--max-states {self.max_states:,}: this is a bounded result, not a proof."
            )
        else:
            lines.append(f"UNSAFE{fl}: {self.violation}")
            lines.append(f"Shortest counterexample ({len(self.trace)} steps):")
            lines += [f"  {i + 1:3d}. {s}" for i, s in enumerate(self.trace)]
        lines.append(
            f"states {self.states:,}  transitions {self.transitions:,}  depth {self.depth}  "
            f"time {self.seconds:.2f}s"
        )
        lines.append(
            f"coverage: {len(self.routes_set)}/{self.total_routes} routes set, "
            f"{len(self.signals_cleared)}/{self.total_signals} signals cleared"
        )
        uncovered = self.total_routes - len(self.routes_set)
        if self.safe and uncovered:
            lines.append("  (routes never set in any reachable state are not covered by this result)")
        return "\n".join(lines)

    def to_dict(self) -> dict:
        return {
            "safe": self.safe,
            "complete": self.complete,
            "states": self.states,
            "transitions": self.transitions,
            "depth": self.depth,
            "seconds": round(self.seconds, 3),
            "trains": self.trains,
            "faults": self.faults,
            "violation": self.violation,
            "trace": self.trace,
            "routes_set": sorted(self.routes_set),
            "signals_cleared": sorted(self.signals_cleared),
            "total_routes": self.total_routes,
            "total_signals": self.total_signals,
        }


class _Unsafe(Exception):
    def __init__(self, msg, label=None):
        super().__init__(msg)
        self.msg = msg
        self.label = label


class Model:
    """Abstract environment around a real Interlocking."""

    def __init__(self, table: InterlockingTable, trains: int, faults=(), manual_points=True, strict=True):
        self.strict = strict
        self.table = table
        self.layout = table.layout
        self.max_trains = trains
        self.faults = set(faults)
        self.manual_points = manual_points

    def initial(self):
        return (Interlocking(self.table, self.faults), (), 0)

    # trains: tuple of (element, entry_end, authorised, name)
    def exit_of(self, ixl: Interlocking, el: str, entry: str):
        e = self.layout.elements[el]
        if e.kind == "track":
            return e.exits_from(entry)[0]
        if entry != "toe":
            return "toe"
        if ixl.moving[el] is not None:
            return None
        return "n" if ixl.pos[el] == "N" else "r"

    def facing_signal(self, ixl, tr):
        ex = self.exit_of(ixl, tr[0], tr[1])
        if ex is None:
            return None
        return self.layout.signal_at.get((tr[0], ex))

    def normalise(self, ixl, trains):
        """Drivers note proceed aspects: a train facing a cleared signal becomes authorised."""
        out = []
        for tr in trains:
            sig = self.facing_signal(ixl, tr)
            if sig and ixl.aspects[sig] != "R" and not tr[2]:
                tr = (tr[0], tr[1], True, tr[3])
            out.append(tr)
        return tuple(sorted(out))

    def check_state(self, ixl, trains):
        for p in self.layout.points:
            if ixl.moving[p] is not None and ixl.occ[p]:
                raise _Unsafe(f"POINTS MOVED UNDER TRAIN: points {p} are moving with a train on them")

    def successors(self, state):
        ixl, trains, entered = state
        L = self.layout
        # signaller: request / cancel routes
        for rid in self.table.routes:
            if rid in ixl.routes:
                yield f"signaller cancels {rid}", lambda i, rid=rid: i.cancel(rid), None
            else:
                yield f"signaller sets {rid}", lambda i, rid=rid: i.request(rid), None
        if self.manual_points:
            for p in L.points:
                other = "R" if (ixl.moving[p] or ixl.pos[p]) == "N" else "N"
                yield f"signaller swings points {p} to {other}", lambda i, p=p, o=other: i.move_points(p, o), None
        for p, tgt in ixl.moving.items():
            if tgt is not None:
                yield f"points {p} arrive {tgt}", lambda i, p=p: i.point_arrived(p), None
        for rid, kind in sorted(ixl.timers):
            if kind == "approach":
                appr = self.table.routes[rid].approach
                if any(t[0] == appr and t[2] for t in trains):
                    continue  # train still braking: timer cannot have run out yet
            yield f"{kind} timer of {rid} expires", lambda i, rid=rid, k=kind: i.timer_expired(rid, k), None
        # environment: trains
        if entered < self.max_trains:
            for end, bname in sorted(L.boundaries.items(), key=lambda kv: kv[1]):
                el = end[0]
                if not L.can_enter(bname):
                    continue
                if not ixl.occ[el] and not ixl.path_lock[el] and not ixl.ov_lock[el]:
                    name = "train " + chr(ord("A") + entered)
                    yield f"{name} enters at {bname} into {el}", None, ("enter", el, end[1], name)
        for idx, tr in enumerate(trains):
            if tr[2]:
                sig = self.facing_signal(ixl, tr)
                if sig is None or ixl.aspects[sig] == "R":
                    yield f"{tr[3]} brakes to a stand in {tr[0]}", None, ("stop", idx)
            yield None, None, ("move", idx)

    def apply(self, state, label, cmd, tmove):
        ixl, trains, entered = state
        ixl = ixl.clone()
        trains = list(trains)
        if cmd is not None:
            res = cmd(ixl)
            if res is not None and not res:
                return None  # refused: no state change
            self.check_state(ixl, trains)
            return label, (ixl, self.normalise(ixl, trains), entered)
        kind = tmove[0]
        if kind == "enter":
            _, el, end, name = tmove
            trains.append((el, end, False, name))
            ixl.occupy(el, True)
            self.check_state(ixl, trains)
            return label, (ixl, self.normalise(ixl, trains), entered + 1)
        if kind == "stop":
            el, en, _, name = trains[tmove[1]]
            trains[tmove[1]] = (el, en, False, name)
            return label, (ixl, self.normalise(ixl, trains), entered)
        # move
        idx = tmove[1]
        el, entry, auth, name = trains[idx]
        ex = self.exit_of(ixl, el, entry)
        if ex is None:
            return None
        end = (el, ex)
        sig = self.layout.signal_at.get(end)
        if sig and ixl.aspects[sig] == "R" and not auth:
            return None
        if end in self.layout.buffers:
            return None
        if end in self.layout.boundaries:
            label = f"{name} leaves at {self.layout.boundaries[end]}"
            trains.pop(idx)
            ixl.occupy(el, False)
            self.check_state(ixl, trains)
            return label, (ixl, self.normalise(ixl, trains), entered)
        nel, nentry = self.layout.links[end]
        label = f"{name} moves {el} -> {nel}"
        if sig:
            a = ixl.aspects[sig]
            label += f" past {sig} ({a})" if a != "R" else \
                f" past {sig} at danger (it saw {sig} clear and cannot stop in time)"
        if ixl.occ[nel]:
            other = next(t[3] for t in trains if t[0] == nel)
            raise _Unsafe(f"COLLISION: {name} moving {el} -> {nel} runs into {other} in {nel}", label)
        nobj = self.layout.elements[nel]
        if nobj.kind == "points":
            if ixl.moving[nel] is not None:
                raise _Unsafe(f"DERAILMENT: {name} runs onto points {nel} while they are moving", label)
            if nentry != "toe":
                want = "N" if nentry == "n" else "R"
                if ixl.pos[nel] != want:
                    raise _Unsafe(
                        f"DERAILMENT: {name} trails through points {nel} from the {nentry} leg while they are set {ixl.pos[nel]}",
                        label,
                    )
        owner = ixl.path_lock[nel]
        if not self.strict:
            pass
        elif owner is None:
            raise _Unsafe(f"UNPROTECTED MOVE: {name} enters {nel}, which no route has locked", label)
        r = self.table.routes[owner] if (owner and self.strict) else None
        if r is None:
            pass
        elif sig and r.entry != sig:
            raise _Unsafe(f"UNPROTECTED MOVE: {name} passes {sig} into {nel}, locked by route {owner} from {r.entry}", label)
        step = next(s for s in r.path if s.element == nel) if r else None
        if r is None:
            pass
        elif step.entry != nentry:
            raise _Unsafe(f"UNPROTECTED MOVE: {name} enters {nel} against the direction of route {owner}", label)
        elif nobj.kind == "points" and ixl.pos[nel] != r.points[nel]:
            raise _Unsafe(
                f"UNPROTECTED MOVE: points {nel} are {ixl.pos[nel]} but route {owner} needs {r.points[nel]}", label
            )
        trains[idx] = (nel, nentry, False, name)
        ixl.occupy(nel, True)
        ixl.occupy(el, False)
        self.check_state(ixl, trains)
        return label, (ixl, self.normalise(ixl, trains), entered)


def verify(table: InterlockingTable, trains: int = 2, faults=(), max_states: int = 300_000,
           manual_points: bool = True, strict: bool = True) -> VerifyResult:
    """Explore all reachable states. ``strict`` also flags unprotected movements; with
    ``strict=False`` only physical accidents (collisions, derailments) count."""
    for f in faults:
        if f not in FAULTS:
            raise ValueError(f"unknown fault '{f}' (known: {', '.join(sorted(FAULTS))})")
    if trains < 0:
        raise ValueError("trains must be >= 0")
    model = Model(table, trains, faults, manual_points, strict)
    t0 = time.time()
    init = model.initial()

    def key(st):
        return (st[0].key(), st[1], st[2])

    k0 = key(init)
    parent: dict = {k0: (None, None)}
    depth = {k0: 0}
    queue = deque([init])
    transitions = 0
    routes_set, cleared = set(), set()
    complete = True
    maxd = 0

    def trace_to(k, last=None):
        out = []
        while k is not None:
            pk, lab = parent[k]
            if lab:
                out.append(lab)
            k = pk
        out.reverse()
        if last:
            out.append(last)
        return out

    def result(safe, violation=None, trace=None):
        return VerifyResult(
            safe=safe,
            complete=complete,
            states=len(parent),
            transitions=transitions,
            depth=maxd,
            seconds=time.time() - t0,
            trains=trains,
            faults=list(faults),
            violation=violation,
            trace=trace or [],
            routes_set=routes_set,
            signals_cleared=cleared,
            total_routes=len(table.routes),
            total_signals=len(table.layout.signals),
            max_states=max_states,
        )

    while queue:
        st = queue.popleft()
        k = key(st)
        routes_set.update(st[0].routes)
        cleared.update(s for s, a in st[0].aspects.items() if a != "R")
        for label, cmd, tmove in model.successors(st):
            try:
                out = model.apply(st, label, cmd, tmove)
            except _Unsafe as u:
                transitions += 1
                return result(False, u.msg, trace_to(k, u.label or label))
            if out is None:
                continue
            transitions += 1
            lab, nst = out
            nk = key(nst)
            if nk in parent:
                continue
            parent[nk] = (k, lab)
            depth[nk] = depth[k] + 1
            maxd = max(maxd, depth[nk])
            if len(parent) >= max_states:
                complete = False
                queue.clear()
                break
            queue.append(nst)
    return result(True)


def fault_matrix(table: InterlockingTable, trains: int = 2, max_states: int = 300_000,
                 strict: bool = True) -> list[dict]:
    """Inject each fault in turn and record whether the verifier catches it."""
    rows = []
    for f in FAULTS:
        res = verify(table, trains, [f], max_states, strict=strict)
        rows.append(
            {
                "fault": f,
                "description": FAULTS[f],
                "caught": not res.safe,
                "complete": res.complete,
                "violation": res.violation,
                "trace_len": len(res.trace),
                "states": res.states,
            }
        )
    return rows
