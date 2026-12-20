# Perigee — plan

## Concept

Perigee is a satellite tracking toolkit and mission-control web app, written
from scratch in pure Python (standard library only) with a vanilla-JS canvas
front end. Give it a TLE (two-line element set, the format NORAD/Space-Force
publishes for every tracked object in orbit) and it tells you:

- where the object is now, or at any instant (position and velocity in TEME,
  Earth-fixed coordinates, latitude/longitude/altitude),
- where it is in *your* sky (azimuth, elevation, range, range rate),
- when it will next rise and set over you, how high it gets, and whether you
  will actually be able to *see* it (sunlit satellite against a dark sky),
- what Doppler shift a radio downlink will have during a pass,
- which other objects it will pass close to (conjunction screening).

The engine is **SGP4/SDP4**, the analytical orbit propagator that the
two-line elements are defined against. TLEs are not osculating Keplerian
elements; they are mean elements fitted for SGP4 specifically, so using any
other propagator gives wrong answers. That makes SGP4 the one non-negotiable
piece of every satellite tracker on earth.

## Why it is interesting

- It is the first orbital-mechanics-on-real-data build in this repo. Kepler
  (N-body) integrates idealised gravity; Perigee implements the operational
  model that real trackers, hams and satellite operators use every day.
- There is a hard, external ground truth: the official Vallado et al. (2006)
  "Revisiting Spacetrack Report #3" verification set (`SGP4-VER.TLE` and
  `tcppver.out`). Our numbers either match the reference to millimetres or
  they don't.
- It ties together several separate pieces of physics and astronomy:
  perturbation theory (J2–J4 zonals, atmospheric drag, lunar–solar
  perturbations and 12h/24h resonances for deep-space orbits), sidereal time
  and reference frames, the geodetic ellipsoid, a solar ephemeris, Earth's
  shadow geometry, and root finding for rise/set events.

## Architecture

```
perigee/
  tle.py         TLE / 3LE parsing, checksums, implied-exponent fields,
                 Alpha-5 catalog numbers, epoch -> Julian date, rich errors
  timeutil.py    Julian dates, datetime <-> JD, GMST (IAU-82)
  sgp4.py        SGP4 near-earth + SDP4 deep-space propagator (WGS-72),
                 error codes for decayed / invalid states
  frames.py      TEME -> ECEF (GMST rotation), ECEF <-> geodetic (WGS-84),
                 topocentric SEZ: az / el / range / range-rate, footprint
  sun.py         solar position (Astronomical Almanac low-precision series),
                 conical Earth-shadow test (umbra / penumbra / sunlit)
  passes.py      pass finder: adaptive coarse scan + bisection for AOS/LOS,
                 golden-section for culmination, visibility classification,
                 Doppler
  conjunction.py pairwise close-approach screening (apsis filter + range
                 minimisation)
  catalog.py     load/merge TLE files, lookup by name / catalog number
  server.py      http.server JSON API + static UI
  cli.py         `perigee` command line
web/             index.html, app.js, style.css (canvas map, sky plot)
data/            Natural Earth 110m land + cities (public domain),
                 sample catalog of real TLEs
tests/           unittest suite incl. full Vallado verification
tools/           one-off converters (shapefile -> compact JSON)
```

Flow: TLE text → `Satrec` (initialised SGP4 state) → `propagate(minutes)` →
TEME r, v → rotate by GMST to ECEF → geodetic subpoint / observer look
angles → pass events → JSON → UI.

## Features

### Required

1. **TLE ingest and validation**: 2-line and 3-line (named) formats, mod-10
   checksum verification, implied-decimal/exponent fields (`-11606-4`),
   Alpha-5 catalog numbers, epoch decoding (two-digit year pivot at 57),
   catalog files with mixed formats, and precise errors (line, column, field)
   for malformed input.
2. **SGP4 near-earth propagator**: full Vallado-2006 SGP4 with WGS-72
   constants, secular gravity and drag, long and short period periodics, the
   simplified drag model for perigee < 220 km, and error codes (eccentricity
   out of range, decay, negative semi-latus rectum). Verified against every
   near-earth case in the official verification set.
3. **Observer geometry and pass prediction**: GMST and TEME→ECEF, geodetic
   latitude/longitude/altitude, topocentric azimuth/elevation/range/range rate,
   ground tracks and visibility footprints; rise/culminate/set (AOS/TCA/LOS)
   search with an elevation mask; solar position and Earth-shadow test so
   each pass is classified *visible* (satellite sunlit, observer in darkness),
   *daylight* or *eclipsed*.
4. **Mission-control web UI**: live world map (Natural Earth land, day/night
   terminator from the real solar position), satellites with ground tracks and
   footprints, observer marker set by clicking the map or picking a city, a
   pass table, a polar sky plot of the chosen pass, a simulation clock with
   play/speed/scrub controls, and TLE import by pasting text.

### Stretch

5. **SDP4 deep-space propagation** (period ≥ 225 min): lunar–solar
   perturbations, 12-hour (Molniya/GPS) and 24-hour (geosynchronous)
   resonance integrator, Lyddane modification. Verified against the
   deep-space cases in the verification set.
6. **Conjunction screening**: given a primary and a catalog, an apogee/perigee
   pre-filter, then a coarse scan with local minimisation finding the time and
   distance of closest approach for every pair under a threshold.
7. **Radio Doppler planner**: per-pass Doppler curve for a given downlink
   frequency (from range rate), included in the CLI and the sky-plot panel.
8. **Ephemeris export**: CSV/JSON ephemerides (TEME, ECEF, geodetic, look
   angles) from the CLI for use in other tools.

## Gates

- Phase 2: required 1–4 work end to end (tests + CLI + UI in a headless browser).
- Phase 5: the full verification set passes to within 1 mm position error
  on every vector, including the deep-space and error-code cases.
