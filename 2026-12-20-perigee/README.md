# Perigee

**A from-scratch satellite tracker: an SGP4/SDP4 orbit propagator that matches the official verification set to a tenth of a millimetre, plus pass prediction, conjunction screening and a mission-control web UI.** Pure Python standard library on the back end, vanilla JS + canvas on the front end, no dependencies.

![Perigee mission control](docs/screenshot.png)

Give Perigee a TLE (the two-line element sets NORAD publishes for every tracked object in orbit) and it tells you:

- where the object is at any instant;
- where it sits in *your* sky;
- when it next rises and sets over you, and whether you'll be able to see it with the naked eye;
- what Doppler shift its radio downlink will have;
- which other objects it will pass close to.

## Run it

Requires Python 3.10+. Nothing to install.

```bash
cd 2026-12-20-perigee
python3 -m perigee serve                 # mission control at http://127.0.0.1:8642
python3 -m perigee verify                # official Vallado SGP4 verification set
python3 -m perigee info                  # catalog summary
python3 -m perigee passes --tle data/iss-2008.tle --sat ISS --lat 51.5074 --lon -0.1278 --days 2 --freq 145.8
python3 -m perigee look --time 2006-06-26T00:00Z --lat 40.7 --lon -74 --above
python3 -m perigee propagate --sat CBERS --minutes 90 --step 60 --format csv --lat 51.5 --lon 0
python3 -m perigee conj --sat CBERS --days 3 --threshold 500
python3 -m perigee validate my-tles.txt
./demo.sh                                # runs everything below and checks it (25 checks)
python3 -m unittest discover -s tests    # 75 tests
```

**About the bundled data.** This sandbox has no access to CelesTrak, so the bundled catalog uses real but historical element sets:

- 17 objects with epochs around **2006-06-25**, from the public verification set: LEO debris, CBERS 2, GPS, three Molniyas, GTO rocket bodies, and three GEO satellites;
- the widely published **2008** ISS TLE.

