"""The interlocking: the safety logic between the signaller's panel and the track.

The engine is a deterministic, event-driven state machine. Drivers (the continuous
train simulator, the exhaustive verifier, the web panel) feed it events:

* ``request(route)`` / ``cancel(route)``: from the signaller or ARS
* ``occupy(section, bool)``: from track circuits
* ``point_arrived(points)``: from point machines, once a commanded move completes
* ``timer_expired(route, kind)``: approach-locking and overlap timers
* ``move_points(points, pos)``: the signaller swinging an unlocked set of points

and read back signal aspects, point positions and locks. All state is plain data, so the
verifier can clone it and hash it.

Rules implemented (UK route-relay / SSI practice, simplified):

* a route is granted only if every path and overlap section is clear and not locked by
  a conflicting route, and every point it needs is free to move or already locked in
  the right position;
* the entry signal shows proceed only while the route is set, its sections are clear,
  and every point is detected in position and locked;
* the signal returns to danger as soon as the train occupies the first section;
* sections release one by one behind the train (sectional route release), freeing points;
* cancelling a route whose signal has been cleared while a train is approaching
  holds the locks until the approach timer expires (approach locking);
* the overlap releases when the train has passed the exit signal, or after the train
  has stood in the last section for the overlap timer.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from .tablegen import InterlockingTable, Route

FAULTS = {
    "no_conflict_check": "grant routes without checking section locks held by other routes",
    "no_point_lock": "let points move even when another route has locked them",
    "no_point_detection": "let points move while a train is standing on them",
    "no_approach_lock": "release a cancelled route at once, even with a train approaching a cleared signal",
    "early_release": "release the whole route as soon as the train passes the entry signal",
    "no_clear_check": "set routes and clear signals without checking that the track ahead is clear",
}


@dataclass
class RouteState:
    state: str  # setting | set | in_use | approach
    entered: bool = False
    released: int = 0
    seen: frozenset = frozenset()
    overlap_held: bool = True
    cleared: bool = False

    def key(self):
        return (self.state, self.entered, self.released, self.seen, self.overlap_held, self.cleared)


@dataclass
class Result:
    ok: bool
    reason: str = ""

    def __bool__(self):
        return self.ok


class Interlocking:
    def __init__(self, table: InterlockingTable, faults: set[str] | None = None,
                 conflict_table: dict[str, set[str]] | None = None):
        """``conflict_table`` switches the engine to a classic table-driven interlocking:
        a route is refused only if a route listed against it in that table is set. This
        is how a hand-written table is put to the test (see audit.py)."""
        self.table = table
        self.conflict_table = conflict_table
        self.layout = table.layout
        self.faults = set(faults or ())
        unknown = self.faults - set(FAULTS)
        if unknown:
            raise ValueError(f"unknown fault(s): {', '.join(sorted(unknown))}")
        L = self.layout
        self.pos: dict[str, str] = {p: "N" for p in L.points}
        self.moving: dict[str, str | None] = {p: None for p in L.points}
        self.plocks: dict[str, dict[str, str]] = {p: {} for p in L.points}
        self.occ: dict[str, bool] = {e: False for e in L.elements}
        self.path_lock: dict[str, str | None] = {e: None for e in L.elements}
        self.ov_lock: dict[str, dict[str, str]] = {e: {} for e in L.elements}
        self.routes: dict[str, RouteState] = {}
        self.timers: set[tuple[str, str]] = set()
        self.aspects: dict[str, str] = {s: "R" for s in L.signals}
        self.log: list[str] = []
        self.listeners: list = []

    # ---- cloning / hashing (for the verifier) --------------------------------
    def clone(self) -> "Interlocking":
        c = Interlocking.__new__(Interlocking)
        c.table, c.layout, c.faults = self.table, self.layout, self.faults
        c.conflict_table = self.conflict_table
        c.pos = dict(self.pos)
        c.moving = dict(self.moving)
        c.plocks = {k: dict(v) for k, v in self.plocks.items()}
        c.occ = dict(self.occ)
        c.path_lock = dict(self.path_lock)
        c.ov_lock = {k: dict(v) for k, v in self.ov_lock.items()}
        c.routes = {k: RouteState(**vars(v)) for k, v in self.routes.items()}
        c.timers = set(self.timers)
        c.aspects = dict(self.aspects)
        c.log = []
        c.listeners = []
        return c

    def key(self):
        return (
            tuple(self.pos.values()),
            tuple(self.moving.values()),
            tuple(tuple(sorted(v.items())) for v in self.plocks.values()),
            tuple(self.occ.values()),
            tuple(self.path_lock.values()),
            tuple(tuple(sorted(v.items())) for v in self.ov_lock.values()),
            tuple(sorted((k, v.key()) for k, v in self.routes.items())),
            tuple(sorted(self.timers)),
        )

    def _emit(self, msg: str):
        self.log.append(msg)
        for fn in self.listeners:
            fn(msg)

    # ---- helpers -----------------------------------------------------------
    def route(self, rid: str) -> Route:
        if rid not in self.table.routes:
            raise KeyError(rid)
        return self.table.routes[rid]

    def _overlap_points(self, r: Route) -> list[str]:
        """Facing points in the overlap, locked in whatever position they lie."""
        return [p for p, v in r.overlap_points.items() if v is None]

    def _points_needed(self, r: Route) -> dict[str, str]:
        """Points that must be in a fixed position: path, trailing overlap, flank."""
        fixed_ov = {p: v for p, v in r.overlap_points.items() if v is not None}
        return {**fixed_ov, **r.flank, **r.points}

    # ---- signaller commands --------------------------------------------------
    def request(self, rid: str) -> Result:
        res = self.check_request(rid)
        if not res:
            return res
        return self._grant(rid, *res.plan)

    def check_request(self, rid: str) -> Result:
        """All of request()'s checks, without changing anything."""
        if rid not in self.table.routes:
            return Result(False, f"no such route '{rid}'")
        if rid in self.routes:
            return Result(False, f"route {rid} is already set")
        r = self.table.routes[rid]
        for oid, ost in self.routes.items():
            if self.table.routes[oid].entry == r.entry and not ost.entered:
                if ost.state == "approach":
                    return Result(False, f"route {oid} from {r.entry} is approach locked (train approaching)")
                return Result(False, f"signal {r.entry} already has route {oid} set")
        check_conf = "no_conflict_check" not in self.faults and self.conflict_table is None
        if self.conflict_table is not None:
            for o in self.routes:
                if o in self.conflict_table.get(rid, ()):
                    return Result(False, f"route {o} is set (conflict in hand table)")
        check_clear = "no_clear_check" not in self.faults
        for s in r.sections:
            owner = self.path_lock[s]
            if check_conf and owner and owner != rid:
                return Result(False, f"section {s} is locked by route {owner}")
            if check_conf:
                for o in self.ov_lock[s]:
                    if self.table.routes[o].exit != r.entry:
                        return Result(False, f"section {s} is in the overlap of route {o}")
            if check_clear and self.occ[s]:
                return Result(False, f"section {s} is occupied")
        for st in r.overlap:
            owner = self.path_lock[st.element]
            if check_conf and owner and self.table.routes[owner].entry != r.exit:
                return Result(False, f"overlap section {st.element} is locked by route {owner}")
            if check_conf:
                for o, entry_end in self.ov_lock[st.element].items():
                    if entry_end != st.entry:
                        return Result(False, f"overlap {st.element} opposes the overlap of route {o}")
            if check_clear and self.occ[st.element]:
                return Result(False, f"overlap section {st.element} is occupied")
        need = self._points_needed(r)
        for p, want in need.items():
            r2 = self._point_obstacle(p, want, rid)
            if r2:
                return Result(False, r2)
        ov_pos = {}
        for p in self._overlap_points(r):
            if p in need:
                ov_pos[p] = need[p]
                continue
            held = {v for o, v in self.plocks[p].items() if o != rid}
            ov_pos[p] = next(iter(held)) if held else (self.moving[p] or self.pos[p])
        ok = Result(True)
        ok.plan = (need, ov_pos)
        return ok

    def _grant(self, rid: str, need: dict, ov_pos: dict) -> Result:
        r = self.table.routes[rid]
        st = RouteState(state="setting")
        self.routes[rid] = st
        for s in r.sections:
            self.path_lock[s] = rid
        for step in r.overlap:
            self.ov_lock[step.element][rid] = step.entry
        moves = []
        for p, want in {**ov_pos, **need}.items():
            for o in list(self.plocks[p]):
                if o != rid and self.plocks[p][o] != want and self._swingable(p, o, rid):
                    self.plocks[p][o] = want
                    self._emit(f"overlap of {o} swung: points {p} to {want}")
            self.plocks[p][rid] = want
            if (self.moving[p] or self.pos[p]) != want:
                self.moving[p] = want
                moves.append(f"{p}->{want}")
        self._emit(f"route {rid} granted" + (f", moving {' '.join(moves)}" if moves else ""))
        self._settle()
        return Result(True, "moving points " + " ".join(moves) if moves else "set")

    def _swingable(self, p: str, owner: str, rid: str | None) -> bool:
        """Overlap points may be swung by the onward route before any train has entered
        the route that owns the overlap (its entry signal drops to danger meanwhile)."""
        if rid is None:
            return False
        o = self.table.routes[owner]
        st = self.routes.get(owner)
        return (
            st is not None
            and not st.entered
            and not (st.cleared and any(self.occ[s] for s in o.approach))
            and p in self._overlap_points(o)
            and p not in self._points_needed(o)
            and o.exit == self.table.routes[rid].entry
        )

    def _point_obstacle(self, p: str, want: str, rid: str | None) -> str | None:
        """Why points p cannot be (or be held) in position ``want``; None if they can."""
        if "no_point_lock" not in self.faults:
            for o, v in self.plocks[p].items():
                if o != rid and v != want and not self._swingable(p, o, rid):
                    return f"points {p} are locked {v} by route {o}"
        current = self.moving[p] or self.pos[p]
        if current != want and self.occ[p] and "no_point_detection" not in self.faults:
            return f"points {p} are occupied and cannot move"
        return None

    def move_points(self, p: str, want: str) -> Result:
        if p not in self.pos:
            return Result(False, f"no such points '{p}'")
        if want not in ("N", "R"):
            return Result(False, "position must be N or R")
        if (self.moving[p] or self.pos[p]) == want:
            return Result(True, f"points {p} already {want}")
        if self.plocks[p] and "no_point_lock" not in self.faults:
            return Result(False, f"points {p} are locked by route {', '.join(sorted(self.plocks[p]))}")
        if self.occ[p] and "no_point_detection" not in self.faults:
            return Result(False, f"points {p} are occupied and cannot move")
        self.moving[p] = want
        self._emit(f"points {p} moving to {want}")
        self._settle()
        return Result(True, f"moving {p} to {want}")

    def cancel(self, rid: str) -> Result:
        if rid not in self.routes:
            return Result(False, f"route {rid} is not set")
        st = self.routes[rid]
        r = self.table.routes[rid]
        if st.entered:
            return Result(False, f"a train has entered route {rid}; it releases behind the train")
        if st.state == "approach":
            return Result(False, f"route {rid} is already approach locked")
        if st.cleared and any(self.occ[s] for s in r.approach) and "no_approach_lock" not in self.faults:
            st.state = "approach"
            self.timers.add((rid, "approach"))
            self._emit(f"route {rid} cancelled: signal {r.entry} to danger, approach locked")
            self._settle()
            return Result(True, "approach locked")
        self._release_all(rid)
        self._emit(f"route {rid} cancelled and released")
        self._settle()
        return Result(True, "released")

    # ---- trackside events ---------------------------------------------------
    def point_arrived(self, p: str):
        if self.moving[p] is None:
            return
        self.pos[p] = self.moving[p]
        self.moving[p] = None
        self._emit(f"points {p} detected {self.pos[p]}")
        self._settle()

    def occupy(self, section: str, occupied: bool):
        if self.occ[section] == occupied:
            return
        self.occ[section] = occupied
        if occupied:
            for rid, st in list(self.routes.items()):
                r = self.table.routes[rid]
                if not st.entered and r.sections and r.sections[0] == section and st.state in ("set", "approach", "setting"):
                    was = self.aspects.get(r.entry, "R")
                    st.entered = True
                    if st.state == "approach":
                        self.timers.discard((rid, "approach"))
                    st.state = "in_use"
                    self._emit(
                        f"train entered route {rid}" + ("" if was != "R" else f" PAST SIGNAL {r.entry} AT DANGER")
                    )
                if st.entered:
                    idx = [i for i, s in enumerate(r.sections) if s == section]
                    if idx:
                        st.seen = st.seen | frozenset(idx)
                        if "early_release" in self.faults:
                            self._release_all(rid)
                            self._emit(f"route {rid} released on entry")
                            continue
                        if r.sections[-1] == section and st.overlap_held and r.overlap:
                            self.timers.add((rid, "overlap"))
                        if r.sections[-1] == section and r.exit_kind == "buffer":
                            # route into a dead end: releases once the train has come to a stand
                            self.timers.add((rid, "berth"))
        else:
            for rid in list(self.routes):
                st = self.routes.get(rid)
                if st is None or not st.entered:
                    continue
                r = self.table.routes[rid]
                n = st.released
                while n < len(r.sections) and n in st.seen and not self.occ[r.sections[n]]:
                    n += 1
                if n > st.released:
                    self._release_through(rid, n)
        self._settle()

    def timer_expired(self, rid: str, kind: str):
        if (rid, kind) not in self.timers:
            return
        self.timers.discard((rid, kind))
        if kind == "approach":
            self._release_all(rid)
            self._emit(f"approach lock on {rid} timed out: route released")
        elif kind == "overlap":
            self._release_overlap(rid)
            self._emit(f"overlap of {rid} released (train stood at exit signal)")
        elif kind == "berth":
            self._release_all(rid)
            self._emit(f"route {rid} released (train at a stand at the buffer stop)")
        self._settle()

    # ---- release ------------------------------------------------------------
    def _release_through(self, rid: str, n: int):
        st = self.routes[rid]
        r = self.table.routes[rid]
        for i in range(st.released, min(n, len(r.sections))):
            s = r.sections[i]
            if self.path_lock[s] == rid:
                self.path_lock[s] = None
            if s in r.points and rid in self.plocks[s]:
                del self.plocks[s][rid]
                # flank protection for these points is no longer needed either
                for q, prot in r.flank_for.items():
                    if prot == s and q not in r.points:
                        self.plocks[q].pop(rid, None)
        st.released = max(st.released, min(n, len(r.sections)))
        if st.released >= len(r.sections):
            self._release_all(rid)
            self._emit(f"route {rid} fully released")

    def _release_overlap(self, rid: str):
        st = self.routes.get(rid)
        r = self.table.routes[rid]
        for step in r.overlap:
            self.ov_lock[step.element].pop(rid, None)
            if step.element not in r.points:
                self.plocks.get(step.element, {}).pop(rid, None)
        if st:
            st.overlap_held = False
        self.timers.discard((rid, "overlap"))

    def _release_all(self, rid: str):
        r = self.table.routes[rid]
        for s in r.sections:
            if self.path_lock[s] == rid:
                self.path_lock[s] = None
        for step in r.overlap:
            self.ov_lock[step.element].pop(rid, None)
        for p in self.plocks:
            self.plocks[p].pop(rid, None)
        self.timers = {t for t in self.timers if t[0] != rid}
        self.routes.pop(rid, None)

    # ---- aspects -------------------------------------------------------------
    def proceed_ok(self, rid: str) -> bool:
        """May the entry signal of route ``rid`` show a proceed aspect?"""
        st = self.routes.get(rid)
        if st is None or st.state != "set" or st.entered:
            return False
        r = self.table.routes[rid]
        if "no_clear_check" not in self.faults:
            if any(self.occ[s] for s in r.sections) or any(self.occ[s.element] for s in r.overlap):
                return False
        for p, want in self._points_needed(r).items():
            if self.moving[p] is not None or self.pos[p] != want or self.plocks[p].get(rid) != want:
                return False
        for p in self._overlap_points(r):
            if self.moving[p] is not None or self.plocks[p].get(rid) != self.pos[p]:
                return False
        return True

    def _settle(self):
        # routes whose points have all arrived become "set"
        for rid, st in self.routes.items():
            if st.state == "setting":
                r = self.table.routes[rid]
                pts = list(self._points_needed(r)) + self._overlap_points(r)
                if all(self.moving[p] is None for p in pts):
                    st.state = "set"
                    self._emit(f"route {rid} set")
        active = {}
        for rid in self.routes:
            if self.proceed_ok(rid):
                active[self.table.routes[rid].entry] = rid
        memo: dict[str, str] = {}

        def aspect(sig: str, depth=0) -> str:
            if sig in memo:
                return memo[sig]
            rid = active.get(sig)
            if rid is None:
                memo[sig] = "R"
                return "R"
            memo[sig] = "Y"  # cycle guard
            r = self.table.routes[rid]
            if r.exit_kind == "buffer":
                a = "Y"
            elif r.exit_kind == "boundary":
                a = "G"
            else:
                a = "Y" if aspect(r.exit, depth + 1) == "R" else "G"
            memo[sig] = a
            return a

        new = {s: aspect(s) for s in self.layout.signals}
        for s, a in new.items():
            if a != self.aspects.get(s):
                self._emit(f"signal {s} shows {a}")
        self.aspects = new
        for sig, rid in active.items():
            self.routes[rid].cleared = True

    # ---- snapshot for UI/API -----------------------------------------------
    def snapshot(self) -> dict:
        return {
            "aspects": dict(self.aspects),
            "points": {
                p: {"pos": self.pos[p], "moving": self.moving[p], "locks": dict(self.plocks[p])}
                for p in self.pos
            },
            "sections": {
                s: {"occupied": self.occ[s], "route": self.path_lock[s], "overlap": sorted(self.ov_lock[s])}
                for s in self.occ
            },
            "routes": {k: {**vars(v), "seen": sorted(v.seen)} for k, v in self.routes.items()},
            "timers": sorted(self.timers),
        }
