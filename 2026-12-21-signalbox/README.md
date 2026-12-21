# Signalbox

**A from-scratch railway interlocking.** You describe a track layout in a small text
language. Signalbox derives the interlocking table, runs it live with trains, and proves
by exhaustive search that no reachable state lets two trains collide or points move
under a train. When it is unsafe, it hands you the shortest sequence of events that
leads to the crash.

![Signalbox web panel](docs/panel.png)

```
$ python3 -m signalbox verify examples/ashby.sbx --fault no_conflict_check --physical
UNSAFE with fault(s) no_conflict_check: COLLISION: train A moving P2 -> T2 runs into train B in T2
Shortest counterexample (8 steps):
    1. signaller sets S1-S2
    2. signaller sets S4-S5
    3. train A enters at EAST into T4
    4. train B enters at WEST into T1
    5. train B moves T1 -> P1 past S1 (Y)
    6. train B moves P1 -> T2
    7. train A moves T4 -> P2 past S4 at danger (it saw S4 clear and cannot stop in time)
    8. train A moves P2 -> T2
```

## How to run

Python 3.10+, standard library only. The web panel is vanilla JS with no build step.
The tests need `pytest`. The panel walkthrough in `demo.sh` needs Node with Playwright
and is skipped without it.

```bash
cd 2026-12-21-signalbox
python3 -m signalbox check  examples/ashby.sbx                       # parse + validate a layout
python3 -m signalbox table  examples/kelby.sbx --reasons             # derived interlocking table (text|md|csv|json)
python3 -m signalbox run    examples/ashby.sbx examples/ashby_cross.scn       # two trains cross at a loop
python3 -m signalbox run    examples/ashby.sbx examples/ashby_approach.scn    # approach locking saves the day...
python3 -m signalbox run    examples/ashby.sbx examples/ashby_approach.scn --fault no_approach_lock   # ...and without it
python3 -m signalbox run    examples/ashby.sbx examples/ashby_ars.scn         # automatic route setting
python3 -m signalbox run    examples/ashby.sbx examples/ashby_deadlock.scn    # ARS spots a deadlock
python3 -m signalbox run    examples/kelby.sbx examples/kelby_bay.scn         # bay platform, reversal, wrong-line move
python3 -m signalbox verify examples/ashby.sbx --trains 2                     # exhaustive proof (~3 s)
python3 -m signalbox verify examples/kelby.sbx --trains 2                     # bigger junction (~50 s, 173k states)
python3 -m signalbox verify examples/ashby.sbx --fault-matrix                 # does the checker catch each seeded fault?
python3 -m signalbox audit  examples/kelby.sbx examples/kelby_hand.csv        # check a hand-written table, prove its error
python3 -m signalbox serve  examples/kelby.sbx --scenario examples/kelby_bay.scn --ars   # web panel on :8765
./demo.sh            # every feature, with checks (QUICK=1 skips the 1-minute Kelby proof)
python3 -m pytest -q tests
```

Exit codes: `0` ok or safe, `1` accident or unsafe, `2` bad input, `3` verification
was cut off by `--max-states` (a bounded result, not a proof).

## The layout language

```
layout "Ashby Loop"
track  T1 len=400            # a track-circuit section, ends a and b
points P1 len=60             # ends toe, n (normal leg), r (reverse leg)
track  T3 len=500 lane=1     # optional drawing hint
boundary WEST at T1.a both   # trains enter/leave here (entry | exit | both)
buffer BAY.b                 # dead end
link T1.b P1.toe
signal S1 at T1.b            # protects movements leaving T1 through end b
```
Errors carry line, column and a caret. Unconnected ends, double links, signals facing a
buffer or boundary, bad lengths and unknown attributes are all rejected.

Scenarios (`.scn`): `train NAME from BOUNDARY [to DEST] [at T] [length= speed= decel= accel=]`,
`at T set|call|cancel ROUTE` (`call` stores the request and retries until granted),
`at T points P N|R`, `at T reverse TRAIN [to DEST]`, `ars on|off`, `run SECONDS`.

## Features

Required:
1. **Layout language.** Parser with positioned errors and topology validation:
   dangling ends, double links, connectivity, signals facing nothing, entry/exit
   boundaries.
2. **Automatic interlocking table.** Every route from entry signal to exit signal,
   boundary or buffer, including parallel paths (`S1-E(A)` and `S1-E(B)`). Each route
   gets its point positions, its overlap (facing overlap points are locked "as found",
   trailing ones in a fixed position), flank protection from neighbouring points, its
   approach-locking area (back to the previous signal, up to 1.5 km), and conflicting
   routes with a stated reason. Output as text, Markdown, CSV or JSON.
