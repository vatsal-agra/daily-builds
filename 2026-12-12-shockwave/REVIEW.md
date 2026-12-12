# Shockwave — Adversarial Review (Phase 3)

I attacked the Phase 2 build as a hostile reviewer would. I did not trust the summary
numbers. I instrumented the simulator (worst deceleration, a census of emergency braking,
collision audits across link boundaries) and drove it with hostile inputs. Each finding
below was reproduced, root-caused and fixed. The gate, a fresh run-through that hits none
of them, is at the bottom.

## Findings and fixes

| # | Severity | Finding | Root cause | Fix |
|---|----------|---------|------------|-----|
| R1 | high | Grid runs recorded decelerations of **−59,998 m/s²** | IDM braking diverges as the gap → 0. A car standing at a stop line with a blocked exit got the 1 cm gap floor. | Acceleration is capped at `−v/dt` (exactly what stops the car this step, the same motion as the ballistic v ≥ 0 rule). Added an emergency-braking counter (> 9 m/s² while moving). |
| R2 | **critical** | The collision audit only compared vehicles **on the same link**. Once extended across link boundaries, it found real overlaps in every grid run. | The audit was blind to a car whose tail still sticks back over the stop line. | The audit now checks the head of the upstream link against the tail on the next link (same physical road). |
| R3 | **critical** | Cause of R2: on red, drivers looked only at the stop line and crept into the tail of the car that had just crossed. | `_lookAcross` returned the stop line first. | The downstream tail and the stop line are both candidates (see R8). |
| R4 | low | The collision count was per *time step*, so one overlap counted ~100 times. | | Each (leader, follower) pair is counted once. |
| R5 | high | Drivers who committed to "go" on amber saw **red during all-red** and braked impossibly hard. | The commitment was tied to the amber stage serial. | The commitment persists through all-red. |
| R6 | high | The amber "can I stop?" test used kinematics (v²/2d). The IDM itself then braked at 9–13 m/s² to honour it. | The decision model and the driving model disagreed. | Decide with the driver's own IDM deceleration toward the stop line: go iff it is harsher than `b_safe`. |
| R7 | high | Only the car at the **head** of a queue made an amber decision. Followers whose leader crossed suddenly saw a red at close range. | The signal was only consulted when no leader was on the link. | Every vehicle evaluates the stop line every step. |
| R8 | **critical** | "Nearest obstacle wins" is wrong. A fast car whose tail is just past the stop line is *nearer* than the red line, but the red line is what forces braking. One trace showed a car accelerating toward a red. | `frontView` returned a single nearest gap. | Multi-obstacle IDM: evaluate the IDM against every candidate (leader, downstream tail, red line, lane end, closure) and take the **lowest acceleration**. This also fixes lane-end vs slow-leader cases. |
| R9 | medium | Cars waiting at red were jolted by tails of cars that turned in **from a different approach** and "stuck back" over this approach's stop line. | Artifact of the zero-length intersection box. | On red, such a tail counts only if it came down this same link or is fully past the line. |
| R10 | **high** | **Survivorship bias.** Mean delay over *finished* trips rewards a controller that gridlocks, because its slowest vehicles never finish. | The metric itself. | New `delayPerArrival` counts every arrival, including vehicles still in the network (time since arrival minus free-flow time for the distance covered) and vehicles still waiting to enter. The tournament ranks on it. |
| R11 | medium | Actuated control answered "calls" from cars that had just entered a 200 m link and were 15 s away, so greens were wasted while they drove up. | `hasCall` = any vehicle on the link | Calls come from vehicles within 80 m of the stop line (`callZone`). |
| R12 | medium | Injected vehicles (moving bottlenecks, initial vehicles) had free-flow time 0, so their whole trip counted as delay. | `freeTime` was only set for source vehicles. | `addVehicle` computes free-flow time from its entry position. |
| R13 | medium | JSON fixed routes were not checked for connectivity, and controller approaches were only checked by the JSON validator, not by `Simulation`. | | `Simulation` checks route connectivity (start link plus consecutive links) and that each approach ends at its node. |
| R14 | low | `new Simulation({})` crashed with a raw `TypeError`, and an invalid `routing` value was silently accepted. | | Clear errors for both. |
| R15 | low | The ASCII ring diagram was mostly blank: empty bins and the "fastest" glyph were both a space. | Glyph ramp started with `' '`. | Rows are interpolated around the ring, `.` = fast, blank = no vehicle. |
| R16 | low | `grid --rate 0` printed "mean travel time 0.0 s" with zero trips. | | Prints "—" when there are no completed trips. |
| R17 | low | `fd --dt 1` shows a "stop&go" wobble at a Wilson-stable density. | Wilson's criterion is a continuous-time result, and a coarse dt adds numerical instability. This is real behaviour, not a bug, but it went unexplained. | `fd` prints a warning when dt > 0.5. |
| R18 | low | MOBIL pass-and-return was twitchy: cars returned right 3 s after overtaking, then moved left again. | The keep-right bias dominates tiny incentives when the next truck is still 200 m away, and the 3 s cooldown allowed it. | Cooldown raised to 5 s. The underlying behaviour is the published MOBIL rule, so it is kept and documented as a limitation. |

