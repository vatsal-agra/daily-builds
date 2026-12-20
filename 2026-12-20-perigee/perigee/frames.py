"""Reference frames and observer geometry.

TEME (the SGP4 output frame) is rotated into Earth-fixed coordinates by the
Greenwich mean sidereal time, with polar motion neglected (< 15 m). Geodetic
coordinates use the WGS-84 ellipsoid; topocentric look angles use the local
south-east-zenith (SEZ) frame.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

from .timeutil import gmst

WGS84_A = 6378.137                    # km
WGS84_F = 1.0 / 298.257223563
WGS84_E2 = WGS84_F * (2.0 - WGS84_F)
OMEGA_EARTH = 7.292115146706979e-5    # rad/s
DEG = 180.0 / math.pi
RAD = math.pi / 180.0
C_KM_S = 299792.458


@dataclass
class Observer:
    lat: float          # geodetic latitude, deg (+N)
    lon: float          # longitude, deg (+E)
    alt_m: float = 0.0  # height above the ellipsoid, metres
    name: str = ""

    def __post_init__(self):
        for label, v in (("latitude", self.lat), ("longitude", self.lon), ("altitude", self.alt_m)):
            if not isinstance(v, (int, float)) or not math.isfinite(v):
                raise ValueError(f"observer {label} must be a finite number, got {v!r}")
        if not -90.0 <= self.lat <= 90.0:
            raise ValueError(f"observer latitude {self.lat} is outside -90..90")
        if not -180.0 <= self.lon <= 360.0:
            raise ValueError(f"observer longitude {self.lon} is outside -180..360")
        if self.lon > 180.0:
            self.lon -= 360.0
        if not -500.0 <= self.alt_m <= 100000.0:
            raise ValueError(f"observer altitude {self.alt_m} m is outside -500..100000 m")
        self.ecef = geodetic_to_ecef(self.lat, self.lon, self.alt_m / 1000.0)
        phi, lam = self.lat * RAD, self.lon * RAD
        self._sp, self._cp = math.sin(phi), math.cos(phi)
        self._sl, self._cl = math.sin(lam), math.cos(lam)

    def to_dict(self):
        return {"lat": self.lat, "lon": self.lon, "alt_m": self.alt_m, "name": self.name}


def rot_z(vec, angle):
    """Rotate a vector's coordinates by +angle about z (frame rotation by -angle)."""
    c, s = math.cos(angle), math.sin(angle)
    x, y, z = vec
    return (c * x + s * y, -s * x + c * y, z)


def teme_to_ecef(r, v, jd: float, fr: float = 0.0):
    """TEME position [km] / velocity [km/s] -> Earth-fixed (pseudo-ECEF, no polar motion)."""
    theta = gmst(jd, fr)
    rp = rot_z(r, theta)
    vt = rot_z(v, theta)
    # remove the frame rotation: v_ecef = R v_teme - omega x r_ecef
    vp = (vt[0] + OMEGA_EARTH * rp[1], vt[1] - OMEGA_EARTH * rp[0], vt[2])
    return rp, vp


def ecef_to_teme(r, jd: float, fr: float = 0.0):
    return rot_z(r, -gmst(jd, fr))


def geodetic_to_ecef(lat_deg: float, lon_deg: float, h_km: float):
    phi, lam = lat_deg * RAD, lon_deg * RAD
    sp = math.sin(phi)
    n = WGS84_A / math.sqrt(1.0 - WGS84_E2 * sp * sp)
    return ((n + h_km) * math.cos(phi) * math.cos(lam),
            (n + h_km) * math.cos(phi) * math.sin(lam),
            (n * (1.0 - WGS84_E2) + h_km) * sp)


def ecef_to_geodetic(r):
    """(lat deg, lon deg, height km) on WGS-84. Iterates to < 1e-12 rad (2-4 rounds)."""
    x, y, z = r
    lon = math.atan2(y, x)
    p = math.hypot(x, y)
    if p < 1e-9:  # on the polar axis
        lat = math.copysign(math.pi / 2, z)
        b = WGS84_A * (1.0 - WGS84_F)
        return lat * DEG, 0.0, abs(z) - b
    lat = math.atan2(z, p * (1.0 - WGS84_E2))
    h = 0.0
    for _ in range(10):
        sp = math.sin(lat)
        n = WGS84_A / math.sqrt(1.0 - WGS84_E2 * sp * sp)
        h = p / math.cos(lat) - n
        new = math.atan2(z, p * (1.0 - WGS84_E2 * n / (n + h)))
        if abs(new - lat) < 1e-12:
            lat = new
            break
        lat = new
    sp = math.sin(lat)
    n = WGS84_A / math.sqrt(1.0 - WGS84_E2 * sp * sp)
    # well-conditioned at every latitude (p/cos(lat) - n loses precision near the poles)
    h = p * math.cos(lat) + z * sp - n * (1.0 - WGS84_E2 * sp * sp)
    return lat * DEG, lon * DEG, h


def look_angles(obs: Observer, r_ecef, v_ecef=None):
    """Azimuth (deg from N, clockwise), elevation (deg), range (km), range rate (km/s)."""
    rx = r_ecef[0] - obs.ecef[0]
    ry = r_ecef[1] - obs.ecef[1]
    rz = r_ecef[2] - obs.ecef[2]
    sp, cp, sl, cl = obs._sp, obs._cp, obs._sl, obs._cl
    s = sp * cl * rx + sp * sl * ry - cp * rz
    e = -sl * rx + cl * ry
    zz = cp * cl * rx + cp * sl * ry + sp * rz
    rng = math.sqrt(rx * rx + ry * ry + rz * rz)
    el = math.asin(max(-1.0, min(1.0, zz / rng))) * DEG
    az = math.atan2(e, -s) * DEG
    if az < 0.0:
        az += 360.0
    rr = None
    if v_ecef is not None:
        rr = (rx * v_ecef[0] + ry * v_ecef[1] + rz * v_ecef[2]) / rng
    return az, el, rng, rr


def footprint(lat_deg: float, lon_deg: float, alt_km: float, mask_deg: float = 0.0, n: int = 90):
    """Ground circle from which the satellite is above `mask_deg` elevation.

    Returns (angular radius deg, [(lat, lon), ...]) on a spherical Earth.
    """
    re = WGS84_A
    if alt_km <= 0:
        return 0.0, []
    eps = mask_deg * RAD
    lam = math.acos(max(-1.0, min(1.0, re * math.cos(eps) / (re + alt_km)))) - eps
    if lam <= 0:
        return 0.0, []
    phi1, l1 = lat_deg * RAD, lon_deg * RAD
    pts = []
    for i in range(n + 1):
        brg = 2.0 * math.pi * i / n
        phi2 = math.asin(math.sin(phi1) * math.cos(lam) + math.cos(phi1) * math.sin(lam) * math.cos(brg))
        l2 = l1 + math.atan2(math.sin(brg) * math.sin(lam) * math.cos(phi1),
                             math.cos(lam) - math.sin(phi1) * math.sin(phi2))
        lon2 = (l2 * DEG + 540.0) % 360.0 - 180.0
        pts.append((round(phi2 * DEG, 4), round(lon2, 4)))
    return lam * DEG, pts


def doppler(freq_hz: float, range_rate_km_s: float) -> float:
    """Received frequency for a transmitter receding at `range_rate` (first order)."""
    return freq_hz * (1.0 - range_rate_km_s / C_KM_S)
