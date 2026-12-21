"""Continuous-time train simulator driving the interlocking.

Trains have a length, a top speed, acceleration and braking. Each tick a train works out
how far it can go (its *movement authority*): to the next signal at danger, a buffer
stop, or points that are still moving. It then follows a braking curve towards that point.
Track-circuit occupancy is worked out from the space each train covers and fed to the
interlocking as events.

The simulator also watches for safety violations: two trains in one section, trains
running onto moving or wrongly-set points, points moving under a train, and trains
passing a signal at danger (SPAD).
"""
from __future__ import annotations

import math
import shlex
from dataclasses import dataclass, field

from .interlocking import Interlocking
from .layout import Layout

OUTSIDE = "__outside__"


@dataclass
class Train:
    name: str
    origin: str
    dest: str | None
    length: float = 120.0
    vmax: float = 25.0  # m/s
    accel: float = 0.8
    decel: float = 1.0
    depart: float = 0.0
    # (element, entry_end, chosen exit end or None)
    trail: list = field(default_factory=list)
    head_off: float = 0.0
    v: float = 0.0
    state: str = "waiting"  # waiting | running | exited | derailed
    exit_boundary: str | None = None
    log: list = field(default_factory=list)
    stopped_at: str | None = None

    def to_dict(self):
        return {
            "name": self.name,
            "origin": self.origin,
            "dest": self.dest,
            "length": self.length,
            "speed": round(self.v, 2),
            "state": self.state,
            "head": self.trail[-1][0] if self.trail else None,
            "head_off": round(self.head_off, 1),
            "trail": [[e, en, ex] for e, en, ex in self.trail],
            "exit_boundary": self.exit_boundary,
        }


INCIDENT_KINDS = {"spad"}  # recorded, but not an accident


@dataclass
class Violation:
    t: float
    kind: str
    detail: str

    @property
    def severity(self) -> str:
        return "incident" if self.kind in INCIDENT_KINDS else "accident"

    def __str__(self):
        return f"t={self.t:7.1f}s  {self.kind.upper()} ({self.severity}): {self.detail}"


