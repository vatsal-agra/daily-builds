# Shockwave

A from-scratch **microscopic traffic simulator and traffic-science lab**: IDM car-following,
MOBIL lane changing, on-ramp merging, signalised grids with four controllers, and instruments
that check the simulator against traffic-flow theory. Zero dependencies (Node ≥ 18).

**Status: Phase 5 (verification) complete:** 56 tests + review gate green (`npm test`), `sh demo.sh` tours every feature. Phase 4: live web visualizer, incident experiments,
controller tournament, JSON scenarios. Phase 3: 18 findings fixed, including 3 critical
perception bugs that caused cross-link collisions. See [REVIEW.md](REVIEW.md) and [PLAN.md](PLAN.md).

## Working now
```bash
node cli.js ring          # Sugiyama phantom jam: space-time diagram + wave speed (~ -11 km/h)
node cli.js highway       # on-ramp bottleneck: loop detectors + congestion spreading upstream
node cli.js grid --controller maxpressure
node cli.js fd            # simulated vs analytic fundamental diagram (±0.2% in the stable band)
node cli.js stability     # Wilson criterion vs simulated perturbation growth
node cli.js compare       # controller tournament with 95% CIs
node cli.js incident      # lane closure (capacity drop, recovery) + moving bottleneck
node cli.js scenario examples/two-signal-arterial.json
node cli.js serve         # live visualizer at http://localhost:8080
node tests/review_gate.mjs   # Phase 3 gate: 0 collisions, 0 emergency braking across all scenarios
```
