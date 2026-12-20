# Perigee — adversarial review (Phase 3)

Two passes went into this review:

1. **My own attack**: probe scripts against every module, a differential check of rise/set times and look angles against skyfield 1.55 (an independent implementation, used only as a dev-time oracle), a dense brute-force scan as a second oracle, CLI abuse, and headless-Chromium runs of the UI at desktop and phone sizes.
2. **An independent reviewer agent**: given the code and nothing else (not my conclusions), told to find real defects and reproduce each one.

Every finding below was reproduced, then fixed. A regression test now covers each fix where one is possible (see `tests/`). The full re-run is at the bottom.

## Findings: correctness

| # | Severity | Finding | Reproduction | Fix |
|---|---|---|---|---|
| C1 | high | **Decayed satellites came back as absurd orbits.** After SGP4's drag polynomial `tempa` passes through zero, `am = a0*tempa^2` starts *growing* again. SL-14 DEB, which decays 430 min after epoch, was reported at 7 days out at a 22-billion-km range with no error. The reference C++ code has the same behaviour. | `perigee look --time 2006-06-26T00:00Z --lat 40.7 --lon -74`: SL-14 at range 22678144307 km | `tempa <= 0` now raises error 6 ("drag model: semi-major axis collapsed"). The verification set still passes bit-for-bit (no reference case reaches that regime). Test: `test_decay_beyond_drag_polynomial_is_an_error`. |
| C2 | medium | **Decay during a pass search was silent.** `PassFinder` just stopped scanning, so the user saw "no more passes" with no reason. | `perigee passes --sat SL-14 --lat 51 --lon 0 --days 2` | The finder now records `stopped` (decay time bisected to ~1 s plus the reason). The CLI prints it, and the API returns it as `note`, which the UI shows. Test: `test_decay_mid_window_is_reported`. |
| C3 | medium | **Altitude lost precision near the poles.** `h = p/cos(lat) - N` is ill-conditioned as lat → 90°: 0.9 mm error at 89.999°, worse closer in. | `ecef_to_geodetic(geodetic_to_ecef(89.999, 45, 3))` gives h = 3.0000009 | Switched to `h = p cos φ + z sin φ − N(1 − e² sin² φ)`, which is well-conditioned everywhere. Test: `test_geodetic_roundtrip`. |
| C4 | low (theoretical) | **Deep-space integrator state was updated as three separate attributes** (`atime`, `xli`, `xni`). Under the threaded server, two requests for the same object could read a torn checkpoint. I could not trigger it even with `sys.setswitchinterval(1e-6)` and 8 threads, but nothing in the code ruled it out. | stress script with 8 threads and a 1 µs switch interval: 0 mismatches before and after | The checkpoint is now one tuple, read and written atomically. Results are history-independent (the integrator always steps in exact 720-min increments from epoch). Tests: `test_thread_safe_deep_space`, `test_backward_equals_forward_restart`. |
| C5 | info | **skyfield disagrees on Molniya and GTO passes.** On checking, skyfield is the one that's wrong here: its `find_events` misses rises and sets for highly eccentric orbits (e.g. Molniya 1-36 is at +8.5° at 15:00 on 2006-06-26 by skyfield's *own* `altaz()`, yet it reports no rise). | `sky3.py`/`sky4.py` dev scripts | No change needed. HEO/GTO pass tests use a dense brute-force elevation scan as the oracle instead (`test_molniya_long_passes`, `test_gto`). For LEO, MEO, polar and antimeridian observers we agree with skyfield to within 0.4 s. |

## Findings: CLI / output

| # | Finding | Fix |
|---|---|---|
| O1 | Multi-day passes (GEO, Molniya) showed set times without a date ("00:00:00"), so a 3-day pass looked like zero length. | Culminate/set columns gain `MM-DD` whenever the date changes. |
| O2 | CSV printed float noise in the `unix` column (`1151347924.079999924`) and 9 decimals on every angle. | Per-column formatting: unix at ms, angles at 1e-6°, km values with trailing zeros stripped. |
| O3 | Verification summary labelled the velocity error in mm/s; the value is µm/s. | Label fixed and tolerance made explicit (1 mm, 1 mm/s). |

## Findings: UI

| # | Finding | Fix |
|---|---|---|
| U1 | Pass table squashed to about 3 rows: flex children of the scrolling tab were allowed to shrink. | `.tab > * { flex-shrink: 0 }`, so the tab scrolls instead. |
| U2 | Sky-plot caption "rise 4° → max 41.5° at 295°" mixed azimuths and elevations with no labels. | Now reads "rises at az 4° → peaks at el 41.5° (az 295°) → sets at az 226°". |
| U3 | Doppler chart caption clipped at the bottom edge. | Moved into the chart's top-right corner, with the frequency. |
| U4 | The `datetime-local` clock input renders in the browser's locale (e.g. "06/25/2006, 11:12 AM") although the whole app is UTC. | Replaced with an explicit UTC text field (`YYYY-MM-DD HH:MM:SS`). It validates on Enter (rejects 2006-02-30, marks the field red), Esc cancels, and it ticks with the clock. |
| U5 | Map labels overlapped (ISS over ARIANE 44L+, SL-12 over DELTA 1). | Greedy label placement: try right, left, above, below; skip if everything collides. The selected satellite's label reserves its box first. |
| U6 | After jumping the clock (e.g. typing a date), the highlighted pass stayed on a pass from the old time. | A clock jump re-selects the current or next pass. |
| U7 | **On phones the page scrolled itself on load:** `scrollIntoView` on the selected list row scrolled the whole window and hid the map. | Scroll only the list's own box, and only if it actually scrolls. |
| U8 | The sticky header took about 40% of a phone screen. | On ≤600 px the header is not sticky, the subtitle is hidden, and the theme button sits in the header corner. |
| U9 | The theme toggle glyph (◐) didn't say what it does. | Shows ☀ / ☾ for the theme you'd switch to. |

