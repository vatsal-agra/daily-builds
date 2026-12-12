# Shockwave — Plan

## Concept
A from-scratch **microscopic traffic simulator and traffic-science laboratory**.
Every vehicle is an agent driven by the **Intelligent Driver Model** (Treiber,
Hennecke & Helbing 2000), changes lanes using **MOBIL** (Kesting, Treiber &
Helbing 2007), and drives on a road network of links, lanes, on-ramps and
signalised intersections. The point is not just to animate cars: it is to
*reproduce traffic science* and check the simulator against theory:

* **Phantom jams.** On a ring road with no bottleneck, stop-and-go waves
  appear out of nowhere (Sugiyama et al. 2008: 22 cars on a 230 m circle).
* **The fundamental diagram.** The flow–density curve that the simulator
  measures must match the IDM's *analytic* equilibrium curve.
* **Linear string stability.** Wilson's criterion, computed from the
  model's partial derivatives, predicts which densities grow waves. The
  simulator has to agree with that prediction.
* **Jam propagation speed.** Waves travel upstream at roughly −15 km/h,
  a well-known empirical stylized fact. The simulator measures it from its
  own trajectories.
* **Signal control.** Fixed-time, Webster-optimal, actuated and
  **max-pressure** (Varaiya 2013) controllers run on a grid network with
  routing and spillback. They are compared on delay and throughput.

## Why it's interesting
The ledger has 150+ builds (physics engines, fluid, flocking, N-body, CPUs,
codecs) but **no transportation build**. Traffic is the classic example
of emergent collective behaviour, and its theory makes falsifiable,
quantitative predictions (equilibrium flow, stability boundaries, wave
speed). Those predictions become a built-in test oracle. The UI is also
fun to watch: phantom jams form in front of you.

## Architecture (JavaScript ES modules, zero dependencies)
Node and the browser share one engine. There is no build step and no bundler.

```
src/
  rng.js          seeded PRNG (mulberry32) + Poisson/normal draws
  idm.js          IDM acceleration, equilibrium gap/flow, partial derivatives,
                  Wilson string-stability test
  mobil.js        MOBIL lane-change decision (incentive + safety + politeness,
                  keep-right bias)
  road.js         Link/lane geometry, ring and open links, vehicle storage
                  sorted by position, leader/follower queries across links
  network.js      Nodes, links, movements, routing (Dijkstra on free-flow or
                  live travel time), sources/sinks
  signals.js      Controllers: fixed-time, Webster, actuated (gap-out),
                  max-pressure; 4 single-approach phases (conflict-free)
  sim.js          Ballistic time stepping, lane changes, link transfers,
                  ramps, incidents, sources (Poisson), stats hooks
  detectors.js    Loop detectors (flow/occupancy/speed), trajectory recorder,
                  space-time diagram, fundamental-diagram sweep, wave-speed
                  estimator, travel-time/delay stats
  scenarios.js    Ring (Sugiyama), highway with on-ramp, signalised grid,
                  plus a JSON scenario loader with validation
cli.js            Node CLI: run / sweep / stability / compare / scenario
web/              index.html + app.js + style.css: live canvas visualizer
tests/            node:test suites (+ Playwright UI smoke test)
```

## Features
| # | Feature | Status |
|---|---------|--------|
| 1 | **IDM car-following engine**: ballistic integration, heterogeneous cars/trucks, ring and open roads, deterministic seeded runs, analytic equilibrium | required |
| 2 | **MOBIL lane changing + on-ramp merging**: multi-lane links, politeness, safe-braking limit, keep-right bias, merge zone with forced merges at ramp end | required |
| 3 | **Signalised grid network**: routing, Poisson sources/sinks, link transfers with spillback, 4 controllers (fixed, Webster, actuated, max-pressure) | required |
| 4 | **Traffic-science instruments**: loop detectors, trajectory recorder, space-time diagram, fundamental-diagram sweep vs analytic curve, Wilson stability prediction vs simulated growth, jam wave-speed estimator, delay/throughput stats | required |
| 5 | **Live web visualizer**: canvas rendering, scenario picker, live sliders, speed-coloured cars, live space-time diagram and FD scatter | stretch |
| 6 | **Incidents & moving bottlenecks**: lane closures and slow vehicles injected at runtime; capacity-drop measurement | stretch |
| 7 | **Controller tournament**: seeded multi-run comparison of signal controllers with confidence intervals | stretch |
| 8 | **JSON scenario format** with strict validation and helpful errors | stretch |

## Gates
* Phase 2: features 1–4 work end to end (CLI demos show it).
* Phase 5: tests check the simulator against theory (equilibrium flow, Wilson
  boundary, wave speed range, conservation of vehicles, no collisions),
  plus CLI and UI tests.