The UI notices that the catalog is old and starts the clock at its epoch. To track live, paste current TLEs (e.g. CelesTrak's `stations` or `visual` groups) into the **Import** tab and press **Now**, or pass `--tle yourfile.txt` to any command.

## Features

### Required

1. **TLE ingest and validation** (`perigee/tle.py`)
   - 2-line and 3-line formats (including Space-Track `0 NAME` lines), CRLF input and catalog files.
   - Mod-10 checksums, assumed-decimal exponent fields (`-11606-4`), Alpha-5 catalog numbers (`A0001`), and the 57/2056 epoch-year pivot.
   - Range checks, and NaN/inf are rejected.
   - Every error gives the exact line, columns and field, e.g. `line 1 column 69 (checksum): checksum mismatch: line says 8, computed 7`.
   - A bad entry in a catalog is reported and skipped; the rest still load.
2. **SGP4 near-earth propagator** (`perigee/sgp4.py`)
   - The full Vallado et al. (2006) formulation: WGS-72; secular J2/J3/J4 and drag; the simplified drag model below 220 km perigee; the s4 low-perigee modification; long and short-period periodics; error codes 1/2/3/4/6.
   - One guard beyond the reference code: once the drag polynomial collapses, the reference returns ever-growing fake orbits; Perigee reports the satellite as decayed instead.
3. **Observer geometry and pass prediction** (`frames.py`, `sun.py`, `passes.py`)
   - Geometry: GMST (IAU-82), TEME → Earth-fixed, WGS-84 geodetic (well-conditioned at the poles), and topocentric azimuth/elevation/range/range rate.
   - Map overlays: footprints and ground tracks.
   - Pass search: an adaptive scan, bisection to 0.05 s for rise and set, golden-section search for the peak, and a check for multi-peaked elevation curves. Grazing passes shorter than one scan step are still caught.
   - Visibility: a solar ephemeris and a conical umbra/penumbra model classify each pass as **visible** (satellite sunlit against a dark sky), **daylight** or **eclipsed**, with one visibility window per night for never-setting satellites.
   - Decay inside (or before) the window is detected and dated to about 1 s.
4. **Mission-control web UI** (`perigee serve`)
   - **Map:** a canvas world map built from Natural Earth data, a live day/night terminator with twilight bands, satellites coloured by orbit class, collision-free labels, the selected satellite's past and future ground track, and its footprint.
   - **Readout:** live state cards for the selected satellite.
   - **Passes:** a pass table with a polar sky plot (colour-coded visible/daylight/eclipsed path, live position marker) and a Doppler curve.
   - **Clock:** play at 1–1800×, step, Now, jump to epoch, and typed UTC entry.
   - **Observer:** city picker (243 cities), manual coordinates, or click the map.
   - **Import:** paste TLEs, with per-entry error reporting.
   - **Layout:** light and dark themes; works on phones (no horizontal scroll, no auto-scroll).

### Stretch (all four shipped)

5. **SDP4 deep-space propagation**: lunar-solar perturbations (`dscom`/`dpper`/`dsinit`), the 12-hour Molniya/GPS and 24-hour geosynchronous resonance integrator (`dspace`), and the Lyddane modification at low inclination. The integrator checkpoint is atomic, so the threaded server can't read a torn state.
6. **Conjunction screening** (`conjunction.py`, `perigee conj`, the **Screening** tab)
   - Method: an apogee/perigee shell filter, a range-rate sign-change scan with cheap rejection, then bisection to 1 ms.
   - Output: time of closest approach, miss distance, relative speed, and the miss vector in the primary's radial/in-track/cross-track frame.
   - Secondaries whose element sets are more than 30 days from the window are skipped as stale rather than given meaningless numbers.
   - In the UI, clicking an approach jumps the clock to it and draws the pair on the map.
7. **Radio Doppler planner**: a per-pass Doppler curve for any downlink frequency, in the CLI, the API, the sky-plot panel and the live readout.
8. **Ephemeris export**: table, CSV or JSON with TEME, ECEF, geodetic and (optionally) look-angle columns.

## How it was verified

- **Official SGP4 verification set** (`data/verification/`):
  - 666 state vectors over 33 element sets, chosen to exercise every branch: drag regimes, both resonances, Lyddane choices, near-parabolic WIND, sub-orbital decay, and error cases.
  - Worst position error is **0.115 mm**, and most vectors match to the 5 µm print precision of the reference file.
  - The error codes and the times they occur match the reference exactly: `[1, 1, 6, 6, 4, 3, 6]`.
- **Independent geometry oracle.** During development, rise/culminate/set times and look angles were compared against skyfield 1.55:
  - LEO, MEO, polar and antimeridian observers agree to **within 0.4 s** and 0.014°. The ISS-over-London events are checked into the tests as golden values.
  - For Molniya and GTO orbits the two disagreed. Checking showed skyfield's `find_events` misses rises and sets there (its own `altaz()` contradicts it), so those cases are tested against a dense brute-force scan instead.
- **Adversarial review** ([REVIEW.md](REVIEW.md)): 21 findings were fixed with regression tests. Nine came from my own attack and 12 from an independent reviewer agent, including a NaN mean motion that crashed the UI and an unbounded time parameter that pinned a CPU core.
- **Tests and demo:**
  - 75 unit and integration tests: TLE, propagator, frames, sun, passes, conjunctions, HTTP server, CLI, and the review regressions.
  - `demo.sh` (25 checks) drives the real CLI, the HTTP API and a 26-check headless-Chromium walkthrough of the UI at desktop and phone sizes.

## Architecture

```
perigee/tle.py          parsing + validation          perigee/passes.py       state, ground tracks, PassFinder
perigee/timeutil.py     JD pairs, GMST, time parsing  perigee/conjunction.py  close-approach screening
perigee/sgp4.py         SGP4 + SDP4                   perigee/catalog.py      merge/lookup, orbit classes
perigee/frames.py       TEME/ECEF/WGS-84/topocentric  perigee/server.py       JSON API + static UI
perigee/sun.py          solar ephemeris, shadow       perigee/cli.py          `python3 -m perigee ...`
perigee/verify.py       Vallado verification runner   web/                    index.html, app.js, style.css
```

Julian dates travel as (whole, fraction) pairs, which keeps sub-microsecond time resolution (a single float JD only resolves about 20 µs, roughly 15 cm of LEO motion). All orbital mechanics run in Python; the browser only draws.

## Why I chose this today

The repo already has an N-body integrator, path tracers, a Kalman radar tracker and a dozen compilers and solvers. Nothing yet worked on **real operational orbital data**. SGP4 is a good target:

- Every satellite tracker on earth depends on it, because TLEs are mean elements fitted *to SGP4 specifically*. Feed them to any other propagator and you get wrong answers.
- It has an unusually hard, public ground truth (the Vallado verification vectors), so "it works" can be proven to a fraction of a millimetre instead of eyeballed.
- Everything built on top of it is satisfying physics and geometry: sidereal time, the ellipsoid, Earth's shadow cone, root-finding for rise and set, and relative motion for conjunctions.

## Where a human could take this next

- **Live data:** a `perigee fetch` command for CelesTrak/Space-Track GP data (OMM JSON/XML as well as TLE), with automatic refresh and epoch-age warnings in the UI.
- **Visual magnitude:** predict how bright a pass will be, using the phase angle and a per-object standard magnitude, for real "spot the station" alerts.
- **Higher-fidelity frames:** IAU-2006 precession/nutation, polar motion and UT1-UTC from IERS bulletins, to get look angles from about 0.01° down to arcseconds (useful for optical tracking and telescope pointing).
- **Conjunction risk:** add covariance and probability of collision (Foster/Alfano), and screen the whole catalog against itself with a spatial index instead of a single primary.
- **Hardware:** drive an antenna rotator (Hamlib `rotctld`) and a radio's Doppler correction live from the pass predictor.
- **Notifications:** schedule alerts ("ISS visible in 10 minutes, rising in the WSW") over email or push.

## Data and credits

- SGP4 formulation: Vallado, Crawford, Hujsak & Kelso, *Revisiting Spacetrack Report #3* (AIAA 2006-6753). The verification files are the public test set distributed with that work.
- Coastlines and cities: Natural Earth (public domain), converted by `tools/shp2json.py`, which reads the shapefile/dBase binaries directly.
