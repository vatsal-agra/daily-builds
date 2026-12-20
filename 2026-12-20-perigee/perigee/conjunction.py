"""Conjunction (close-approach) screening.

Given a primary object and a catalog, find every time within a window when
another object passes within a distance threshold of the primary.

1. Apogee/perigee filter: two orbits whose radial shells [perigee, apogee]
   are separated by more than the threshold (plus a margin for periodic
   terms and drag) can never come close, so the pair is skipped.
2. Range-rate scan: sample the relative state on a grid; a close approach is
   a sign change of d|r|/dt from negative to positive, i.e. of dot(dr, dv).
   A sample whose distance minus (relative speed * step) already exceeds the
   threshold cannot hide an approach and is skipped cheaply.
3. Refinement: bisection on dot(dr, dv) to ~1 ms gives the time of closest
   approach (TCA); the miss vector is reported in the primary's
   radial / in-track / cross-track (RIC) frame.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .sgp4 import Satrec, SGP4Error, RADIUS_EARTH_KM
from .timeutil import normalize_jd, format_jd, jd_to_unix

SEC_PER_DAY = 86400.0
SHELL_MARGIN_KM = 30.0


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _norm(a):
    return math.sqrt(_dot(a, a))


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _unit(a):
    n = _norm(a)
    return (a[0] / n, a[1] / n, a[2] / n)


@dataclass
class Conjunction:
    primary: str
    secondary: str
    secondary_satnum: int
    jd: float
    fr: float
    miss_km: float
    rel_speed_km_s: float
    radial_km: float
    in_track_km: float
    cross_track_km: float
    primary_alt_km: float

    def to_dict(self):
        return {"primary": self.primary, "secondary": self.secondary, "secondary_satnum": self.secondary_satnum,
                "tca_unix": jd_to_unix(self.jd, self.fr), "tca_utc": format_jd(self.jd, self.fr),
                "miss_km": round(self.miss_km, 4), "rel_speed_km_s": round(self.rel_speed_km_s, 4),
                "radial_km": round(self.radial_km, 4), "in_track_km": round(self.in_track_km, 4),
                "cross_track_km": round(self.cross_track_km, 4), "primary_alt_km": round(self.primary_alt_km, 1)}


def shells_overlap(a: Satrec, b: Satrec, threshold_km: float) -> bool:
    lo = max(a.perigee_km, b.perigee_km)
    hi = min(a.apogee_km, b.apogee_km)
    return lo - hi <= threshold_km + SHELL_MARGIN_KM


def screen(primary: Satrec, others, jd: float, fr: float, days: float = 3.0,
           threshold_km: float = 25.0, step_s: float | None = None, max_epoch_age_days: float = 30.0):
    """Close approaches of `primary` with each of `others`, sorted by TCA.

    Returns (conjunctions, report) where report lists, per secondary, whether it
    was screened, filtered out by the shell test, skipped as stale (element-set epoch
    more than `max_epoch_age_days` from the window, where SGP4 errors of tens to
    thousands of km make a miss distance meaningless), or stopped by a propagation error.
    """
    if not 0 < days <= 30:
        raise ValueError(f"screening window must be between 0 and 30 days, got {days}")
    if not 0 < threshold_km <= 5000:
        raise ValueError(f"threshold must be between 0 and 5000 km, got {threshold_km}")
    total = days * SEC_PER_DAY

    def at(sat, t):
        j, f = normalize_jd(jd, fr + t / SEC_PER_DAY)
        return sat.at(j, f)

    found: list[Conjunction] = []
    report = []
    pcache: dict[float, tuple] = {}

    def pstate(t):
        v = pcache.get(t)
        if v is None:
            v = at(primary, t)
            pcache[t] = v
        return v

    for sec in others:
        if sec.satnum == primary.satnum:
            continue
        age = _age_days(sec, jd, fr, days)
        if age > max_epoch_age_days:
            report.append({"satnum": sec.satnum, "name": sec.name, "status": "stale",
                           "detail": f"element set is {age:.0f} days from the window"})
            continue
        if not shells_overlap(primary, sec, threshold_km):
            report.append({"satnum": sec.satnum, "name": sec.name, "status": "filtered",
                           "detail": "orbital shells never come within the threshold"})
            continue
        h = step_s or max(10.0, min(primary.period_minutes, sec.period_minutes) * 60.0 / 60.0)
        n = int(math.ceil(total / h))
        prev = None   # (t, dot, dist, vrel)
        hits = 0
        err = None
        for k in range(n + 1):
            t = min(k * h, total)
            try:
                rp, vp = pstate(t)
                rs, vs = at(sec, t)
            except SGP4Error as e:
                err = f"stopped at {format_jd(*normalize_jd(jd, fr + t / SEC_PER_DAY))} UTC: {e}"
                break
            dr = _sub(rs, rp)
            dv = _sub(vs, vp)
            cur = (t, _dot(dr, dv), _norm(dr), _norm(dv))
            if prev is not None and prev[1] < 0.0 <= cur[1]:
                # cheap rejection: even at full relative speed it can't get inside the threshold
                reach = max(prev[3], cur[3]) * h
                if min(prev[2], cur[2]) - reach <= threshold_km:
                    c = _refine(primary, sec, at, prev[0], cur[0], jd, fr)
                    if c is not None and c.miss_km <= threshold_km:
                        found.append(c)
                        hits += 1
            prev = cur
        report.append({"satnum": sec.satnum, "name": sec.name,
                       "status": "error" if err else "screened", "approaches": hits,
                       **({"detail": err} if err else {})})
    found.sort(key=lambda c: (c.jd + c.fr))
    return found, report


def _age_days(sat, jd, fr, days):
    """Distance in days between a satellite's epoch and the nearest edge of the window."""
    start = (jd - sat.jdsatepoch) + (fr - sat.jdsatepochF)
    end = start + days
    if start <= 0.0 <= end:
        return 0.0
    return min(abs(start), abs(end))


def primary_age_days(sat, jd, fr, days):
    return _age_days(sat, jd, fr, days)


def _refine(primary, sec, at, a, b, jd, fr):
    def rel(t):
        rp, vp = at(primary, t)
        rs, vs = at(sec, t)
        return rp, vp, _sub(rs, rp), _sub(vs, vp)
    try:
        while b - a > 1e-3:
            m = 0.5 * (a + b)
            _, _, dr, dv = rel(m)
            if _dot(dr, dv) < 0.0:
                a = m
            else:
                b = m
        t = 0.5 * (a + b)
        rp, vp, dr, dv = rel(t)
    except SGP4Error:
        return None
    # RIC frame of the primary
    rhat = _unit(rp)
    chat = _unit(_cross(rp, vp))
    ihat = _cross(chat, rhat)
    j, f = normalize_jd(jd, fr + t / SEC_PER_DAY)
    return Conjunction(primary=primary.name, secondary=sec.name, secondary_satnum=sec.satnum, jd=j, fr=f,
                       miss_km=_norm(dr), rel_speed_km_s=_norm(dv),
                       radial_km=_dot(dr, rhat), in_track_km=_dot(dr, ihat), cross_track_km=_dot(dr, chat),
                       primary_alt_km=_norm(rp) - RADIUS_EARTH_KM)
