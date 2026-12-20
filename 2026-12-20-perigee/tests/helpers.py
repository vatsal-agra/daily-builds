import os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
from perigee.tle import checksum, parse_tle  # noqa: E402
from perigee.sgp4 import Satrec  # noqa: E402
from perigee.catalog import Catalog  # noqa: E402

ISS_L1 = "1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927"
ISS_L2 = "2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537"


def with_checksum(line):
    line = line[:68].ljust(68)
    return line + str(checksum(line))


def synth(satnum, inc, raan=100.0, ma=0.0, argp=0.0, n=15.2, ecc="0001000", epoch="20100.50000000",
          bstar=" 00000-0", name=None):
    l1 = with_checksum(f"1 {satnum:05d}U 20001A   {epoch}  .00000000  00000-0 {bstar} 0  999")
    l2 = with_checksum(f"2 {satnum:05d} {inc:8.4f} {raan:8.4f} {ecc} {argp:8.4f} {ma:8.4f} {n:11.8f}    1")
    return Satrec(parse_tle(l1, l2, name or f"SYN {satnum}"))


def sample_catalog():
    cat = Catalog()
    cat.load_file(os.path.join(ROOT, "data", "snapshot-2006-06.tle"))
    cat.load_file(os.path.join(ROOT, "data", "iss-2008.tle"))
    return cat
