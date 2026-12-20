# Perigee

A satellite tracker written from scratch in pure Python (standard library only): a TLE parser, an SGP4/SDP4 orbit propagator, observer geometry and pass prediction, and a mission-control web UI.

**Status:** Phase 5 (verification) done: 75 unit/integration tests, `demo.sh` with 25 end-to-end checks (including a 26-check headless-Chromium UI walkthrough), all green. Phase 4 (stretch + polish) is also done. Stretch features shipped: SDP4 deep-space propagation, conjunction screening (CLI, API and UI tab), a radio Doppler planner, and CSV/JSON ephemeris export. Phase 3 (adversarial review) is also done: 9 own findings plus 12 from an independent reviewer, all fixed with regression tests ([REVIEW.md](REVIEW.md)). See [PLAN.md](PLAN.md) for the design.

## What works so far

- **TLE ingest** (`perigee/tle.py`): 2- and 3-line formats, checksums, assumed-decimal fields, Alpha-5 catalog numbers, and errors that give the exact line/column/field.
- **SGP4 + SDP4** (`perigee/sgp4.py`): matches the official Vallado verification set (666 state vectors from 33 element sets) to a worst case of 0.115 mm, and hits the same error codes at the same times (`python3 -m perigee verify`).
- **Observer geometry and passes** (`frames.py`, `sun.py`, `passes.py`): TEME → ECEF → WGS-84, look angles, footprints, and rise/culminate/set search. Each pass is classified as visible, daylight or eclipsed using a solar ephemeris and a conical Earth-shadow model. Rise/set times agree with skyfield to within 0.16 s.
- **Conjunction screening** (`conjunction.py`, `perigee conj`, the Screening tab): an apogee/perigee filter, then range-rate root finding, giving the time of closest approach, the miss distance and the radial/in-track/cross-track breakdown. Secondaries whose TLE is stale for the window are skipped.
- **Mission-control UI** (`python3 -m perigee serve`, then open http://127.0.0.1:8642): map with day/night shading, ground tracks, footprints, a pass table, a sky plot, Doppler, and TLE import.

## Quick start

```bash
python3 -m perigee verify
python3 -m perigee info
python3 -m perigee passes --tle data/iss-2008.tle --sat ISS --lat 51.5074 --lon -0.1278 --days 1
python3 -m perigee serve
```