## Independent reviewer findings

The reviewer agent reported 12 defects, each with a reproduction. I re-ran every repro (its own Playwright scripts for the UI ones), confirmed the defect, fixed it, and re-ran it. Regression tests are in `tests/test_review_regressions.py` (R-numbers below).

| # | Severity | Finding | Fix |
|---|---|---|---|
| R1 | high | **A `nan` mean motion passed validation** (`n <= 0` and `n > 17.5` are both false for NaN). It was accepted with a valid checksum, gave NaN periods (sent as `null`), `el = 90°` from `asin(nan)`, a fake 90° pass covering the whole window, and a 500 on `/api/track`. In the UI, `null.toFixed` threw, and on reload `init()` died before the clock started. | Every float TLE field must be finite (`TLEError: expected a finite number`). The server also turns any non-finite state into a per-satellite error. In the UI all readouts go through a null-safe `fx()` formatter, and `init()` wraps each stage so the clock and map always start. |
| R2 | high | **Unbounded `t` parameter**: `/api/positions?t=1e15` pinned a CPU core indefinitely (the deep-space resonance integrator steps from epoch, so cost grows with \|t\|), and `t=1e14` on `/api/passes` gave a 500 from `timedelta` overflow. | API times must fall in 1957-10-04 .. 2056-12-31 (the TLE era); anything else is a 400. `parse_time` enforces the same range for the CLI, and `Satrec.propagate` refuses \|t\| > 1e8 min for library callers. |
| R3 | medium | Importing a newer element set for the selected satellite left the old passes and track on screen: the cache key had no epoch. | The epoch is now part of the pass and track cache keys, and a successful import forces a recompute. |
| R4 | medium | Switching satellites, then having a pass request fail, left the previous satellite's passes clickable. | `select()` clears passes and the selected pass, and so does the error path. |
| R5 | medium | "Replace catalog" removing the selected satellite left its pass status and sky plot drawn. | `loadCatalog` clears all per-selection state when the selection disappears. |
| R6 | medium | A failing `/api/track` was retried on every animation frame (about 60 requests per second). | Failures set the cache key and a 5 s back-off, matching the positions loop. |
| R7 | medium | GEO (never-setting) passes merged separate night-time visibility windows into one span (06-26 01:36 → 06-28 08:48), coloured daytime as visible, and drew "rise"/"set" labels on top of each other. | `visible_windows` gives one interval per contiguous visible run, and each track sample carries its own `visible` flag for colouring. The UI says "already up at window start / still up at window end", prints dates on multi-day passes, and skips rise/set markers for truncated or >6 h passes. Double-click on an in-progress pass jumps to its peak, not a fictitious rise. |
| R8 | low | `Content-Length: abc` closed the connection with no response; `Content-Length: -1` hung a worker thread in `read(-1)`. | Both return 400 JSON. |
| R9 | low | For a satellite that decayed *before* the search window, the decay note gave the window start as the decay time. | Bisects from the epoch (where propagation still works) and reports "already before the search window, at 2006-06-19 13:28:18 UTC". |
| R10 | low | A standard GTO (Ariane 44L+ R/B, 350 × 35974 km, 7°) was labelled HEO by a bare period cut-off. | HEO means high-inclination (≥ 50°) 12 h+ orbits or periods ≥ 1000 min; other e > 0.5 orbits are GTO. |
| R11 | low | `"replace": "false"` (a string) was truthy and wiped the catalog. | Strict boolean parsing; anything else is a 400. |
| R12 | low | Lookup fell back to substring matching for numbers (`sat=0` matched "COSMOS 1024"), and Alpha-5 designators only resolved through default names. | A digit string is only ever a catalog number; `A0001`-style designators resolve directly. |

The reviewer also reported what came out clean: LEO pass finding against a 2-second brute-force scan (6 LEO satellites × 3 observers × 3 masks), path traversal, bad JSON bodies, polar and antimeridian observers, the empty catalog, and concurrent reads during `replace`.

## Gate: fresh run-through

After all fixes:

- `python3 -m unittest discover -s tests`: **62 tests, all pass**, including one regression test per fixable finding.
- `python3 -m perigee verify`: 666/666 vectors, worst error 0.115 mm, error codes `[1, 1, 6, 6, 4, 3, 6]`, **PASS**.
- Every reproduction above re-run by hand: the NaN TLE is rejected with a located error; `t=1e15` returns 400 instantly; bad `Content-Length` values return 400; the SL-14 decay note gives the right date; Ariane 44L+ shows GTO; `replace: "maybe"` returns 400; `sat=0` returns "no satellite with catalog number 0".
- The reviewer's own UI scripts re-run: after a newer import the table shows the new passes (19:27 / 21:01 / 22:36, matching the server); after a replace the status and sky plot are cleared; with the server down, the new satellite's table is empty rather than showing the old satellite's passes; a mocked failing `/api/track` produced 0 retries in 3 s instead of about 180.
- GEO check in the browser: XM-3 from 35°N 85°W lists three separate night windows, with no overlapping labels and no JS errors.
- The skyfield differential for LEO, MEO, polar and antimeridian observers still agrees to within 0.4 s.

None of the issues listed above reproduces.
