# Shockwave

A from-scratch **microscopic traffic simulator and traffic-science lab**: IDM car-following,
MOBIL lane changing, on-ramp merging, signalised grids with four controllers, and instruments
that check the simulator against traffic-flow theory. Zero dependencies (Node ≥ 18).

**Status: Phase 2 (core build) complete.** See [PLAN.md](PLAN.md).

## Working now
```bash
node cli.js ring          # Sugiyama phantom jam: space-time diagram + wave speed (~ -11 km/h)
node cli.js highway       # on-ramp bottleneck: loop detectors + congestion spreading upstream
node cli.js grid --controller maxpressure
node cli.js fd            # simulated vs analytic fundamental diagram (±0.2% in the stable band)
node cli.js stability     # Wilson criterion vs simulated perturbation growth
node cli.js compare       # controller tournament with 95% CIs
```
