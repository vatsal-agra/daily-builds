"""perigee command line."""

from __future__ import annotations

import argparse
import json
import os
import sys
import time

from .catalog import Catalog
from .frames import Observer, teme_to_ecef, ecef_to_geodetic, look_angles
from .passes import PassFinder, state
from .sgp4 import SGP4Error
from .timeutil import parse_time, format_jd, normalize_jd, jd_to_unix, datetime_to_jd
from .tle import TLEError

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_TLES = [os.path.join(HERE, "data", "snapshot-2006-06.tle"), os.path.join(HERE, "data", "iss-2008.tle")]


class CliError(Exception):
    pass


def _load(paths, strict=False) -> Catalog:
    cat = Catalog()
    for p in paths or DEFAULT_TLES:
        if p == "-":
            res = cat.load_text(sys.stdin.read())
        else:
            if not os.path.isfile(p):
                raise CliError(f"TLE file not found: {p}")
            res = cat.load_file(p)
        for e in res["errors"]:
            print(f"warning: {p}: {e}", file=sys.stderr)
        if strict and res["errors"]:
            raise CliError(f"{p}: {len(res['errors'])} invalid element set(s)")
    if len(cat) == 0:
        raise CliError("no valid element sets loaded")
    return cat


def _sat(cat, key):
    try:
        return cat.get(key)
    except KeyError as e:
        raise CliError(str(e.args[0])) from None


def _time(text):
    try:
        return parse_time(text)
    except ValueError as e:
        raise CliError(str(e)) from None


def _observer(args):
    if args.lat is None or args.lon is None:
        raise CliError("an observer is required: give --lat and --lon (degrees), optionally --alt (m)")
    try:
        return Observer(args.lat, args.lon, args.alt)
    except ValueError as e:
        raise CliError(str(e)) from None


def _start(args, sat):
    if args.start == "epoch":
        return sat.jdsatepoch, sat.jdsatepochF
    return _time(args.start)


def _table(rows, headers):
    widths = [max(len(str(h)), *(len(str(r[i])) for r in rows)) if rows else len(str(h))
              for i, h in enumerate(headers)]
    line = "  ".join(str(h).ljust(w) for h, w in zip(headers, widths))
    out = [line, "  ".join("-" * w for w in widths)]
    for r in rows:
        out.append("  ".join(str(c).rjust(w) if isinstance(c, (int, float)) or str(c)[:1] in "-0123456789"
                             else str(c).ljust(w) for c, w in zip(r, widths)))
    return "\n".join(out)


def _csvnum(key, v):
    if not isinstance(v, float):
        return str(v)
    if key == "unix":
        return f"{v:.3f}"
    if key in ("lat", "lon", "az", "el"):
        return f"{v:.6f}"
    return f"{v:.9f}".rstrip("0").rstrip(".") if "." in f"{v:.9f}" else f"{v:.9f}"


def cmd_info(args):
    cat = _load(args.tle)
    sats = [_sat(cat, args.sat)] if args.sat else list(cat)
    now = time.time()
    if args.json:
        print(json.dumps([cat.summary(s, now) for s in sats], indent=2))
        return
    rows = []
    for s in sats:
        d = cat.summary(s, now)
        rows.append((d["satnum"], d["name"][:24], d["orbit_class"], d["epoch_utc"][:16],
                     f"{d['period_min']:.1f}", f"{d['perigee_km']:.0f}", f"{d['apogee_km']:.0f}",
                     f"{d['inclination']:.2f}", "SDP4" if d["deep_space"] else "SGP4",
                     d["init_error"] or ""))
    print(_table(rows, ["catnr", "name", "class", "epoch (UTC)", "period", "perigee", "apogee",
                        "incl", "model", "status"]))


def cmd_validate(args):
    total_ok = total_bad = 0
    for p in args.files:
        if not os.path.isfile(p):
            raise CliError(f"file not found: {p}")
        from .tle import parse_catalog
        with open(p, encoding="ascii", errors="replace") as f:
            tles, errors = parse_catalog(f.read())
        total_ok += len(tles)
        total_bad += len(errors)
        print(f"{p}: {len(tles)} valid, {len(errors)} invalid")
        for e in errors:
            print(f"  {e}")
    if total_bad:
        sys.exit(1)


