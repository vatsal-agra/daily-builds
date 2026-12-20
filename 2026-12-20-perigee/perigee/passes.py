"""Satellite state, ground tracks and pass prediction for an observer."""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from .frames import Observer, teme_to_ecef, ecef_to_geodetic, look_angles, footprint, doppler
from .sgp4 import Satrec, SGP4Error, ERROR_MESSAGES as ERROR_TEXT
from .sun import sun_position, shadow, sun_elevation
from .timeutil import normalize_jd, format_jd, jd_to_unix

SEC_PER_DAY = 86400.0
DARK_SKY_SUN_EL = -6.0   # civil twilight: sky dark enough to see a sunlit satellite


def _jd_add(jd, fr, seconds):
    return normalize_jd(jd, fr + seconds / SEC_PER_DAY)


def state(sat: Satrec, jd: float, fr: float, obs: Observer | None = None) -> dict:
    """Everything about a satellite at one instant. Raises SGP4Error if it has decayed."""
    r, v = sat.at(jd, fr)
    re, ve = teme_to_ecef(r, v, jd, fr)
    lat, lon, alt = ecef_to_geodetic(re)
    rsun = sun_position(jd, fr)
    out = {
        "t": jd_to_unix(jd, fr),
        "utc": format_jd(jd, fr),
        "teme_r": r, "teme_v": v,
        "lat": lat, "lon": lon, "alt_km": alt,
        "speed_km_s": math.sqrt(sum(c * c for c in v)),
        "illumination": shadow(r, rsun),
    }
    if obs is not None:
        az, el, rng, rr = look_angles(obs, re, ve)
        out.update(az=az, el=el, range_km=rng, range_rate_km_s=rr)
    return out


def ground_track(sat: Satrec, jd: float, fr: float, before_min: float, after_min: float,
                 step_s: float = 30.0):
    """Sub-satellite points [(unix, lat, lon, alt)] around an instant; stops at decay."""
    pts = []
    n0 = -int(before_min * 60.0 / step_s)
    n1 = int(after_min * 60.0 / step_s)
    for k in range(n0, n1 + 1):
        j, f = _jd_add(jd, fr, k * step_s)
        try:
            r, v = sat.at(j, f)
        except SGP4Error:
            if k <= 0:
                pts = []      # decayed somewhere before "now": keep only post-gap points
                continue
            break
        re, _ = teme_to_ecef(r, v, j, f)
        lat, lon, alt = ecef_to_geodetic(re)
        pts.append((jd_to_unix(j, f), round(lat, 4), round(lon, 4), round(alt, 2)))
    return pts


@dataclass
class PassEvent:
    jd: float
    fr: float
    az: float
    el: float
    range_km: float

    def to_dict(self):
        return {"t": jd_to_unix(self.jd, self.fr), "utc": format_jd(self.jd, self.fr),
                "az": round(self.az, 2), "el": round(self.el, 2), "range_km": round(self.range_km, 1)}


@dataclass
class Pass:
    aos: PassEvent
    tca: PassEvent
    los: PassEvent
    starts_in_progress: bool = False
    ends_truncated: bool = False
    visibility: str = "daylight"         # visible | daylight | eclipsed
    visible_from: PassEvent | None = None
    visible_to: PassEvent | None = None      # first visible window; see visible_windows for all
    visible_windows: list = field(default_factory=list)
    track: list = field(default_factory=list)   # [(unix, az, el, range, range_rate, sunlit)]

    @property
    def duration_s(self) -> float:
        return ((self.los.jd - self.aos.jd) + (self.los.fr - self.aos.fr)) * SEC_PER_DAY

    def to_dict(self, freq_hz: float | None = None):
        d = {
            "aos": self.aos.to_dict(), "tca": self.tca.to_dict(), "los": self.los.to_dict(),
            "max_el": round(self.tca.el, 2), "duration_s": round(self.duration_s, 1),
            "starts_in_progress": self.starts_in_progress, "ends_truncated": self.ends_truncated,
            "visibility": self.visibility,
            "visible_from": self.visible_from.to_dict() if self.visible_from else None,
            "visible_to": self.visible_to.to_dict() if self.visible_to else None,
            "visible_windows": [{"from": a.to_dict(), "to": b.to_dict()} for a, b in self.visible_windows],
            "track": [{"t": t, "az": round(a, 2), "el": round(e, 2), "range_km": round(rg, 1),
                       "range_rate_km_s": round(rr, 4), "sunlit": sl, "visible": vis,
                       **({"doppler_hz": round(doppler(freq_hz, rr) - freq_hz, 1)} if freq_hz else {})}
                      for t, a, e, rg, rr, sl, vis in self.track],
        }
        return d