3. **Interlocking engine and train simulator.** The engine is event-driven and
   deterministic. It covers route request checks, point moving and detection, route,
   overlap and flank locking, 3-aspect signals (R/Y/G), signal replacement, sectional
   route release, approach locking with a timer, overlap release by timer, swinging of
   facing overlap points, and a berth release for routes into buffer stops. Trains have
   length, speed and braking curves, and are sub-stepped so the track circuits see every
   section. Fringe entry is protected up to the first signal. The simulator classifies
   violations as **accidents** (collision, derailment, points moved under a train) or
   **incidents** (SPAD).
4. **Exhaustive safety verifier.** A BFS over every reachable state of the *same*
   `Interlocking` class, driven by an adversarial environment:
   * any route request, cancellation or point swing, at any time;
   * points arriving and timers expiring in any order;
   * trains entering at any boundary;
   * drivers committed past a signal they saw clear;
   * trains overrunning an exit signal into the overlap;
   * trains reversing at buffers.

   It checks for collision, derailment, points moving under a train and unprotected
   movements, and returns the shortest counterexample. Six **seeded faults** show that
   the checker catches each kind of bug. The summary reports coverage (routes set,
   signals cleared) and warns when a result is vacuous or bounded.

Stretch (all shipped):

5. **Web signal-box panel.** An auto-laid-out SVG schematic of any layout: lanes and
   orientation are worked out from the topology. Click entry then exit to set a route,
   click a lit signal to cancel it, click points to swing them. It shows live trains,
   occupancy, route and overlap locks, aspects, an event log, ARS, fault injection, and
   a "Verify all states" button. Light and dark themes; works on a phone.
6. **Automatic Route Setting.** Shortest route plans to each train's destination,
   looking two signals ahead. Every request still goes through the interlocking.
   Deadlocks are found as strongly connected components of the wait-for graph among
   trains that have been at a stand for 120 s.
7. **Hand-table audit.** Compares a hand-written CSV interlocking table with the derived
   one and reports missing, one-way or extra conflicts, wrong points and unknown routes.
   It then **proves** any unsafe difference: the verifier runs a table-driven
   interlocking that trusts the hand table and returns a collision trace (17 steps for
   the Kelby example).

## Why I built this today

The ledger holds ~190 builds: compilers, databases, solvers, codecs, emulators,
physics. None of them is a **safety-critical control system**. Railway interlocking is
the classic one. It runs from 1850s mechanical lever frames to the B-method proofs
behind Paris Métro Line 14. Interlocking tables are still often written by hand, and a
missing conflict is exactly the error that kills people. The domain fits a single day
well because it exercises four different skills: a DSL, graph search (route and table
derivation), a discrete-event simulator, and an explicit-state model checker. The
model checker is the most satisfying part: it judges the real engine code, so the proof
covers the code that runs, not a hand-written model of it.

## Layout of the code

| file | what |
|---|---|
| `signalbox/layout.py` | layout language parser, model, validation, entry blocks |
| `signalbox/tablegen.py` | route search, overlaps, flank, approach areas, conflicts, table formatting |
| `signalbox/interlocking.py` | the interlocking state machine (+ fault injection, hand-table mode) |
| `signalbox/sim.py` | continuous train simulator, scenario language |
| `signalbox/verify.py` | exhaustive BFS verifier, fault matrix |
| `signalbox/ars.py` | automatic route setting + deadlock detection |
| `signalbox/audit.py` | hand-table audit with counterexample proof |
| `signalbox/geometry.py`, `server.py`, `web/` | schematic auto-layout, HTTP API, panel UI |
| `tests/` | 73 pytest tests (incl. one per review finding) + `ui_check.js` panel walkthrough |

[PLAN.md](PLAN.md) has the original plan. [REVIEW.md](REVIEW.md) has the 19
adversarial-review findings and their fixes.

## Where a human could take this next

* **Speed up the verifier.** Possible steps: partial-order reduction (most signaller
  actions commute), symmetry reduction over identical trains, and a compiled state
  encoding. That would take it from ~3.5k states/s to millions, so real station layouts
  (hundreds of routes) and 3–4 trains become feasible. A SAT/BDD backend (k-induction)
  would scale further still.
* **Import real data.** Read railML or OpenStreetMap railway tags to build layouts of
  real junctions, and output tables in a standard signalling format.
* **Richer signalling.** Possible additions: 4-aspect signals and speed codes, permissive
  and call-on routes, shunting signals, level crossings, train describer berths, and
  timetable-driven ARS with priorities and junction-margin rules.
* **Longer overruns.** Model overruns of more than one section so flank protection is
  exercised too (the current overrun model tests overlaps only).
* **Training simulator.** Scored signaller exercises (delay minutes, SPAD risk) with the
  verifier explaining *why* a request was refused.