def cmd_propagate(args):
    cat = _load(args.tle)
    sat = _sat(cat, args.sat)
    jd0, fr0 = _start(args, sat)
    jd1, fr1 = _time(args.end) if args.end else normalize_jd(jd0, fr0 + args.minutes / 1440.0)
    span_s = ((jd1 - jd0) + (fr1 - fr0)) * 86400.0
    if span_s < 0:
        raise CliError("end time is before start time")
    if args.step <= 0:
        raise CliError("--step must be positive")
    n = int(span_s / args.step + 1e-6) + 1   # tolerate float round-off in the span
    if n > 200000:
        raise CliError(f"{n} output rows requested; increase --step or shorten the span (max 200000)")
    obs = _observer(args) if args.lat is not None else None
    rows = []
    err = None
    for k in range(n):
        jd, fr = normalize_jd(jd0, fr0 + k * args.step / 86400.0)
        try:
            r, v = sat.at(jd, fr)
        except SGP4Error as e:
            err = str(e)
            break
        re, ve = teme_to_ecef(r, v, jd, fr)
        lat, lon, alt = ecef_to_geodetic(re)
        row = {"utc": format_jd(jd, fr), "unix": round(jd_to_unix(jd, fr), 3),
               "tsince_min": round(sat.minutes_since_epoch(jd, fr), 6),
               "x": r[0], "y": r[1], "z": r[2], "vx": v[0], "vy": v[1], "vz": v[2],
               "ecef_x": re[0], "ecef_y": re[1], "ecef_z": re[2],
               "lat": lat, "lon": lon, "alt_km": alt}
        if obs:
            az, el, rng, rr = look_angles(obs, re, ve)
            row.update(az=az, el=el, range_km=rng, range_rate_km_s=rr)
        rows.append(row)
    if args.format == "json":
        print(json.dumps({"satnum": sat.satnum, "name": sat.name, "frame": "TEME (x..vz), WGS-84 (lat/lon)",
                          "rows": rows, "error": err}, indent=1))
    elif args.format == "csv":
        if rows:
            keys = list(rows[0].keys())
            print(",".join(keys))
            for r in rows:
                print(",".join(_csvnum(k, r[k]) for k in keys))
    else:
        tab = []
        for r in rows:
            base = [r["utc"], f"{r['lat']:8.3f}", f"{r['lon']:9.3f}", f"{r['alt_km']:9.2f}",
                    f"{r['x']:11.3f}", f"{r['y']:11.3f}", f"{r['z']:11.3f}"]
            if obs:
                base += [f"{r['az']:6.1f}", f"{r['el']:6.1f}", f"{r['range_km']:9.1f}"]
            tab.append(base)
        hdr = ["UTC", "lat", "lon", "alt km", "x km (TEME)", "y km", "z km"]
        if obs:
            hdr += ["az", "el", "range"]
        print(f"{sat.name} ({sat.satnum})")
        print(_table(tab, hdr))
    if err:
        print(f"stopped: {err}", file=sys.stderr)


def cmd_passes(args):
    cat = _load(args.tle)
    sat = _sat(cat, args.sat)
    obs = _observer(args)
    jd, fr = _start(args, sat)
    try:
        finder = PassFinder(sat, obs, args.min_el)
        passes = finder.find(jd, fr, args.days)
    except ValueError as e:
        raise CliError(str(e)) from None
    stopped = finder.stopped
    if args.visible_only:
        passes = [p for p in passes if p.visibility == "visible"]
    freq = args.freq * 1e6 if args.freq else None
    if args.json:
        print(json.dumps({"passes": [p.to_dict(freq) for p in passes], "stopped": stopped}, indent=1))
        return
    print(f"{sat.name} ({sat.satnum}) over {obs.lat:.4f}, {obs.lon:.4f}, {obs.alt_m:.0f} m — "
          f"{args.days:g} days from {format_jd(jd, fr, False)} UTC, mask {args.min_el:g}°")
    if stopped:
        print(f"note: {stopped}")
    if not passes:
        print("no passes found" + (" with naked-eye visibility" if args.visible_only else ""))
        return

    def same_day(ev, ref):
        u = ev.to_dict()["utc"]
        return u[11:] if u[:10] == ref.to_dict()["utc"][:10] else u[5:]   # add MM-DD when the date changes
    rows = []
    for p in passes:
        rows.append((p.aos.to_dict()["utc"] + ("*" if p.starts_in_progress else ""),
                     f"{p.aos.az:5.1f}", same_day(p.tca, p.aos), f"{p.tca.el:5.1f}", f"{p.tca.az:5.1f}",
                     same_day(p.los, p.aos) + ("*" if p.ends_truncated else ""), f"{p.los.az:5.1f}",
                     f"{p.duration_s / 60:5.1f}", p.visibility))
    print(_table(rows, ["rise (UTC)", "az", "culminate", "max el", "az", "set", "az", "min", "sky"]))
    if any(p.starts_in_progress or p.ends_truncated for p in passes):
        print("* pass is cut by the search window")
    if freq:
        print(f"\nDoppler for a {args.freq:g} MHz downlink (shift in Hz):")
        for p in passes:
            shifts = [t[4] for t in p.track]
            lo = min(shifts)
            hi = max(shifts)
            from .frames import doppler
            print(f"  {p.aos.to_dict()['utc']}: {doppler(freq, lo) - freq:+9.0f} Hz at rise "
                  f"-> {doppler(freq, hi) - freq:+9.0f} Hz at set")