class Simulator:
    def __init__(self, ixl: Interlocking, dt: float = 0.5, point_time: float = 6.0,
                 approach_time: float = 60.0, overlap_time: float = 30.0):
        self.ixl = ixl
        self.layout: Layout = ixl.layout
        self.dt = dt
        self.point_time = point_time
        self.approach_time = approach_time
        self.overlap_time = overlap_time
        self.t = 0.0
        self.trains: dict[str, Train] = {}
        self.events: list[tuple[float, str]] = []
        self.violations: list[Violation] = []
        self.point_due: dict[str, tuple[str, float]] = {}
        self.timer_due: dict[tuple[str, str], float] = {}
        self.occupied: dict[str, set[str]] = {e: set() for e in self.layout.elements}
        self.ars = None
        self.commands: list[tuple[float, str, tuple]] = []
        self.stored: list[str] = []  # stored route requests, retried every tick
        ixl.listeners.append(lambda m: self.events.append((self.t, m)))

    # ---- public API ------------------------------------------------------------
    def log(self, msg: str):
        self.events.append((self.t, msg))

    def add_train(self, name: str, origin: str, dest: str | None = None, **kw) -> Train:
        if name in self.trains:
            raise ValueError(f"duplicate train '{name}'")
        if origin not in self.layout.boundaries.values():
            raise ValueError(f"train {name}: unknown boundary '{origin}'")
        if not self.layout.can_enter(origin):
            raise ValueError(f"train {name}: boundary '{origin}' is exit-only")
        if dest is not None and dest not in self.layout.boundaries.values() and not self._is_buffer(dest):
            raise ValueError(f"train {name}: unknown destination '{dest}'")
        for k in ("length", "vmax", "accel", "decel", "depart"):
            if k in kw and (not isinstance(kw[k], (int, float)) or kw[k] < 0 or math.isnan(kw[k])):
                raise ValueError(f"train {name}: {k} must be a non-negative number")
        if kw.get("length", 1) <= 0 or kw.get("vmax", 1) <= 0 or kw.get("decel", 1) <= 0:
            raise ValueError(f"train {name}: length, speed and decel must be positive")
        tr = Train(name, origin, dest, **kw)
        self.trains[name] = tr
        return tr

    def _is_buffer(self, ref: str) -> bool:
        return any(f"{e}.{x}" == ref for e, x in self.layout.buffers)

    def schedule(self, t: float, cmd: str, *args):
        self.commands.append((t, cmd, args))
        self.commands.sort(key=lambda c: c[0])

    def run(self, seconds: float):
        end = self.t + seconds
        while self.t < end - 1e-9:
            self.step()

    # ---- core loop ----------------------------------------------------------
    def step(self):
        dt = self.dt
        # scheduled signaller commands
        while self.commands and self.commands[0][0] <= self.t + 1e-9:
            _, cmd, args = self.commands.pop(0)
            self._do(cmd, args)
        # point machines and timers
        for p, tgt in self.ixl.moving.items():
            if tgt is None:
                self.point_due.pop(p, None)
            elif p not in self.point_due or self.point_due[p][0] != tgt:
                self.point_due[p] = (tgt, self.t + self.point_time)
        for p, (tgt, due) in list(self.point_due.items()):
            if due <= self.t + 1e-9:
                del self.point_due[p]
                self.ixl.point_arrived(p)
        for tm in list(self.ixl.timers):
            if tm not in self.timer_due:
                self.timer_due[tm] = self.t + (self.approach_time if tm[1] == "approach" else self.overlap_time)
        for tm in list(self.timer_due):
            if tm not in self.ixl.timers:
                del self.timer_due[tm]
            elif tm[1] == "overlap" and self._train_moving_in(self.ixl.table.routes[tm[0]].sections[-1]):
                # the overlap timer only runs once the train has come to a stand
                self.timer_due[tm] = self.t + self.overlap_time
            elif self.timer_due[tm] <= self.t + 1e-9:
                del self.timer_due[tm]
                self.ixl.timer_expired(*tm)
        for rid in list(self.stored):
            if rid in self.ixl.routes:
                self.stored.remove(rid)
                continue
            res = self.ixl.request(rid)
            if res:
                self.stored.remove(rid)
        if self.ars is not None:
            self.ars.step(self)
        for tr in self.trains.values():
            if tr.state == "waiting" and tr.depart <= self.t + 1e-9:
                self._try_enter(tr)
            elif tr.state == "running":
                self._move(tr, dt)
        self._update_occupancy()
        self.t = round(self.t + dt, 6)

    def _do(self, cmd: str, args: tuple):
        if cmd == "set":
            res = self.ixl.request(args[0])
            if not res:
                self.log(f"REFUSED set {args[0]}: {res.reason}")
        elif cmd == "cancel":
            res = self.ixl.cancel(args[0])
            if not res:
                self.log(f"REFUSED cancel {args[0]}: {res.reason}")
        elif cmd == "call":
            if args[0] not in self.stored and args[0] not in self.ixl.routes:
                res = self.ixl.request(args[0])
                if not res:
                    self.stored.append(args[0])
                    self.log(f"route {args[0]} stored ({res.reason})")
        elif cmd == "points":
            res = self.ixl.move_points(args[0], args[1])
            if not res:
                self.log(f"REFUSED points {args[0]} {args[1]}: {res.reason}")
        else:  # pragma: no cover - guarded by the scenario parser
            raise ValueError(cmd)

    # ---- train movement -----------------------------------------------------
    def _train_moving_in(self, section: str) -> bool:
        return any(tr.v > 0 and section in self.covered(tr) for tr in self.trains.values())

    def _try_enter(self, tr: Train):
        el, end = self.layout.boundary_end(tr.origin)
        if self.occupied[el] or self.ixl.path_lock[el] or self.ixl.ov_lock[el]:
            if tr.stopped_at != "fringe":
                tr.stopped_at = "fringe"
                self.log(f"train {tr.name} held at boundary {tr.origin} ({el} not free)")
            return
        tr.trail = [(OUTSIDE, None, None), (el, end, None)]
        tr.head_off = 0.0
        tr.v = min(tr.vmax, 15.0)
        tr.state = "running"
        tr.stopped_at = None
        self.log(f"train {tr.name} enters at {tr.origin} heading for {tr.dest or 'anywhere'}")

    def _exit_of(self, el_name: str, entry: str) -> str | None:
        """Exit end a train will take from element el entered via ``entry``; None if blocked."""
        el = self.layout.elements[el_name]
        if el.kind == "track":
            return el.exits_from(entry)[0]
        if entry != "toe":
            return "toe"
        if self.ixl.moving[el_name] is not None:
            return None
        return "n" if self.ixl.pos[el_name] == "N" else "r"

    def _authority(self, tr: Train) -> tuple[float, str]:
        """Distance the train may travel, and what limits it."""
        horizon = tr.vmax ** 2 / (2 * tr.decel) + 50.0
        el, entry, _ = tr.trail[-1]
        if el == OUTSIDE:
            return math.inf, "clear"
        dist = self.layout.elements[el].length - tr.head_off
        while True:
            ex = self._exit_of(el, entry)
            if ex is None:
                return max(dist - self.layout.elements[el].length, 0.0), f"points {el} moving"
            end = (el, ex)
            sig = self.layout.signal_at.get(end)
            if sig and self.ixl.aspects[sig] == "R":
                return dist, f"signal {sig}"
            if end in self.layout.buffers:
                return dist, "buffer stop"
            if end in self.layout.boundaries:
                return math.inf, "boundary"
            if dist > horizon:
                return math.inf, "clear"
            nxt = self.layout.links[end]
            el, entry = nxt
            dist += self.layout.elements[el].length

    def _move(self, tr: Train, dt: float):
        auth, why = self._authority(tr)
        margin = 5.0
        if auth == math.inf:
            target = tr.vmax
        else:
            # Largest speed from which a service brake (75% of full braking) still stops
            # short of the limit after travelling one more tick at that speed.
            b = 0.75 * tr.decel
            room = max(auth - margin, 0.0)
            target = -b * dt + math.sqrt((b * dt) ** 2 + 2 * b * room)
        v = min(tr.v + tr.accel * dt, tr.vmax, target)
        v = max(v, tr.v - tr.decel * dt, 0.0)
        if auth - margin <= 0.05 and tr.v <= tr.decel * dt + 1e-9:
            v = 0.0
        tr.v = v
        if v == 0.0:
            if tr.stopped_at != why:
                tr.stopped_at = why
                self.log(f"train {tr.name} stopped at {why}")
            return
        tr.stopped_at = None
        self._advance(tr, v * dt)

    def _advance(self, tr: Train, d: float):
        while d > 1e-9 and tr.state == "running":
            el, entry, _ = tr.trail[-1]
            if el == OUTSIDE:
                tr.head_off += d
                if tr.head_off >= tr.length:
                    tr.state = "exited"
                    tr.trail = []
                    self.log(f"train {tr.name} left the area at {tr.exit_boundary}")
                return
            room = self.layout.elements[el].length - tr.head_off
            if d < room:
                tr.head_off += d
                return
            d -= room
            ex = self._exit_of(el, entry)
            if ex is None:
                self._violation("derailment", f"train {tr.name} ran onto points {el} while they were moving")
                tr.state = "derailed"
                tr.v = 0.0
                return
            tr.trail[-1] = (el, entry, ex)
            end = (el, ex)
            sig = self.layout.signal_at.get(end)
            if sig and self.ixl.aspects[sig] == "R":
                self._violation("spad", f"train {tr.name} passed signal {sig} at danger at {tr.v:.1f} m/s")
            if end in self.layout.buffers:
                self._violation("buffer collision", f"train {tr.name} hit the buffer stop at {el}.{ex}")
                tr.state = "derailed"
                tr.v = 0.0
                tr.head_off = self.layout.elements[el].length
                return
            if end in self.layout.boundaries:
                tr.exit_boundary = self.layout.boundaries[end]
                tr.trail.append((OUTSIDE, None, None))
                tr.head_off = 0.0
                if tr.dest and tr.dest != tr.exit_boundary:
                    self.log(f"train {tr.name} misrouted: leaving at {tr.exit_boundary}, wanted {tr.dest}")
                continue
            nel, nentry = self.layout.links[end]
            nobj = self.layout.elements[nel]
            if nobj.kind == "points" and nentry != "toe":
                want = "N" if nentry == "n" else "R"
                if self.ixl.moving[nel] is not None or self.ixl.pos[nel] != want:
                    self._violation(
                        "derailment",
                        f"train {tr.name} ran through points {nel} from the {nentry} leg while they were "
                        f"{'moving' if self.ixl.moving[nel] else 'set ' + self.ixl.pos[nel]}",
                    )
                    tr.state = "derailed"
                    tr.v = 0.0
                    return
            tr.trail.append((nel, nentry, None))
            tr.head_off = 0.0
        self._trim(tr)

    def _trim(self, tr: Train):
        """Drop trail elements entirely behind the tail."""
        if not tr.trail:
            return
        covered = tr.head_off
        keep = 1
        for i in range(len(tr.trail) - 2, -1, -1):
            if covered >= tr.length:
                break
            el = tr.trail[i][0]
            covered += self.layout.elements[el].length if el != OUTSIDE else math.inf
            keep += 1
        tr.trail = tr.trail[-keep:]

    def covered(self, tr: Train) -> list[str]:
        if tr.state not in ("running", "derailed") or not tr.trail:
            return []
        self._trim(tr)
        return [e for e, _, _ in tr.trail if e != OUTSIDE]

    def _update_occupancy(self):
        new = {e: set() for e in self.layout.elements}
        for tr in self.trains.values():
            for e in self.covered(tr):
                new[e].add(tr.name)
        for e, names in new.items():
            if len(names) > 1 and len(self.occupied[e]) <= 1:
                self._violation("collision", f"trains {', '.join(sorted(names))} are in section {e} together")
        for p in self.layout.points:
            if new[p] and self.ixl.moving[p] is not None:
                self._violation("points moved under train", f"points {p} moving with {', '.join(sorted(new[p]))} on them")
        # occupations first, then clearances, as track circuits would report them
        for e in self.layout.elements:
            if new[e] and not self.occupied[e]:
                self.ixl.occupy(e, True)
        for e in self.layout.elements:
            if not new[e] and self.occupied[e]:
                self.ixl.occupy(e, False)
        self.occupied = new

    @property
    def accidents(self) -> list:
        return [v for v in self.violations if v.severity == "accident"]

    def _violation(self, kind: str, detail: str):
        v = Violation(self.t, kind, detail)
        if not any(x.kind == kind and x.detail == detail for x in self.violations[-5:]):
            self.violations.append(v)
            self.log(f"!! {kind.upper()}: {detail}")

    def snapshot(self) -> dict:
        return {
            "t": self.t,
            "interlocking": self.ixl.snapshot(),
            "trains": [tr.to_dict() for tr in self.trains.values()],
            "violations": [{**vars(v), "severity": v.severity} for v in self.violations],
            "events": [[t, m] for t, m in self.events[-200:]],
            "point_due": {p: [tgt, due] for p, (tgt, due) in self.point_due.items()},
            "ars": self.ars.snapshot() if self.ars else None,
            "stored": list(self.stored),
        }