### Found and fixed while building Phase 2 (kept here for the record)
* **Max-pressure starvation.** A waiting approach whose movements had negative pressure lost to an *empty* approach with pressure 0, so it was never served and the grid gridlocked. Empty phases are now ineligible.
* **Max-pressure switching losses.** Textbook max-pressure ignores the 5 s of amber + all-red per switch. It switched every ~11–16 s and lost a third of the cycle. It now uses a hysteresis `switchCost` (8 vehicles) and minGreen 10 s; `switchCost: 0` restores the textbook rule.
* **Entry cascade.** Sources inserted cars into any 3 m gap at crawling speed. Each later car then entered slower still, so the entry itself became the bottleneck (2,360 of 2,600 veh/h got in). Cars now enter near the leader's speed when the gap allows.

## Gate: fresh run-through
`node tests/review_gate.mjs` re-runs every scenario that exposed an issue:

* 4 controllers × 3 seeds × 2,400 s on the 3×3 grid: **0 collisions, 0 emergency brakings, worst deceleration −7.2 m/s²** (it was −59,998).
* Highway on-ramp: 0 collisions, worst −6.9 m/s².
* Two-lane ring: 0 collisions.
* Hostile CLI inputs (17 cases): every one ends in a one-line `error:` message or a sensible empty result, with no stack traces.
* Determinism: same seed → byte-identical JSON.

## Found during Phase 4 (stretch work exposed them) and fixed
| # | Severity | Finding | Fix |
|---|----------|---------|-----|
| R19 | high | **Elephant race.** A detector at 2,000 veh/h saw *zero* vehicles for 30 s. Two identical trucks drove side by side at exactly 80 km/h forever and blocked both lanes, because every driver of a type was a perfect clone. | Desired speeds of source vehicles get a ±5% spread (`speedSpread`, normal, clipped at 2σ), a standard heterogeneity assumption. The gap disappeared. |
| R20 | high | The speed spread exposed an emergency stop (−9.2 m/s²). A car crept 0.3 m past the line and stopped, its tail still blocking the approach. The follower was turning onto a *different* exit, so it never looked at that car. | Tails that stick back over the stop line now block every vehicle on that approach whatever its route, and the cross-link audit checks them the same way. |
| R21 | medium | Moving-bottleneck insertion failed silently when the exact position was occupied. | Search for the nearest gap within ±300 m that fits the vehicle; report failure only if none exists. |
| R22 | medium | The web visualizer reported a jam wave speed of −17.7 km/h, while the CLI reported −11.3 km/h for the same experiment. | Not an estimator bug. The cross-correlation estimator gives −11.2…−11.3 km/h for every lag (2–30 s) and resolution (23–92 bins), and an independent slowest-car tracker gives −11.3 km/h. The web version was measuring during jam *formation*, so it now waits until t ≥ 120 s. The tracker cross-check is now a test. |
| R23 | low | The web space-time diagram stayed blank, because drawing a canvas onto itself does not scroll it reliably. | The diagram is now an ImageData ring buffer shifted with `copyWithin`. |
| R25 | high | `examples/highway-incident.json` showed 6 emergency stops (up to −97 m/s²). A closure switched on as an instant wall 30 m in front of cars at 89 km/h. The moving-bottleneck truck was dropped into a gap that was physically large enough but unsafe for the moving follower. | Drivers who are already too close to stop comfortably when a closure appears are exempt from it, as with amber. Truck insertion now requires the MOBIL safety criterion for the follower. Result: 0 emergency stops. |
| R24 | low | Highway row labels were clipped, a grid hint promised junction labels that didn't exist, and the FD axis clipped the ring's capacity peak. | Labels moved above the rows, hint corrected, axis scaled from the analytic capacity. |

## Found while writing the Phase 5 tests and fixed
| # | Finding | Fix |
|---|---------|-----|
| R26 | The FD sweep had a collision at 125 veh/km. The 5 m "perturbation" was larger than the 3 m equilibrium gap, so the run *started* with an overlap. | `ringSpec` caps the displacement at half the gap. |
| R27 | Red-light running was not measured anywhere, so a test could only infer it, and a hook in the test saw the amber commitment *after* `_transfers` had cleared it (a false alarm of 4 violations). | The simulator audits it itself (`stats.redLightViolations`, checked before the commitment is cleared). The tests assert 0 for all four controllers. |
| R28 | The Wilson probe at 90 veh/km "decayed" over 500 s, despite a negative criterion. | Not a model error: the unstable mode grows slowly (×2.4 by 1200 s, ×22 by 2400 s) and an initial transient hid it. The probe test runs for 1500 s. |

## Known limitations (not bugs, documented)
* Split phasing (one approach at a time) is conflict-free by construction, but it has less capacity than protected-permitted phasing. Single-lane approaches suffer head-of-line blocking.
* The intersection box has zero length: there is no explicit conflict model inside it.
* With these assumptions **actuated control beats max-pressure** on every grid I tried. I report that honestly rather than tuning toward the expected answer (see README).
