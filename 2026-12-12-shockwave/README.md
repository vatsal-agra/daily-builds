# Shockwave 🚦

A from-scratch **microscopic traffic simulator and traffic-science lab**. Every vehicle is an
agent driven by the **Intelligent Driver Model** (IDM), changes lanes with **MOBIL**, and
merges from on-ramps, queues at signals and dodges lane closures. The simulator is checked
against **traffic-flow theory**: the analytic fundamental diagram, Wilson's string-stability
criterion and the speed at which jam waves travel upstream.

Plain JavaScript (ES modules) with zero dependencies. The same engine runs in Node (CLI,
tests) and in the browser (live visualizer).

![Ring road phantom jam](docs/web-ring.png)

## Run it

Needs Node ≥ 18 and nothing to install.

```bash
cd 2026-12-12-shockwave
node cli.js ring                 # Sugiyama phantom-jam experiment
node cli.js serve                # live visualizer → http://localhost:8080/
sh demo.sh                       # tour of every feature (≈1 min)
npm test                         # 56 tests + the Phase 3 review gate
```

All commands accept `--json` and `--seed N`. The same seed always gives byte-identical output.

| Command | What it does |
|---|---|
| `ring [--preset sugiyama\|car] [--N] [--length] [--noise] [--svg f]` | Phantom jam on a circular road: ASCII space-time diagram, measured jam wave speed |
| `highway [--mainRate] [--rampRate] [--lanes]` | On-ramp bottleneck: loop-detector table and a space-time diagram of congestion spreading upstream |
| `grid --controller fixed\|webster\|actuated\|maxpressure` | Signalised grid with routing; delay, throughput, phase switches |
| `fd [--preset] [--densities]` | Fundamental diagram: simulated vs analytic flow at each density, plus Wilson's prediction vs what happened |
| `stability [--preset]` | Wilson's unstable band, plus perturbation probes on each side of it |
| `compare [--seeds]` | Controller tournament with 95% CIs (common random numbers) |
| `incident` | Lane closure (queue discharge, capacity drop, queue extent, recovery) and moving-bottleneck experiments |
| `scenario file.json` | Run any network described in JSON (see `examples/`) |
| `serve [--port]` | The web visualizer |

## Features
**Required (core)**
1. **IDM car-following engine:** ballistic integration, cars and trucks, ring and open roads, analytic equilibrium/capacity, deterministic seeded runs, driver heterogeneity. It handles several obstacles at once: leaders, stop lines, lane ends and closures are each evaluated, and the lowest acceleration wins.
2. **MOBIL lane changing + on-ramp merging:** safety and incentive criteria, politeness, keep-right bias, mandatory changes when a lane ends, an acceleration lane with forced merges.
3. **Signalised networks:** grids or arbitrary JSON networks, Dijkstra routing (static or travel-time-aware), Poisson sources, spillback, amber dilemma-zone decisions. Four controllers: **fixed-time**, **Webster** (re-timed from measured demand), **actuated** (gap-out, max-out, phase skipping) and **max-pressure** (Varaiya 2013, with a switching-cost hysteresis).
4. **Traffic-science instruments:** loop detectors (flow, speed, occupancy, density), trajectory recorder, space-time diagrams (ASCII and SVG), fundamental-diagram sweep vs the analytic curve, Wilson string-stability probe, a jam wave-speed estimator (space-time cross-correlation), and delay metrics free of survivorship bias.

**Stretch (all four shipped)**

5. **Live web visualizer:** ring, highway (3 × 1 km rows) and grid on canvas, cars coloured by speed, signal heads, live sliders, click a car to make it brake, close a lane or send a slow truck. It shows a scrolling space-time diagram, a live fundamental diagram against the analytic IDM curve, and a stats panel. Works at phone width.
6. **Incidents and moving bottlenecks:** timed lane closures (drivers already inside the stopping distance are exempt, like amber), slow vehicles inserted into the nearest *safe* gap, and measurement of capacity drop and recovery.
7. **Controller tournament:** seeds × controllers with common random numbers, Student-t 95% CIs and a significance verdict.
8. **JSON scenario format:** strict validation that lists *every* problem with its JSON path, built-in scenarios with overrides, and route-connectivity checks.

