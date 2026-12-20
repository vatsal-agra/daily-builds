"""Solar position and Earth-shadow geometry.

The Sun's position uses the Astronomical Almanac's low-precision series
(accurate to ~0.01 deg over 1950-2050), which is far below the size of a
satellite's apparent disk effects we care about here. The shadow test is a
conical model: compare the angular separation of the Sun and the Earth as
seen from the satellite with their angular radii.
"""

from __future__ import annotations

import math

from .frames import teme_to_ecef, look_angles, Observer, WGS84_A
from .timeutil import J2000

AU_KM = 149597870.7
SUN_RADIUS_KM = 696000.0
RAD = math.pi / 180.0
DEG = 180.0 / math.pi


def sun_position(jd: float, fr: float = 0.0):
    """Geocentric Sun vector in km, equatorial frame of date (used with TEME)."""
    t = ((jd - J2000) + fr) / 36525.0
    meanlong = math.fmod(280.460 + 36000.771285 * t, 360.0)
    meananom = math.fmod(357.5291092 + 35999.05034 * t, 360.0) * RAD
    eclplong = (meanlong + 1.914666471 * math.sin(meananom)
                + 0.019994643 * math.sin(2.0 * meananom)) * RAD
    obliq = (23.439291 - 0.0130042 * t) * RAD
    magr = (1.000140612 - 0.016708617 * math.cos(meananom)
            - 0.000139589 * math.cos(2.0 * meananom)) * AU_KM
    return (magr * math.cos(eclplong),
            magr * math.cos(obliq) * math.sin(eclplong),
            magr * math.sin(obliq) * math.sin(eclplong))


def sun_radec(jd: float, fr: float = 0.0):
    x, y, z = sun_position(jd, fr)
    ra = math.atan2(y, x) * DEG % 360.0
    dec = math.atan2(z, math.hypot(x, y)) * DEG
    return ra, dec


def subsolar_point(jd: float, fr: float = 0.0):
    """(lat, lon) where the Sun is at the zenith."""
    rs = sun_position(jd, fr)
    re, _ = teme_to_ecef(rs, (0.0, 0.0, 0.0), jd, fr)
    lat = math.atan2(re[2], math.hypot(re[0], re[1])) * DEG
    lon = math.atan2(re[1], re[0]) * DEG
    return lat, lon


def sun_elevation(obs: Observer, jd: float, fr: float = 0.0) -> float:
    rs = sun_position(jd, fr)
    re, _ = teme_to_ecef(rs, (0.0, 0.0, 0.0), jd, fr)
    return look_angles(obs, re)[1]


def shadow(r_sat, r_sun) -> str:
    """'sunlit', 'penumbra' or 'umbra' for a satellite at r_sat (km, same frame as r_sun)."""
    rmag = math.sqrt(sum(c * c for c in r_sat))
    if rmag <= WGS84_A:
        return "umbra"
    to_sun = tuple(s - r for s, r in zip(r_sun, r_sat))
    dsun = math.sqrt(sum(c * c for c in to_sun))
    theta_e = math.asin(WGS84_A / rmag)            # Earth's angular radius
    theta_s = math.asin(SUN_RADIUS_KM / dsun)      # Sun's angular radius
    cosang = -sum(a * b for a, b in zip(r_sat, to_sun)) / (rmag * dsun)
    sep = math.acos(max(-1.0, min(1.0, cosang)))   # Earth-centre to Sun-centre separation
    if sep >= theta_e + theta_s:
        return "sunlit"
    if sep <= theta_e - theta_s:
        return "umbra"
    return "penumbra"


def terminator(jd: float, fr: float = 0.0, n: int = 180):
    """Points (lat, lon) along the day/night boundary, plus the subsolar point."""
    slat, slon = subsolar_point(jd, fr)
    phi1, l1 = slat * RAD, slon * RAD
    lam = math.pi / 2
    pts = []
    for i in range(n + 1):
        brg = 2.0 * math.pi * i / n
        phi2 = math.asin(math.sin(phi1) * math.cos(lam) + math.cos(phi1) * math.sin(lam) * math.cos(brg))
        l2 = l1 + math.atan2(math.sin(brg) * math.sin(lam) * math.cos(phi1),
                             math.cos(lam) - math.sin(phi1) * math.sin(phi2))
        pts.append((phi2 * DEG, (l2 * DEG + 540.0) % 360.0 - 180.0))
    return (slat, slon), pts
