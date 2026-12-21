# Signalbox — PLAN

## Concept
**Signalbox** is a from-scratch **railway interlocking system**: the safety-critical logic
that sits between a signaller's panel and the trackside equipment and guarantees that no
two trains are ever given conflicting movements. You describe a track layout in a small text
language. Signalbox then:

1. **derives the interlocking table** (every route, its required point positions, its
   overlap, its conflicting routes and its flank protection) automatically from the track
   topology. On a real railway this table is written by hand by signalling engineers and is a
   notorious source of errors;
2. **runs the interlocking**: route setting, point moving and locking, signal aspects,
   sectional route release, approach locking, and trains that obey the signals;
3. **proves it safe** by exhaustively exploring every reachable state of the
   interlocking + trains, with counterexample traces when something is wrong. It can also
   seed faults ("forget this conflict", "release a route early") to show that the checker
   catches each one.

## Why it's interesting
Railway interlocking is one of the oldest formally-verified industrial domains
(mechanical lever frames from the 1850s, relay interlocking, then Solid State Interlocking
and B-method proofs on the Paris Métro). None of the ~190 earlier builds in this repo
touch safety-critical control systems. The project combines a DSL, graph algorithms, a
discrete-event simulator and an explicit-state model checker in one domain where the payoff
is concrete: *two trains can't end up in the same section of track*.

## Architecture (Python 3 stdlib only; vanilla JS UI)
```
layout text ──► parser.py ──► Layout (elements, ends, links, signals, boundaries)
                                │
                                ▼
                       tablegen.py  ── route search (DFS from each signal), overlaps,
                                │      conflicts, flank protection ──► InterlockingTable
                                ▼
          interlocking.py  ◄── requests (set/cancel route) from CLI / UI / ARS
                │  points, locks, aspects, sectional release, approach locking
                ▼
             sim.py  ── trains with length, speed, braking; occupancy → interlocking
                │
                ├── verify.py  ── abstract discrete model, BFS over all states,
                │                 invariants, counterexample traces, fault injection
                ├── ars.py     ── timetable-driven automatic route setting + deadlock detection
                └── server.py  ── stdlib HTTP JSON API + web/ signal-box panel (SVG)
```

## Features
| # | Feature | Kind |
|---|---------|------|
| 1 | **Layout language**: tracks, points, signals, boundaries, buffer stops, links; parser with line/column errors and topology validation (dangling ends, double links, unreachable elements, signals facing a buffer) | required |
| 2 | **Automatic interlocking-table generation**: every route entry signal → exit signal/boundary/buffer; point positions; overlaps; conflicting routes (shared sections, opposing, point disagreement); flank protection from neighbouring points; output as text, Markdown, CSV | required |
| 3 | **Interlocking engine + train simulator**: route request checks, point moving with travel time and detection, route/point locking, 3-aspect signals (R/Y/G), signal replacement when a train passes, sectional route release, approach locking with a timed release, overlap release; trains with length/speed/braking that obey aspects; scenario files run from the CLI with an event log | required |
| 4 | **Exhaustive safety verifier**: an abstract discrete model of the same interlocking rules; BFS over every reachable state for N trains; invariants (no collision, no points moved under a train, no train over points that aren't set and locked, no proceed aspect without a locked route); shortest counterexample trace on failure; **fault injection** that removes a conflict / skips a lock / releases early, so the checker can show it catches each fault | required |
| 5 | **Web signal-box panel**: auto-laid-out SVG schematic of any layout, click entry→exit signals to set routes, live trains, aspects, occupancy and locks, interlocking table view, event log | stretch |
| 6 | **Automatic Route Setting (ARS)**: timetable of trains (entry, destination, time); routes are set for each train as it approaches, with deadlock detection (circular wait) | stretch |
| 7 | **Table diff / audit**: compare a hand-written interlocking table against the derived one and report missing conflicts (the classic real-world error) | stretch |

## Done means
Each required feature works end to end from the CLI, the review findings are fixed, there are
automated tests for every feature plus a demo script, and the README is complete.
