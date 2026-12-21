# Signalbox — adversarial review (Phase 3)

I reviewed the Phase 2 build twice. I probed it by hand myself, and an independent
reviewer agent was told to break it without seeing my notes. Every finding below was
reproduced before it was fixed. Each one has a regression test in `tests/`
(`test_review_regressions.py`) or an assertion in `demo.sh`, so a fresh run-through
re-checks all of them.

Severity: **S** = safety logic (trains could collide or derail), **V** = verifier
soundness (the proof could be wrong), **B** = bug or crash, **U** = UX.

| # | Sev | Finding | Fix |
|---|-----|---------|-----|
| 1 | S | **Approach locking watched only the one section containing the signal.** A train 1 km back on a long approach had seen the signal clear. Cancelling the route released it at once, the train could not stop, and points moved under it (reviewer repro: `appr.sbx`). | Each route now has an **approach area**: every section in rear of the signal back to the previous signal, a boundary, or 1.5 km. Cancelling approach-locks the route if any of them is occupied (`tablegen._approach`). |
| 2 | S | **Overlap swinging could replace a cleared signal in front of a train.** An onward route request swung the facing overlap points of a route whose signal was already cleared with a train approaching. The signal dropped to red and the train ran past it (SPAD). | A swing is allowed only while no train is in the owning route's approach area after the signal has cleared (`Interlocking._swingable`). |
| 3 | S | **Trailing points in an overlap were locked "as found".** An overrunning train could trail through points set the wrong way. | The overlap now records a fixed position for trailing points (`Route.overlap_points`), locks it, and the conflict table includes it. Only facing overlap points stay "as found". |
| 4 | V | **The verifier never modelled a train overrunning its exit signal,** so overlaps were never exercised. With every overlap and flank entry deleted, both example layouts still came out "SAFE". | New environment move: a train standing in the last section of its route may **overrun** the exit signal once, into the overlap, while the overlap is held. It is then stranded until it gets a proceed aspect. Deleting overlaps now gives a counterexample. `no_point_detection`, previously *masked*, is now caught as well. |
| 5 | V | **False "UNPROTECTED MOVE" on any approach longer than one section**: plain track in rear of the first signal was flagged. | Route locking is required only once a train has passed a signal, when it passes one, or when it meets facing points (`Model._check_protected`). |
| 6 | S/V | **Fringe entry protected only the first section.** Two trains could follow each other into a multi-section unsignalled approach and collide. | Trains enter only when the whole **entry block** (boundary up to the first signal) is clear and unlocked. The sim and the verifier share `Layout.entry_block`. |
| 7 | B | **Two trains at one boundary in the same tick** both entered, and the sim reported a collision that never happened. | Occupancy is refreshed after each entry. |
| 8 | B | **Trains entered at 15 m/s regardless of what was ahead.** A short entry track with a red signal produced a SPAD on entry. | Entry speed is capped by the braking curve to the movement authority. |
| 9 | S | **A boundary on a points leg did not check the points.** The train trailed through points set against it. | Entry is held until the points are detected in the right position (sim and verifier). |
| 10 | B | **Short trains at a large `--dt` could jump a whole section in one step.** The interlocking never saw it occupied, so the route never released (stuck locks). | Train movement is sub-stepped so no train moves more than half the shortest section between occupancy updates. |
| 11 | S | **Flank protection was held until the whole route released,** blocking other routes long after the protected points were clear. | Flank locks release with the section of the points they protect (`Route.flank_for`). |
| 12 | V | **Terminating trains could not reverse.** Routes out of a bay platform were never exercised, and the audit could not prove a missing bay conflict. Routes into a buffer stop also never released. | Trains may reverse at a buffer stop (verifier move, sim `reverse` command, panel button). Buffer routes release on a **berth timer** once the train is at a stand. The audit now proves the Kelby bay conflict with a 17-step collision trace. |
| 13 | B | **Parsers stripped `#` before tokenising**, so `layout "Line #1"` was rejected. A scenario line with an unbalanced quote crashed with a traceback. | Both parsers use `shlex.split(..., comments=True)` and report positioned errors. |
| 14 | B | **`--seconds`** accepted `-5` (silently ran 300 s), `nan` (ran 0 s and printed "no accidents") and `inf` (never terminated). | Validated to (0, 86400]. |
| 15 | U | **Verify results could be vacuous with no warning**, e.g. a layout with no entry boundaries explores 2 states and says SAFE. | The summary reports route and signal coverage and warns when trains can never enter. |
| 16 | U | **SPADs were counted as accidents**, so the approach-locking demo "failed" even though approach locking prevented the accident. | Violations now have a severity: SPAD is an *incident*; collisions, derailments and points moved under a train are *accidents*. Only accidents give a non-zero exit code. |
| 17 | U | **ARS reported false deadlocks.** Any momentary circular wait counted, even ones that resolve when an overlap timer expires. | A deadlock is a strongly connected set (Tarjan) of waiting trains that have all stood still for 120 s. A deadlock that grows replaces the smaller report. |
| 18 | U | **ARS planned one signal at a time,** so trains stopped at every intermediate signal. | ARS now looks two signals ahead. On the Ashby four-train timetable, per-train ARS wait time is zero. |
| 19 | U | **Panel**: trains were drawn broken at every insulated joint, train labels clashed with points labels, and the board card had a large blank area. | The train is one polyline with a head marker. Labels are offset and train names are headcodes (`1A01`). The grid rows size to content. |

## Known limitations (documented, not bugs)
* Flank protection is derived and locked, but the verifier's overrun model is one section
  long, so it cannot show a flank-protection failure. Overlaps it does exercise.
* The verifier uses abstract one-section trains. The continuous simulator covers
  lengths, speeds and braking, and both drive the same `Interlocking` class.
* No required feature was replaced or dropped.
