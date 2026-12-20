"""The official SGP4 verification set (Vallado et al. 2006).

`data/verification/SGP4-VER.TLE` holds 33 element sets chosen to exercise every
branch of SGP4/SDP4 (drag regimes, low-perigee s4 modifications, 12 h and 24 h
resonances, Lyddane choices, near-parabolic orbits, decay and error codes), each
with a time span. `tcppver.out` is the reference C++ output over those spans.
"""

from __future__ import annotations

import os

from .sgp4 import Satrec, SGP4Error
from .tle import parse_tle

DATA = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "verification")
# Error codes the reference run hits, in file order (see python-sgp4 / Vallado test notes)
EXPECTED_ERRORS = [1, 1, 6, 6, 4, 3, 6]


def load_cases():
    """[(line1, line2, (start, stop, step), satnum, [(t, r, v), ...])] in file order."""
    with open(os.path.join(DATA, "SGP4-VER.TLE")) as f:
        tle_lines = f.read().splitlines()
    with open(os.path.join(DATA, "tcppver.out")) as f:
        out = f.read().replace("\r", "").splitlines()
    blocks, cur = [], None
    for ln in out:
        if ln.strip().endswith("xx"):
            cur = (int(ln.split()[0]), [])
            blocks.append(cur)
            continue
        f = ln.split()
        cur[1].append((float(f[0]), tuple(map(float, f[1:4])), tuple(map(float, f[4:7]))))
    pairs = []
    it = iter(tle_lines)
    for l1 in it:
        if l1.startswith("1 "):
            pairs.append((l1, next(it)))
    if len(pairs) != len(blocks):
        raise RuntimeError("verification files are inconsistent")
    cases = []
    for (l1, l2), (satnum, rows) in zip(pairs, blocks):
        start, stop, step = (float(x) for x in l2[69:].split())
        cases.append((l1, l2, (start, stop, step), satnum, rows))
    return cases


def schedule(start, stop, step):
    """The times the reference driver evaluates: 0, then start..stop by step, plus stop."""
    times = [0.0]
    t = start
    while t <= stop:
        if not (t == start == 0.0):
            times.append(t)
        t += step
    if t - stop < step - 1e-6:
        times.append(stop)
    return times


def run_verification(verbose=False, tol_km=1e-6, tol_kms=1e-6):
    """Compare every vector; returns True when all match and the error codes agree."""
    worst_r = worst_v = 0.0
    errors = []
    failures = []
    nvec = 0
    for l1, l2, (a, b, c), satnum, rows in load_cases():
        sat = Satrec(parse_tle(l1, l2, verify_checksum=False, allow_trailing=True))
        produced = 0
        case_r = 0.0
        for t in schedule(a, b, c):
            try:
                r, v = sat.propagate(t)
            except SGP4Error as e:
                errors.append(e.code)
                break
            if produced >= len(rows):
                failures.append(f"{satnum}: propagated past the reference's last vector at t={t}")
                break
            et, er, ev = rows[produced]
            if abs(et - t) > 1e-6:
                failures.append(f"{satnum}: time mismatch {t} vs {et}")
                break
            dr = max(abs(x - y) for x, y in zip(r, er))
            dv = max(abs(x - y) for x, y in zip(v, ev))
            case_r = max(case_r, dr)
            worst_r, worst_v = max(worst_r, dr), max(worst_v, dv)
            if dr > tol_km or dv > tol_kms:
                failures.append(f"{satnum} t={t}: |dr|={dr:.3e} km |dv|={dv:.3e} km/s")
            produced += 1
            nvec += 1
        # a case that errors at t=0 has one placeholder row in the reference file
        expected_rows = len(rows) if not (produced == 0 and len(rows) == 1) else 0
        if produced != expected_rows:
            failures.append(f"{satnum}: produced {produced} vectors, reference has {len(rows)}")
        if verbose:
            print(f"  {satnum:6d}  {sat.method.upper()}  {produced:3d} vectors  max |dr| = {case_r * 1e6:9.3f} mm"
                  + (f"   (stops with error {errors[-1]})" if produced < len(schedule(a, b, c)) else ""))
    if errors != EXPECTED_ERRORS:
        failures.append(f"error codes {errors} != expected {EXPECTED_ERRORS}")
    ok = not failures
    print(f"SGP4 verification: {nvec} state vectors, 33 element sets; worst position error "
          f"{worst_r * 1e6:.3f} mm, worst velocity error {worst_v * 1e9:.3f} µm/s; "
          f"error codes {errors} -> {'PASS' if ok else 'FAIL'}")
    for f in failures[:20]:
        print("  FAIL", f)
    return ok