## What it found (selected numbers, all reproducible)
* **Fundamental diagram:** at stable densities of 5–25 veh/km the simulated flow sits within **0.2%** of the analytic IDM curve (about 1% at 120 veh/km, near jam density). From 30 to 110 veh/km, exactly Wilson's predicted unstable band (27–120), stop-and-go forms and flow drops 1–4% below equilibrium.
* **Phantom jam:** 22 cars on 230 m form a jam within about a minute. It travels upstream at **−11.3 km/h**. Two independent estimators agree (cross-correlation and tracking the slowest car), and the estimator recovers a synthetic wave's speed to within 0.05 m/s. With highway parameters the wave travels at −12.8 km/h, in line with the empirical −10 to −20 km/h.
* **Lane closure:** queue discharge past a one-lane closure is about **1,300–1,400 veh/h** against an analytic one-lane capacity of 1,836, a 24–29% capacity drop, and the queue clears about 5–6 min after reopening.
* **Controller tournament** (3×3 grid, 120 veh/h per entry, ×2 east–west, 5 seeds × 40 min): delay per arrival is **actuated 94.7 ± 4.3 s**, max-pressure 128.2 ± 13.9, Webster 143.3 ± 7.1, fixed 240.3 ± 44.5. With split phasing on single-lane approaches, actuated control wins. Max-pressure's throughput-optimality theory ignores switching losses and head-of-line blocking, and both matter here. I report this as found rather than tuning toward the expected answer.
* **Safety audit:** across every test scenario there are 0 collisions, 0 emergency brakings and 0 red-light violations. The adversarial review (see [REVIEW.md](REVIEW.md), 28 findings) started with a worst recorded deceleration of −59,998 m/s² and hidden cross-link collisions.

![Highway](docs/web-highway.png)
![Grid](docs/web-grid.png)

## Architecture
```
src/rng.js         seeded PRNG + normal/exponential draws
src/idm.js         IDM, equilibrium, capacity, partial derivatives, Wilson criterion
src/mobil.js       MOBIL decision rule (pure function)
src/network.js     links/lanes/geometry, link-graph Dijkstra
src/signals.js     fixed, Webster, actuated, max-pressure controllers
src/sim.js         time stepping, perception (multi-obstacle), lane changes, sources,
                   transfers, incidents, collision/red-light audits, metrics
src/loop.js        loop detectors
src/detectors.js   trajectories, space-time, wave speed, FD sweep, stability probe
src/incident.js    lane-closure and moving-bottleneck experiments
src/tournament.js  controller comparison with CIs
src/scenarios.js   built-in scenarios + JSON validator
src/svg.js         space-time SVG + the speed colour map
src/server.js      static server for the visualizer (traversal-safe)
cli.js · web/ · tests/ · examples/ · demo.sh
```

## Why I chose this today
The ledger has over 150 builds (physics engines, fluid solvers, flocking, CPUs, codecs, solvers)
but **no transportation build**. Traffic is the classic example of emergent collective
behaviour: nobody causes the jam. Its theory also makes sharp, falsifiable predictions:
equilibrium flow, the exact density band where waves grow, and how fast they travel. That
turns the theory into a built-in test oracle, which matches this repo's habit of verifying
against first principles. It is also a joy to watch a phantom jam form on screen.

## Where a human could take this next
* **Junction modelling:** protected/permitted left turns with gap acceptance, multi-lane approaches with turn bays, and a finite-size intersection box. These would let max-pressure show its theoretical strengths.
* **Calibration** against real trajectory data (NGSIM, highD), fitting IDM/MOBIL parameters per driver population.
* **Network-level control:** green-wave offset optimisation, perimeter control on a macroscopic fundamental diagram, or reinforcement-learning signal controllers benchmarked in the tournament harness.
* **Connected/automated vehicles:** a fraction of ACC/CACC vehicles with shorter headways, and testing whether they damp phantom jams (Stern et al. 2018 did this with one car on a ring).
* **Scale:** move the hot loop to WebAssembly or a Web Worker for city-sized networks. Import OpenStreetMap road graphs.
* **Dynamic traffic assignment:** iterate routing to user equilibrium and demonstrate Braess's paradox.

## Honest limitations
* Split phasing only, single-lane grid approaches, and a zero-length intersection box (no conflict model inside it).
* MOBIL's keep-right rule can still produce brisk pass-and-return manoeuvres (cooldown 5 s).
* Wilson's criterion is a continuous-time result. With `dt > 0.5 s`, densities near the band edge can wobble numerically (`fd` warns).