# ---- scenario files ---------------------------------------------------------------
class ScenarioError(Exception):
    pass


def _num(s: str, what: str, line: int) -> float:
    try:
        v = float(s)
    except ValueError:
        raise ScenarioError(f"line {line}: {what} must be a number, got '{s}'") from None
    if not math.isfinite(v) or v < 0:
        raise ScenarioError(f"line {line}: {what} must be a non-negative number, got '{s}'")
    return v


def load_scenario(sim: Simulator, text: str) -> float:
    """Apply a scenario to a simulator; returns how long to run."""
    run_for = 0.0
    for ln, raw in enumerate(text.splitlines(), start=1):
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        toks = shlex.split(line)
        kw = toks[0].lower()
        if kw == "train":
            # train NAME from BOUNDARY [to DEST] [at T] [length=L] [speed=V] [decel=D] [accel=A]
            if len(toks) < 4 or toks[2] != "from":
                raise ScenarioError(f"line {ln}: usage: train NAME from BOUNDARY [to DEST] [at T] [length=..] [speed=..]")
            name, origin = toks[1], toks[3]
            rest = toks[4:]
            kwargs = {}
            dest = None
            i = 0
            while i < len(rest):
                t = rest[i]
                if t == "to" and i + 1 < len(rest):
                    dest = rest[i + 1]
                    i += 2
                elif t == "at" and i + 1 < len(rest):
                    kwargs["depart"] = _num(rest[i + 1], "departure time", ln)
                    i += 2
                elif "=" in t:
                    k, v = t.split("=", 1)
                    key = {"length": "length", "speed": "vmax", "decel": "decel", "accel": "accel"}.get(k)
                    if key is None:
                        raise ScenarioError(f"line {ln}: unknown train attribute '{k}'")
                    kwargs[key] = _num(v, k, ln)
                    i += 1
                else:
                    raise ScenarioError(f"line {ln}: unexpected '{t}'")
            try:
                sim.add_train(name, origin, dest, **kwargs)
            except ValueError as exc:
                raise ScenarioError(f"line {ln}: {exc}") from None
        elif kw == "at":
            if len(toks) < 3:
                raise ScenarioError(f"line {ln}: usage: at T set|call|cancel ROUTE  /  at T points P N|R")
            t = _num(toks[1], "time", ln)
            cmd = toks[2].lower()
            if cmd in ("set", "cancel", "call") and len(toks) == 4:
                if toks[3] not in sim.ixl.table.routes:
                    raise ScenarioError(f"line {ln}: no such route '{toks[3]}'")
                sim.schedule(t, cmd, toks[3])
            elif cmd == "points" and len(toks) == 5:
                if toks[3] not in sim.ixl.pos or toks[4] not in ("N", "R"):
                    raise ScenarioError(f"line {ln}: usage: at T points POINTS N|R")
                sim.schedule(t, "points", toks[3], toks[4])
            else:
                raise ScenarioError(f"line {ln}: usage: at T set|call|cancel ROUTE  /  at T points P N|R")
        elif kw == "ars":
            if len(toks) != 2 or toks[1] not in ("on", "off"):
                raise ScenarioError(f"line {ln}: usage: ars on|off")
            if toks[1] == "on":
                from .ars import ARS

                sim.ars = ARS(sim.ixl.table)
            else:
                sim.ars = None
        elif kw == "run":
            if len(toks) != 2:
                raise ScenarioError(f"line {ln}: usage: run SECONDS")
            run_for = _num(toks[1], "run time", ln)
        else:
            raise ScenarioError(f"line {ln}: unknown command '{toks[0]}' (train, at, ars, run)")
    return run_for