class PassFinder:
    """Finds rise/culmination/set events of one satellite over one observer."""

    def __init__(self, sat: Satrec, obs: Observer, min_el: float = 0.0):
        if not -5.0 <= min_el < 90.0:
            raise ValueError(f"elevation mask {min_el} must be in -5..90 degrees")
        self.sat, self.obs, self.min_el = sat, obs, min_el
        period = sat.period_minutes
        # sample often enough that a pass can't hide between samples; tighter for LEO
        self.step_s = max(20.0, min(600.0, period * 60.0 / 120.0))
        self.stopped: str | None = None   # why the search ended early (decay), if it did

    def _look(self, jd, fr):
        r, v = self.sat.at(jd, fr)
        re, ve = teme_to_ecef(r, v, jd, fr)
        return look_angles(self.obs, re, ve), r

    def _el(self, jd, fr):
        return self._look(jd, fr)[0][1] - self.min_el

    def _event(self, jd, fr):
        (az, el, rng, _), _ = self._look(jd, fr)
        return PassEvent(jd, fr, az, el, rng)

    def _bisect(self, jd, fr, a_s, b_s, rising: bool, tol_s=0.05):
        """Zero of elevation-mask between offsets a_s and b_s seconds from (jd, fr)."""
        while b_s - a_s > tol_s:
            m = 0.5 * (a_s + b_s)
            val = self._el(*_jd_add(jd, fr, m))
            if (val > 0) == rising:
                b_s = m
            else:
                a_s = m
        return 0.5 * (a_s + b_s)

    def _golden_max(self, jd, fr, a_s, b_s, tol_s=0.05):
        g = (math.sqrt(5.0) - 1.0) / 2.0
        c = b_s - g * (b_s - a_s)
        d = a_s + g * (b_s - a_s)
        fc = self._el(*_jd_add(jd, fr, c))
        fd = self._el(*_jd_add(jd, fr, d))
        while b_s - a_s > tol_s:
            if fc > fd:
                b_s, d, fd = d, c, fc
                c = b_s - g * (b_s - a_s)
                fc = self._el(*_jd_add(jd, fr, c))
            else:
                a_s, c, fc = c, d, fd
                d = a_s + g * (b_s - a_s)
                fd = self._el(*_jd_add(jd, fr, d))
        return 0.5 * (a_s + b_s)

    def find(self, jd: float, fr: float, duration_days: float, max_passes: int = 200,
             track_points: int = 60):
        """Passes that intersect [start, start + duration]. Stops quietly at decay."""
        if not 0 < duration_days <= 60:
            raise ValueError(f"search window must be between 0 and 60 days, got {duration_days}")
        total_s = duration_days * SEC_PER_DAY
        step = self.step_s
        self.stopped = None
        times, vals = [], []
        t = 0.0
        while True:
            try:
                v = self._el(*_jd_add(jd, fr, t))
            except SGP4Error as e:
                # pin the failure down to ~1 s between the last good sample and this one
                lo, hi = (times[-1] if times else None), t
                if lo is None:
                    # already failing at the window start: bracket from the epoch if it works there
                    t_ep = -self.sat.minutes_since_epoch(jd, fr) * 60.0
                    if t_ep < t:
                        try:
                            self.sat.propagate(0.0)
                            lo = t_ep
                        except SGP4Error:
                            pass
                while lo is not None and hi - lo > 1.0:
                    mid = 0.5 * (lo + hi)
                    try:
                        self._el(*_jd_add(jd, fr, mid))
                        lo = mid
                    except SGP4Error as e2:
                        hi, e = mid, e2
                when = "already before the search window, at" if hi < 0 else "at"
                self.stopped = (f"propagation stopped {when} {format_jd(*_jd_add(jd, fr, hi))} UTC: "
                                f"{ERROR_TEXT.get(e.code, 'SGP4 error')} (code {e.code}); "
                                "passes after this time cannot be predicted")
                break
            times.append(t)
            vals.append(v)
            if t >= total_s:
                break
            t = min(t + step, total_s)
        if not times:
            return []

        # 1. sign changes give AOS/LOS brackets
        events = []   # (kind, t_seconds)
        if vals[0] > 0:
            events.append(("aos", 0.0, True))
        for i in range(1, len(times)):
            a, b = vals[i - 1], vals[i]
            if a <= 0 < b:
                events.append(("aos", self._bisect(jd, fr, times[i - 1], times[i], True), False))
            elif a > 0 >= b:
                events.append(("los", self._bisect(jd, fr, times[i - 1], times[i], False), False))
            # 2. a short grazing pass can rise and set between samples: look for local maxima
            if 1 <= i < len(times) - 1 and vals[i] <= 0 and vals[i] >= a and vals[i] >= vals[i + 1] \
                    and vals[i] > -10.0:
                tm = self._golden_max(jd, fr, times[i - 1], times[i + 1])
                if self._el(*_jd_add(jd, fr, tm)) > 0:
                    events.append(("aos", self._bisect(jd, fr, times[i - 1], tm, True), False))
                    events.append(("los", self._bisect(jd, fr, tm, times[i + 1], False), False))
        if vals[-1] > 0:
            events.append(("los", times[-1], True))
        events.sort(key=lambda e: e[1])

        passes = []
        i = 0
        while i < len(events) - 1 and len(passes) < max_passes:
            if events[i][0] != "aos" or events[i + 1][0] != "los":
                i += 1
                continue
            (_, ta, trunc_a), (_, tl, trunc_l) = events[i], events[i + 1]
            i += 2
            if tl - ta < 0.5 and not (trunc_a or trunc_l):
                continue
            tc = self._golden_max(jd, fr, ta, tl) if tl - ta > 0.2 else 0.5 * (ta + tl)
            # guard against a multi-peaked elevation curve (rare, long GEO-ish passes)
            nprobe = 24
            best_t, best_v = tc, self._el(*_jd_add(jd, fr, tc))
            for k in range(1, nprobe):
                tp = ta + (tl - ta) * k / nprobe
                vp = self._el(*_jd_add(jd, fr, tp))
                if vp > best_v + 1e-9:
                    best_t, best_v = tp, vp
            if best_t != tc:
                span = (tl - ta) / nprobe
                tc = self._golden_max(jd, fr, max(ta, best_t - span), min(tl, best_t + span))
            p = Pass(aos=self._event(*_jd_add(jd, fr, ta)),
                     tca=self._event(*_jd_add(jd, fr, tc)),
                     los=self._event(*_jd_add(jd, fr, tl)),
                     starts_in_progress=trunc_a, ends_truncated=trunc_l)
            self._classify(p, ta, tl, jd, fr, track_points)
            passes.append(p)
        return passes

    def _classify(self, p: Pass, ta, tl, jd, fr, npts):
        # enough samples to resolve twilight windows on long (GEO / HEO) passes too
        n = int(max(8, npts, min(720, (tl - ta) / 120.0)))
        runs = []          # contiguous [start, end] PassEvent pairs where the pass is naked-eye visible
        any_dark = False
        in_run = False
        for k in range(n + 1):
            ts = ta + (tl - ta) * k / n
            j, f = _jd_add(jd, fr, ts)
            (az, el, rng, rr), r = self._look(j, f)
            sunlit = shadow(r, sun_position(j, f)) != "umbra"
            dark = sun_elevation(self.obs, j, f) < DARK_SKY_SUN_EL
            any_dark |= dark
            vis = sunlit and dark
            p.track.append((jd_to_unix(j, f), az, el, rng, rr, sunlit, vis))
            if vis:
                ev = PassEvent(j, f, az, el, rng)
                if in_run:
                    runs[-1][1] = ev
                else:
                    runs.append([ev, ev])
            in_run = vis
        p.visible_windows = [(a, b) for a, b in runs]
        if runs:
            p.visibility = "visible"
            p.visible_from, p.visible_to = runs[0]
        elif any_dark:
            p.visibility = "eclipsed"
        else:
            p.visibility = "daylight"


def find_passes(sat: Satrec, obs: Observer, jd: float, fr: float, days: float = 2.0,
                min_el: float = 0.0, **kw):
    return PassFinder(sat, obs, min_el).find(jd, fr, days, **kw)
