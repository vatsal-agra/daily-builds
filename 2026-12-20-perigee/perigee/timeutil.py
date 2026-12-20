"""Time scales and sidereal time.

Julian dates are carried as a (whole, fraction) pair wherever precision
matters: a single float JD near 2.46e6 only resolves ~20 microseconds, which
is about 15 cm of satellite motion. Two floats keep it sub-microsecond.

UTC is used as a stand-in for UT1 (|UT1-UTC| < 0.9 s), the same convention
operational TLE consumers use.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

TWOPI = 2.0 * math.pi
DEG2RAD = math.pi / 180.0
J2000 = 2451545.0
UNIX_EPOCH_JD = 2440587.5


def jday(year: int, mon: int, day: int, hr: int = 0, minute: int = 0, sec: float = 0.0):
    """Julian date of a Gregorian calendar instant, as (whole, fraction).

    Valid 1900-2100 (the range of TLE two-digit years). `whole` ends in .5
    (midnight); `fraction` is the day fraction.
    """
    whole = (367.0 * year
             - math.floor((7 * (year + math.floor((mon + 9) / 12.0))) * 0.25)
             + math.floor(275 * mon / 9.0)
             + day + 1721013.5)
    frac = (sec + minute * 60.0 + hr * 3600.0) / 86400.0
    return whole, frac


def normalize_jd(whole: float, frac: float):
    """Move integer days from `frac` into `whole` so 0 <= frac < 1."""
    shift = math.floor(frac)
    return whole + shift, frac - shift


def datetime_to_jd(dt: datetime):
    """(whole, fraction) Julian date of an aware or naive-UTC datetime."""
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    whole, frac = jday(dt.year, dt.month, dt.day, dt.hour, dt.minute,
                       dt.second + dt.microsecond * 1e-6)
    return whole, frac


def jd_to_datetime(whole: float, frac: float = 0.0) -> datetime:
    """Aware UTC datetime for a Julian date (microsecond resolution)."""
    whole, frac = normalize_jd(whole, frac)
    days = (whole - UNIX_EPOCH_JD) + frac
    # timedelta keeps microseconds exactly; split days to avoid float loss
    d_int = math.floor(days)
    micro = round((days - d_int) * 86400e6)
    return datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(days=d_int, microseconds=micro)


def unix_to_jd(ts: float):
    days = ts / 86400.0
    d_int = math.floor(days)
    return normalize_jd(UNIX_EPOCH_JD + d_int, days - d_int)


def jd_to_unix(whole: float, frac: float = 0.0) -> float:
    return ((whole - UNIX_EPOCH_JD) + frac) * 86400.0


def gmst(jd_whole: float, jd_frac: float = 0.0) -> float:
    """Greenwich mean sidereal time in radians, IAU-1982 model.

    This is the exact expression SGP4 uses internally (Vallado `gstime`), so
    TEME -> Earth-fixed rotations are consistent with the propagator.
    """
    tut1 = ((jd_whole - J2000) + jd_frac) / 36525.0
    temp = (-6.2e-6 * tut1 * tut1 * tut1
            + 0.093104 * tut1 * tut1
            + (876600.0 * 3600.0 + 8640184.812866) * tut1
            + 67310.54841)  # seconds of time
    temp = math.fmod(temp * DEG2RAD / 240.0, TWOPI)
    if temp < 0.0:
        temp += TWOPI
    return temp


MIN_YEAR, MAX_YEAR = 1957, 2056     # the span TLE two-digit years can express
MIN_UNIX = -386380800.0             # 1957-10-04 (Sputnik 1)
MAX_UNIX = 2745964800.0             # 2057-01-01


def check_unix_range(ts: float, what: str = "time") -> float:
    if not math.isfinite(ts) or not MIN_UNIX <= ts <= MAX_UNIX:
        raise ValueError(f"{what} must be between 1957-10-04 and 2056-12-31 (the TLE era), got {ts!r}")
    return ts


def parse_time(text: str):
    """Like `_parse_time`, but rejects instants outside 1957..2056."""
    jd, fr = _parse_time(text)
    check_unix_range(jd_to_unix(jd, fr), f"time {text!r}")
    return jd, fr


def _parse_time(text: str):
    """Parse a user-supplied instant into (whole, fraction) JD.

    Accepts ISO-8601 (`2026-12-20T03:15:00Z`, `2026-12-20 03:15`,
    `2026-12-20`), `now`, `now+90m` / `now-2h` / `now+1d`, `jd:2461029.5`
    and `unix:1766200000`. Naive times are UTC.
    """
    s = text.strip()
    low = s.lower()
    if not s:
        raise ValueError("empty time string")
    if low.startswith("now"):
        base = datetime.now(timezone.utc)
        rest = low[3:].strip()
        if rest:
            sign = 1 if rest[0] == "+" else -1 if rest[0] == "-" else 0
            if sign == 0 or len(rest) < 3 or rest[-1] not in "smhd":
                raise ValueError(f"bad relative time {text!r} (use e.g. now+90m, now-2h, now+1d)")
            try:
                qty = float(rest[1:-1])
            except ValueError:
                raise ValueError(f"bad relative time {text!r}") from None
            unit = {"s": 1, "m": 60, "h": 3600, "d": 86400}[rest[-1]]
            base = base + timedelta(seconds=sign * qty * unit)
        return datetime_to_jd(base)
    if low.startswith("jd:"):
        try:
            v = float(s[3:])
        except ValueError:
            raise ValueError(f"bad Julian date {text!r}") from None
        if not math.isfinite(v):
            raise ValueError(f"bad Julian date {text!r}")
        return normalize_jd(math.floor(v - 0.5) + 0.5, v - (math.floor(v - 0.5) + 0.5))
    if low.startswith("unix:"):
        try:
            v = float(s[5:])
        except ValueError:
            raise ValueError(f"bad unix time {text!r}") from None
        if not math.isfinite(v):
            raise ValueError(f"bad unix time {text!r}")
        return unix_to_jd(v)
    iso = s.replace("z", "Z")
    if iso.endswith("Z"):
        iso = iso[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(iso)
    except ValueError:
        raise ValueError(f"cannot parse time {text!r}; use ISO-8601 like 2026-12-20T03:15:00Z, "
                         "'now', 'now+2h', 'jd:2461029.5' or 'unix:1766200000'") from None
    return datetime_to_jd(dt)


def format_jd(whole: float, frac: float = 0.0, seconds: bool = True) -> str:
    dt = jd_to_datetime(whole, frac)
    if seconds:
        return dt.strftime("%Y-%m-%d %H:%M:%S")
    return dt.strftime("%Y-%m-%d %H:%M")