def cmd_look(args):
    cat = _load(args.tle)
    obs = _observer(args)
    jd, fr = _time(args.time)
    rows = []
    for s in cat:
        try:
            st = state(s, jd, fr, obs)
        except SGP4Error as e:
            rows.append((s.satnum, s.name[:24], "", "", "", "", f"error {e.code}"))
            continue
        if args.above and st["el"] < 0:
            continue
        rows.append((s.satnum, s.name[:24], f"{st['az']:6.1f}", f"{st['el']:6.1f}", f"{st['range_km']:9.1f}",
                     f"{st['alt_km']:8.1f}", st["illumination"]))
    rows.sort(key=lambda r: -float(r[3]) if r[3] else 999)
    print(f"sky over {obs.lat:.4f}, {obs.lon:.4f} at {format_jd(jd, fr)} UTC")
    print(_table(rows, ["catnr", "name", "az", "el", "range km", "alt km", "light"]))


def cmd_conj(args):
    from .conjunction import screen
    cat = _load(args.tle)
    sat = _sat(cat, args.sat)
    jd, fr = _start(args, sat)
    try:
        found, report = screen(sat, list(cat), jd, fr, args.days, args.threshold)
    except ValueError as e:
        raise CliError(str(e)) from None
    if args.json:
        print(json.dumps({"conjunctions": [c.to_dict() for c in found], "report": report}, indent=1))
        return
    print(f"close approaches to {sat.name} ({sat.satnum}) within {args.threshold:g} km, "
          f"{args.days:g} days from {format_jd(jd, fr, False)} UTC")
    from .conjunction import primary_age_days
    age = primary_age_days(sat, jd, fr, args.days)
    if age > 30:
        print(f"warning: {sat.name}'s element set is {age:.0f} days from this window; results are not meaningful")
    n = {k: sum(1 for r in report if r["status"] == k) for k in ("screened", "filtered", "stale")}
    print(f"{n['screened']} objects screened, {n['filtered']} skipped by the apogee/perigee filter"
          + (f", {n['stale']} skipped as stale (epoch > 30 days from the window)" if n["stale"] else ""))
    for r in report:
        if r["status"] == "error":
            print(f"  ! {r['name']}: {r['detail']}")
    if not found:
        print("no close approaches found")
        return
    rows = [(c.to_dict()["tca_utc"], c.secondary[:24], f"{c.miss_km:9.3f}", f"{c.rel_speed_km_s:6.3f}",
             f"{c.radial_km:9.3f}", f"{c.in_track_km:9.3f}", f"{c.cross_track_km:9.3f}") for c in found]
    print(_table(rows, ["time of closest approach", "object", "miss km", "v km/s", "radial", "in-track",
                        "cross-track"]))
    best = min(found, key=lambda c: c.miss_km)
    print(f"closest approach: {best.secondary} at {best.to_dict()['tca_utc']} UTC, {best.miss_km:.3f} km")


def cmd_verify(args):
    from .verify import run_verification
    ok = run_verification(verbose=args.verbose)
    sys.exit(0 if ok else 1)


