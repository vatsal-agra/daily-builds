"""A set of element sets with lookups, merging and initialised propagators."""

from __future__ import annotations

from .sgp4 import Satrec, ERROR_MESSAGES
from .tle import TLE, TLEError, parse_catalog, format_satnum, parse_satnum
from .timeutil import format_jd, jd_to_unix


class Catalog:
    def __init__(self):
        self._sats: dict[int, Satrec] = {}

    def __len__(self):
        return len(self._sats)

    def __iter__(self):
        return iter(sorted(self._sats.values(), key=lambda s: s.name.lower()))

    def add_tle(self, tle: TLE) -> str:
        """Insert or update; an older element set never replaces a newer one."""
        old = self._sats.get(tle.satnum)
        if old is not None:
            old_ep = old.jdsatepoch + old.jdsatepochF
            if old_ep > tle.jd_epoch + tle.jd_epoch_frac:
                return "kept-newer"
        self._sats[tle.satnum] = Satrec(tle)
        return "updated" if old is not None else "added"

    def load_text(self, text: str, replace: bool = False, verify_checksum: bool = True):
        tles, errors = parse_catalog(text, verify_checksum=verify_checksum)
        if replace:
            if not tles:
                # never wipe a working catalog because the new text was unusable
                return {"added": 0, "updated": 0, "kept_newer": 0,
                        "errors": [str(e) for e in errors] or ["no element sets found in the input"]}
            self._sats.clear()
        counts = {"added": 0, "updated": 0, "kept-newer": 0}
        for t in tles:
            counts[self.add_tle(t)] += 1
        if not tles and not errors:
            errors = [TLEError("no element sets found in the input")]
        return {"added": counts["added"], "updated": counts["updated"],
                "kept_newer": counts["kept-newer"], "errors": [str(e) for e in errors]}

    def load_file(self, path: str, **kw):
        with open(path, encoding="ascii", errors="replace") as f:
            return self.load_text(f.read(), **kw)

    def get(self, key) -> Satrec:
        """Look up by catalog number (int or digit string) or by (unique) name fragment."""
        if isinstance(key, int):
            if key in self._sats:
                return self._sats[key]
            raise KeyError(f"no satellite with catalog number {key}")
        k = str(key).strip()
        if not k:
            raise KeyError("empty satellite name")
        if k.isdigit():
            # a number means a catalog number: never fall back to fuzzy name matching
            if int(k) in self._sats:
                return self._sats[int(k)]
            raise KeyError(f"no satellite with catalog number {int(k)}")
        if len(k) == 5 and k[0].isalpha() and k[1:].isdigit():
            try:
                n = parse_satnum(k)
            except ValueError:
                n = None
            if n in self._sats:
                return self._sats[n]
        exact = [s for s in self._sats.values() if s.name.lower() == k.lower()]
        if len(exact) == 1:
            return exact[0]
        hits = [s for s in self._sats.values() if k.lower() in s.name.lower()]
        if len(hits) == 1:
            return hits[0]
        if not hits:
            raise KeyError(f"no satellite matches {k!r}")
        names = ", ".join(sorted(s.name for s in hits)[:8])
        raise KeyError(f"{k!r} is ambiguous ({len(hits)} matches: {names}{'...' if len(hits) > 8 else ''})")

    def remove(self, satnum: int):
        if satnum not in self._sats:
            raise KeyError(f"no satellite with catalog number {satnum}")
        del self._sats[satnum]

    def summary(self, sat: Satrec, now_unix: float | None = None) -> dict:
        t = sat.tle
        ep_unix = jd_to_unix(sat.jdsatepoch, sat.jdsatepochF)
        d = {
            "satnum": sat.satnum, "satnum_str": format_satnum(sat.satnum), "name": sat.name,
            "intldesg": t.intldesg, "epoch_utc": format_jd(sat.jdsatepoch, sat.jdsatepochF),
            "epoch_unix": ep_unix,
            "period_min": round(sat.period_minutes, 3),
            "perigee_km": round(sat.perigee_km, 1), "apogee_km": round(sat.apogee_km, 1),
            "inclination": t.inclination, "eccentricity": t.eccentricity,
            "deep_space": sat.deep_space, "bstar": t.bstar,
            "orbit_class": orbit_class(sat),
            "init_error": ERROR_MESSAGES.get(sat.error) if sat.error else None,
            "line1": t.line1, "line2": t.line2,
        }
        if now_unix is not None:
            d["epoch_age_days"] = round((now_unix - ep_unix) / 86400.0, 2)
        return d


def orbit_class(sat: Satrec) -> str:
    p, e = sat.period_minutes, sat.ecco
    if e > 0.5:
        # Molniya/Tundra-style HEO are high-inclination 12 h / 24 h orbits; low-inclination
        # ~10 h orbits with a perigee in LEO and apogee near GEO altitude are transfer orbits.
        incl = sat.tle.inclination
        return "HEO" if (incl >= 50.0 and p >= 600) or p >= 1000 else "GTO"
    if 1400 <= p <= 1480 and e < 0.05:
        return "GEO"
    if p < 128:
        return "LEO"
    if e > 0.25:
        return "GTO"
    return "MEO"
