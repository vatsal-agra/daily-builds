"""Two-line element set (TLE) parsing and validation.

Column layout (1-based, inclusive) per the NORAD/Space-Track format:

Line 1                                   Line 2
 01     line number '1'                   01     line number '2'
 03-07  catalog number (Alpha-5 ok)       03-07  catalog number
 08     classification U/C/S              09-16  inclination [deg]
 10-17  international designator          18-25  RAAN [deg]
 19-20  epoch year (57-99 -> 19xx)        27-33  eccentricity (implied '0.')
 21-32  epoch day of year + fraction      35-42  argument of perigee [deg]
 34-43  ndot/2  [rev/day^2]               44-51  mean anomaly [deg]
 45-52  nddot/6 [rev/day^3] (implied)     53-63  mean motion [rev/day]
 54-61  B* drag term [1/ER] (implied)     64-68  revolution number at epoch
 63     ephemeris type                    69     checksum
 65-68  element set number
 69     checksum

"Implied" fields use an assumed decimal point and a power-of-ten exponent:
" 13844-3" means 0.13844e-3.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field

from .timeutil import jday

ALPHA5 = "ABCDEFGHJKLMNPQRSTUVWXYZ"  # I and O are skipped to avoid 1/0 confusion


class TLEError(ValueError):
    """A malformed element set, with the location of the problem."""

    def __init__(self, message: str, line: int | None = None, columns: tuple[int, int] | None = None,
                 field_name: str | None = None, name: str | None = None):
        self.line = line
        self.columns = columns
        self.field_name = field_name
        self.name = name
        where = []
        if name:
            where.append(repr(name))
        if line is not None:
            where.append(f"line {line}")
        if columns is not None:
            a, b = columns
            where.append(f"column {a}" if a == b else f"columns {a}-{b}")
        if field_name:
            where.append(f"({field_name})")
        prefix = " ".join(where)
        super().__init__(f"{prefix}: {message}" if prefix else message)
        self.reason = message


def checksum(line: str) -> int:
    """Mod-10 checksum over columns 1-68: digits count face value, '-' counts 1."""
    total = 0
    for ch in line[:68]:
        if ch.isdigit():
            total += ord(ch) - 48
        elif ch == "-":
            total += 1
    return total % 10


def parse_satnum(text: str) -> int:
    """Catalog number, including Alpha-5 ('A0001' -> 100001, 'Z9999' -> 339999)."""
    s = text.strip()
    if not s:
        raise ValueError("catalog number is blank")
    if s[0].isalpha():
        c = s[0].upper()
        if c not in ALPHA5:
            raise ValueError(f"invalid Alpha-5 leading letter {s[0]!r} (I and O are not used)")
        if len(s) != 5 or not s[1:].isdigit():
            raise ValueError(f"Alpha-5 catalog number must be a letter + 4 digits, got {s!r}")
        return (ALPHA5.index(c) + 10) * 10000 + int(s[1:])
    if not s.isdigit():
        raise ValueError(f"catalog number must be digits, got {s!r}")
    return int(s)


def format_satnum(n: int) -> str:
    if n < 100000:
        return f"{n:05d}"
    lead, rest = divmod(n, 10000)
    return ALPHA5[lead - 10] + f"{rest:04d}"


_IMPLIED = re.compile(r"^([+-]?)(\d{1,6})([+-]?)(\d)$")


def parse_implied(text: str) -> float:
    """Assumed-decimal field with exponent: ' 13844-3' -> 1.3844e-4."""
    s = text.strip()
    if not s:
        return 0.0
    # a blank exponent sign is sometimes written as a space: ' 12345 0'
    s = s.replace(" ", "")
    m = _IMPLIED.match(s)
    if not m:
        raise ValueError(f"expected an assumed-decimal value like ' 12345-3', got {text!r}")
    sign, mant, esign, exp = m.groups()
    value = float("0." + mant) * 10.0 ** (int(exp) * (-1 if esign == "-" else 1))
    return -value if sign == "-" else value


@dataclass
class TLE:
    name: str
    line1: str
    line2: str
    satnum: int
    classification: str
    intldesg: str
    epoch_year: int
    epoch_days: float
    ndot: float          # first derivative of mean motion / 2  [rev/day^2]
    nddot: float         # second derivative / 6               [rev/day^3]
    bstar: float         # drag term [1/earth radii]
    ephemeris_type: int
    element_number: int
    inclination: float   # deg
    raan: float          # deg
    eccentricity: float
    arg_perigee: float   # deg
    mean_anomaly: float  # deg
    mean_motion: float   # rev/day
    rev_number: int
    jd_epoch: float = field(init=False)
    jd_epoch_frac: float = field(init=False)

    def __post_init__(self):
        whole, _ = jday(self.epoch_year, 1, 1)
        whole -= 1.0  # day 1.0 is Jan 1 00:00, so day 0 is Dec 31
        d_int = math.floor(self.epoch_days)
        self.jd_epoch = whole + d_int
        self.jd_epoch_frac = self.epoch_days - d_int

    @property
    def period_minutes(self) -> float:
        return 1440.0 / self.mean_motion

    @property
    def is_deep_space(self) -> bool:
        """SGP4 switches to SDP4 at a 225-minute period (computed on un-Kozai'd motion;
        this rev/day test is the conventional quick check)."""
        return self.period_minutes >= 225.0

    def to_dict(self) -> dict:
        return {
            "name": self.name, "satnum": self.satnum, "satnum_str": format_satnum(self.satnum),
            "classification": self.classification, "intldesg": self.intldesg,
            "epoch_year": self.epoch_year, "epoch_days": self.epoch_days,
            "ndot": self.ndot, "nddot": self.nddot, "bstar": self.bstar,
            "inclination": self.inclination, "raan": self.raan, "eccentricity": self.eccentricity,
            "arg_perigee": self.arg_perigee, "mean_anomaly": self.mean_anomaly,
            "mean_motion": self.mean_motion, "rev_number": self.rev_number,
            "element_number": self.element_number, "period_minutes": self.period_minutes,
            "line1": self.line1, "line2": self.line2,
        }


def _field(line: str, a: int, b: int) -> str:
    return line[a - 1:b]


def _num(line: str, lineno: int, a: int, b: int, name: str, kind=float, tle_name=None, blank_ok=False):
    raw = _field(line, a, b)
    s = raw.strip()
    if not s:
        if blank_ok:
            return kind(0)
        raise TLEError("field is blank", lineno, (a, b), name, tle_name)
    try:
        v = kind(s)
    except ValueError:
        raise TLEError(f"expected a number, got {raw!r}", lineno, (a, b), name, tle_name) from None
    if kind is float and not math.isfinite(v):
        raise TLEError(f"expected a finite number, got {raw!r}", lineno, (a, b), name, tle_name)
    return v


def parse_tle(line1: str, line2: str, name: str = "", verify_checksum: bool = True,
              allow_trailing: bool = False) -> TLE:
    """Parse and validate one element set. Raises TLEError with the exact location."""
    nm = name.strip() or None
    l1 = line1.rstrip("\r\n").rstrip()
    l2 = line2.rstrip("\r\n").rstrip()
    for lineno, ln in ((1, l1), (2, l2)):
        if "\t" in ln:
            raise TLEError("contains a tab character; TLEs are fixed-width ASCII", lineno, None, None, nm)
        if not ln.isascii():
            raise TLEError("contains non-ASCII characters", lineno, None, None, nm)
        if len(ln) < 68:
            raise TLEError(f"too short ({len(ln)} characters, expected 69)", lineno, None, None, nm)
        if len(ln) > 69 and not allow_trailing:
            raise TLEError(f"too long ({len(ln)} characters, expected 69)", lineno, None, None, nm)
        if ln[0] != str(lineno):
            raise TLEError(f"must start with '{lineno}', got {ln[0]!r}", lineno, (1, 1), "line number", nm)
        if len(ln) == 68:
            if verify_checksum:
                raise TLEError("missing checksum digit", lineno, (69, 69), "checksum", nm)
        elif verify_checksum:
            c = ln[68]
            if not c.isdigit():
                raise TLEError(f"checksum must be a digit, got {c!r}", lineno, (69, 69), "checksum", nm)
            want = checksum(ln)
            if int(c) != want:
                raise TLEError(f"checksum mismatch: line says {c}, computed {want} "
                               "(the element set is corrupted or was hand-edited)",
                               lineno, (69, 69), "checksum", nm)

    try:
        satnum = parse_satnum(_field(l1, 3, 7))
    except ValueError as e:
        raise TLEError(str(e), 1, (3, 7), "catalog number", nm) from None
    try:
        satnum2 = parse_satnum(_field(l2, 3, 7))
    except ValueError as e:
        raise TLEError(str(e), 2, (3, 7), "catalog number", nm) from None
    if satnum != satnum2:
        raise TLEError(f"catalog number {satnum2} does not match line 1's {satnum}", 2, (3, 7),
                       "catalog number", nm)

    classification = _field(l1, 8, 8).strip() or "U"
    intldesg = _field(l1, 10, 17).strip()

    yy = _num(l1, 1, 19, 20, "epoch year", int, nm)
    epoch_year = 2000 + yy if yy < 57 else 1900 + yy
    epoch_days = _num(l1, 1, 21, 32, "epoch day", float, nm)
    days_in_year = 366 if (epoch_year % 4 == 0 and (epoch_year % 100 != 0 or epoch_year % 400 == 0)) else 365
    if not (1.0 <= epoch_days < days_in_year + 1):
        raise TLEError(f"epoch day {epoch_days} outside 1..{days_in_year + 1}", 1, (21, 32), "epoch day", nm)

    ndot = _num(l1, 1, 34, 43, "mean motion derivative", float, nm)
    try:
        nddot = parse_implied(_field(l1, 45, 52))
    except ValueError as e:
        raise TLEError(str(e), 1, (45, 52), "mean motion 2nd derivative", nm) from None
    try:
        bstar = parse_implied(_field(l1, 54, 61))
    except ValueError as e:
        raise TLEError(str(e), 1, (54, 61), "B* drag term", nm) from None
    eph = _field(l1, 63, 63).strip()
    ephemeris_type = int(eph) if eph.isdigit() else 0
    elnum_s = _field(l1, 65, 68).strip()
    element_number = int(elnum_s) if elnum_s.isdigit() else 0

    inc = _num(l2, 2, 9, 16, "inclination", float, nm)
    raan = _num(l2, 2, 18, 25, "RAAN", float, nm)
    ecc_raw = _field(l2, 27, 33)
    if not ecc_raw.strip().isdigit():
        raise TLEError(f"expected digits with an implied leading '0.', got {ecc_raw!r}", 2, (27, 33),
                       "eccentricity", nm)
    ecc = float("0." + ecc_raw.strip())
    argp = _num(l2, 2, 35, 42, "argument of perigee", float, nm)
    ma = _num(l2, 2, 44, 51, "mean anomaly", float, nm)
    n = _num(l2, 2, 53, 63, "mean motion", float, nm)
    rev_s = _field(l2, 64, 68).strip()
    rev_number = int(rev_s) if rev_s.isdigit() else 0

    for val, lo, hi, cols, label in ((inc, 0.0, 180.0, (9, 16), "inclination"),
                                     (raan, 0.0, 360.0, (18, 25), "RAAN"),
                                     (argp, 0.0, 360.0, (35, 42), "argument of perigee"),
                                     (ma, 0.0, 360.0, (44, 51), "mean anomaly")):
        if not (lo <= val <= hi):
            raise TLEError(f"{val} outside {lo:g}..{hi:g} degrees", 2, cols, label, nm)
    if n <= 0.0:
        raise TLEError(f"mean motion must be positive, got {n}", 2, (53, 63), "mean motion", nm)
    if n > 17.5:
        # 17.5 rev/day is a ~82-minute period: below Earth's surface for any real orbit.
        raise TLEError(f"mean motion {n} rev/day is faster than any orbit above the surface", 2,
                       (53, 63), "mean motion", nm)

    return TLE(name=name.strip() or f"SAT {format_satnum(satnum)}", line1=l1[:69], line2=l2[:69],
               satnum=satnum, classification=classification, intldesg=intldesg,
               epoch_year=epoch_year, epoch_days=epoch_days, ndot=ndot, nddot=nddot, bstar=bstar,
               ephemeris_type=ephemeris_type, element_number=element_number,
               inclination=inc, raan=raan, eccentricity=ecc, arg_perigee=argp, mean_anomaly=ma,
               mean_motion=n, rev_number=rev_number)


def parse_catalog(text: str, verify_checksum: bool = True, allow_trailing: bool = False):
    """Parse a file of 2-line or 3-line (named) element sets.

    Returns (tles, errors). A bad entry is reported and skipped rather than
    aborting the whole file. Blank lines and '#' comments are ignored; a
    Space-Track style '0 NAME' title line is accepted.
    """
    tles: list[TLE] = []
    errors: list[TLEError] = []
    lines = [ln.rstrip("\r\n") for ln in text.splitlines()]
    pending_name = ""
    i = 0
    while i < len(lines):
        raw = lines[i]
        s = raw.strip()
        if not s or s.startswith("#"):
            i += 1
            continue
        if raw.startswith("1 ") and i + 1 < len(lines) and lines[i + 1].startswith("2 "):
            try:
                tles.append(parse_tle(raw, lines[i + 1], pending_name, verify_checksum, allow_trailing))
            except TLEError as e:
                e.args = (f"input line {i + 1}: {e.args[0]}",)
                errors.append(e)
            pending_name = ""
            i += 2
            continue
        if raw.startswith("1 ") or raw.startswith("2 "):
            errors.append(TLEError(f"input line {i + 1}: line {raw[0]} of an element set without its partner",
                                   None, None, None, pending_name or None))
            pending_name = ""
            i += 1
            continue
        name = s[2:].strip() if s.startswith("0 ") else s
        if len(name) > 69:
            errors.append(TLEError(f"input line {i + 1}: not a TLE line and too long to be a name"))
            pending_name = ""
        else:
            pending_name = name
        i += 1
    return tles, errors