def cmd_serve(args):
    from .server import serve
    cat = _load(args.tle)

    def ready(httpd):
        print(f"Perigee mission control: http://{args.host}:{httpd.server_address[1]}/  "
              f"({len(cat)} satellites; Ctrl-C to stop)", flush=True)
    try:
        serve(cat, args.host, args.port, ready)
    except OSError as e:
        raise CliError(f"cannot listen on {args.host}:{args.port}: {e.strerror or e}") from None
    except KeyboardInterrupt:
        pass


def build_parser():
    p = argparse.ArgumentParser(prog="perigee", description="SGP4/SDP4 satellite tracker")
    sub = p.add_subparsers(dest="cmd", required=True)

    def tle_arg(sp):
        sp.add_argument("--tle", action="append", metavar="FILE",
                        help="TLE file (repeatable, '-' for stdin); default: bundled sample catalog")

    def obs_args(sp, required=False):
        sp.add_argument("--lat", type=float, help="observer geodetic latitude, deg (+N)")
        sp.add_argument("--lon", type=float, help="observer longitude, deg (+E)")
        sp.add_argument("--alt", type=float, default=0.0, help="observer altitude, m (default 0)")

    sp = sub.add_parser("info", help="list element sets and orbit summaries")
    tle_arg(sp)
    sp.add_argument("--sat", help="catalog number or name")
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(fn=cmd_info)

    sp = sub.add_parser("validate", help="check TLE files for format and checksum errors")
    sp.add_argument("files", nargs="+")
    sp.set_defaults(fn=cmd_validate)

    sp = sub.add_parser("propagate", help="ephemeris table / CSV / JSON")
    tle_arg(sp)
    obs_args(sp)
    sp.add_argument("--sat", required=True)
    sp.add_argument("--start", default="epoch", help="start time (ISO, now, now+1h, jd:..., or 'epoch')")
    sp.add_argument("--end", help="end time (default: start + --minutes)")
    sp.add_argument("--minutes", type=float, default=90.0)
    sp.add_argument("--step", type=float, default=60.0, help="seconds between rows")
    sp.add_argument("--format", choices=["table", "csv", "json"], default="table")
    sp.set_defaults(fn=cmd_propagate)

    sp = sub.add_parser("passes", help="predict passes over an observer")
    tle_arg(sp)
    obs_args(sp)
    sp.add_argument("--sat", required=True)
    sp.add_argument("--start", default="epoch", help="search start (ISO, now, 'epoch'); default epoch")
    sp.add_argument("--days", type=float, default=2.0)
    sp.add_argument("--min-el", type=float, default=10.0, dest="min_el", help="elevation mask, deg")
    sp.add_argument("--visible-only", action="store_true", help="only passes you can see by eye")
    sp.add_argument("--freq", type=float, help="downlink frequency in MHz for Doppler")
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(fn=cmd_passes)

    sp = sub.add_parser("look", help="where every satellite is in the observer's sky")
    tle_arg(sp)
    obs_args(sp)
    sp.add_argument("--time", default="now")
    sp.add_argument("--above", action="store_true", help="only satellites above the horizon")
    sp.set_defaults(fn=cmd_look)

    sp = sub.add_parser("conj", help="screen for close approaches (conjunctions) with the catalog")
    tle_arg(sp)
    sp.add_argument("--sat", required=True, help="primary object")
    sp.add_argument("--start", default="epoch", help="window start (ISO, now, 'epoch'); default epoch")
    sp.add_argument("--days", type=float, default=3.0)
    sp.add_argument("--threshold", type=float, default=25.0, help="report approaches closer than this, km")
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(fn=cmd_conj)

    sp = sub.add_parser("verify", help="run the official Vallado SGP4 verification set")
    sp.add_argument("--verbose", action="store_true")
    sp.set_defaults(fn=cmd_verify)

    sp = sub.add_parser("serve", help="start the mission-control web UI")
    tle_arg(sp)
    sp.add_argument("--host", default="127.0.0.1")
    sp.add_argument("--port", type=int, default=8642)
    sp.set_defaults(fn=cmd_serve)
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    try:
        args.fn(args)
    except CliError as e:
        print(f"perigee: error: {e}", file=sys.stderr)
        sys.exit(2)
    except TLEError as e:
        print(f"perigee: invalid TLE: {e}", file=sys.stderr)
        sys.exit(2)
    except BrokenPipeError:
        pass


if __name__ == "__main__":
    main()
