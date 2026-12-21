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
    any_entry: bool = True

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
        if self.safe and self.trains and not self.any_entry:
            lines.append("  WARNING: no boundary admits trains, so no train ever moved: this result is vacuous")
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

    def __init__(self, table: InterlockingTable, trains: int, faults=(), manual_points=True, strict=True,
                 conflict_table=None, overruns=True):
        self.conflict_table = conflict_table
        self.overruns = overruns
        self.strict = strict
        self.table = table
        self.layout = table.layout
        self.max_trains = trains
        self.faults = set(faults)
        self.manual_points = manual_points

    def initial(self):
        return (Interlocking(self.table, self.faults, self.conflict_table), (), 0)

    # A train is a tuple (element, entry_end, authorised, name, routed, overran):
    #   authorised - it saw a proceed aspect at the signal ahead and has not stopped since
    #   routed     - it has passed a signal, so every section ahead must be route-locked
    #   overran    - 0: never overran; 1: overran an exit signal and is now stranded in the
    #                overlap (it may only move again past a signal showing proceed);
    #                2: overran earlier and has since been signalled on (no second overrun)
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
                tr = (tr[0], tr[1], True) + tr[3:]
            out.append(tr)
        return tuple(sorted(out))

    def check_state(self, ixl, trains):
        for p in self.layout.points:
            if ixl.moving[p] is not None and ixl.occ[p]:
                raise _Unsafe(f"POINTS MOVED UNDER TRAIN: points {p} are moving with a train on them")

    def overrun_route(self, ixl, tr):
        """The route a train may overrun the exit signal of (it stands in its last section)."""
        if tr[2] or tr[5] or not self.overruns:
            return None
        sig = self.facing_signal(ixl, tr)
        if not sig or ixl.aspects[sig] != "R":
            return None
        owner = ixl.path_lock[tr[0]]
        if owner is None:
            return None
        r = self.table.routes[owner]
        st = ixl.routes.get(owner)
        # once the overlap has been released the train is known to be at a stand
        if r.exit_kind == "signal" and r.exit == sig and r.sections[-1] == tr[0] and st and st.overlap_held:
            return owner
        return None

    def successors(self, state):
        ixl, trains, entered = state
        L = self.layout
        # signaller: request / cancel routes
        for rid in self.table.routes:
            if rid in ixl.routes:
                yield f"signaller cancels {rid}", lambda i, rid=rid: i.cancel(rid), None
            else:
                if ixl.check_request(rid):  # refused requests change nothing: skip the clone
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
                if any(t[0] in appr and t[2] for t in trains):
                    continue  # train still braking: timer cannot have run out yet
            yield f"{kind} timer of {rid} expires", lambda i, rid=rid, k=kind: i.timer_expired(rid, k), None
        # environment: trains
        if entered < self.max_trains:
            for end, bname in sorted(L.boundaries.items(), key=lambda kv: kv[1]):
                el = end[0]
                if not L.can_enter(bname):
                    continue
                if any(ixl.occ[b] or ixl.path_lock[b] or ixl.ov_lock[b] for b in L.entry_block(bname)):
                    continue  # the fringe signal protects the block up to our first signal
                if L.elements[el].kind == "points" and end[1] != "toe":
                    if ixl.moving[el] is not None or ixl.pos[el] != ("N" if end[1] == "n" else "R"):
                        continue  # the fringe signal would hold it: points not set for it
                name = "train " + chr(ord("A") + entered)
                yield f"{name} enters at {bname} into {el}", None, ("enter", el, end[1], name)
        for idx, tr in enumerate(trains):
            ex = self.exit_of(ixl, tr[0], tr[1])
            if ex is not None and (tr[0], ex) in L.buffers:
                yield f"{tr[3]} reverses at the buffer stop in {tr[0]}", None, ("reverse", idx, ex)
            if tr[2]:
                sig = self.facing_signal(ixl, tr)
                if sig is None or ixl.aspects[sig] == "R":
                    yield f"{tr[3]} brakes to a stand in {tr[0]}", None, ("stop", idx)
            yield None, None, ("move", idx)
            if self.overrun_route(ixl, tr):
                yield None, None, ("overrun", idx)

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
            trains.append((el, end, False, name, False, 0))
            ixl.occupy(el, True)
            self.check_state(ixl, trains)
            return label, (ixl, self.normalise(ixl, trains), entered + 1)
        if kind == "reverse":
            el, _, _, name, _, overran = trains[tmove[1]]
            # a reversing train starts a new movement: it needs a route before it may go on
            trains[tmove[1]] = (el, tmove[2], False, name, False, overran)
            return label, (ixl, self.normalise(ixl, trains), entered)
        if kind == "stop":
            trains[tmove[1]] = (trains[tmove[1]][0], trains[tmove[1]][1], False) + trains[tmove[1]][3:]
            return label, (ixl, self.normalise(ixl, trains), entered)
        idx = tmove[1]
        el, entry, auth, name, routed, overran = trains[idx]
        ex = self.exit_of(ixl, el, entry)
        if ex is None:
            return None
        end = (el, ex)
        sig = self.layout.signal_at.get(end)
        overrun = kind == "overrun"
        over_route = self.overrun_route(ixl, trains[idx]) if overrun else None
        if not overrun and sig and ixl.aspects[sig] == "R" and not auth:
            return None
        if not overrun and overran == 1 and not (sig and auth):
            return None  # stranded after a SPAD: waits for a proceed aspect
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
        if overrun:
            label = f"{name} OVERRUNS {sig} at danger into {nel} (braking misjudged)"
        elif sig:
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
        if self.strict:
            if overrun:
                if over_route not in ixl.ov_lock[nel]:
                    raise _Unsafe(f"UNPROTECTED OVERRUN: {name} overruns {sig} into {nel}, which is not "
                                  f"held as the overlap of route {over_route}", label)
            else:
                self._check_protected(ixl, name, el, nel, nentry, sig, routed, label)
        new_over = 1 if overrun else (2 if overran else 0)
        trains[idx] = (nel, nentry, False, name, routed or bool(sig), new_over)
        ixl.occupy(nel, True)
        ixl.occupy(el, False)
        self.check_state(ixl, trains)
        return label, (ixl, self.normalise(ixl, trains), entered)

    def _check_protected(self, ixl, name, el, nel, nentry, sig, routed, label):
        owner = ixl.path_lock[nel]
        nobj = self.layout.elements[nel]
        if owner is None:
            # Plain track in rear of the first signal is ordinary; once a train has passed
            # a signal (or is about to), or meets facing points, the way must be locked.
            if sig or routed or (nobj.kind == "points" and nentry == "toe"):
                raise _Unsafe(f"UNPROTECTED MOVE: {name} enters {nel}, which no route has locked", label)
            return
        r = self.table.routes[owner]
        if sig and r.entry != sig:
            raise _Unsafe(f"UNPROTECTED MOVE: {name} passes {sig} into {nel}, locked by route {owner} from {r.entry}", label)
        if not sig and not routed:
            raise _Unsafe(f"UNPROTECTED MOVE: {name} runs into {nel}, locked by route {owner}, without passing a signal", label)
        step = next(s for s in r.path if s.element == nel)
        if step.entry != nentry:
            raise _Unsafe(f"UNPROTECTED MOVE: {name} enters {nel} against the direction of route {owner}", label)
        if nobj.kind == "points" and ixl.pos[nel] != r.points[nel]:
            raise _Unsafe(f"UNPROTECTED MOVE: points {nel} are {ixl.pos[nel]} but route {owner} needs {r.points[nel]}", label)


def verify(table: InterlockingTable, trains: int = 2, faults=(), max_states: int = 300_000,
           manual_points: bool = True, strict: bool = True, conflict_table=None,
           overruns: bool = True) -> VerifyResult:
    """Explore all reachable states. ``strict`` also flags unprotected movements; with
    ``strict=False`` only physical accidents (collisions, derailments) count."""
    for f in faults:
        if f not in FAULTS:
            raise ValueError(f"unknown fault '{f}' (known: {', '.join(sorted(FAULTS))})")
    if trains < 0:
        raise ValueError("trains must be >= 0")
    model = Model(table, trains, faults, manual_points, strict, conflict_table, overruns)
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
            any_entry=any(table.layout.can_enter(b) for b in table.layout.boundaries.values()),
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
