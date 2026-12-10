"""Command-line interface: python3 -m chorale <command> ..."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import __version__
from .export import to_midi, to_musicxml
from .harmonize import HarmonizeError, harmonize, melody_issues
from .notation import NotationError, format_piece, parse
from .rules import RULES, check, summary
from .score import render


def _read(path: str) -> str:
    if path == "-":
        return sys.stdin.read()
    p = Path(path)
    if not p.exists():
        raise SystemExit(f"chorale: no such file: {path}")
    if p.is_dir():
        raise SystemExit(f"chorale: {path} is a directory, expected a text file")
    try:
        return p.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        raise SystemExit(f"chorale: {path} is not a UTF-8 text file") from None


def _write_outputs(args, piece, violations=()):
    if getattr(args, "svg", None):
        Path(args.svg).write_text(render(piece, violations), encoding="utf-8")
        print(f"wrote {args.svg}", file=sys.stderr)
    if getattr(args, "midi", None):
        Path(args.midi).write_bytes(to_midi(piece))
        print(f"wrote {args.midi}", file=sys.stderr)
    if getattr(args, "xml", None):
        Path(args.xml).write_text(to_musicxml(piece), encoding="utf-8")
        print(f"wrote {args.xml}", file=sys.stderr)
    if getattr(args, "out", None):
        Path(args.out).write_text(format_piece(piece), encoding="utf-8")
        print(f"wrote {args.out}", file=sys.stderr)


def _print_report(piece, vs, chords):
    print(f"{piece.title} — {piece.key.name()}, {piece.meter[0]}/{piece.meter[1]}, {len(piece)} chords")
    print("analysis: " + " ".join(c.numeral if c else "?" for c in chords))
    s = summary(vs)
    if not vs:
        print("no voice-leading problems found ✓")
    for v in vs:
        print("  " + str(v))
    print(f"errors: {s['errors']}  warnings: {s['warnings']}  score: {s['score']}/100")


def cmd_harmonize(args) -> int:
    piece = parse(_read(args.file))
    if "S" not in piece.voices:
        raise SystemExit("chorale: harmonize needs a melody (an S: line)")
    results = harmonize(piece, chromatic=args.chromatic, beam=args.beam, k=args.k)
    payload = []
    for n, r in enumerate(results):
        vs, chords = check(r.piece)
        if args.json:
            payload.append({"cost": r.cost, "romans": r.piece.romans, "satb": format_piece(r.piece),
                            "violations": [v.to_dict() for v in vs if v not in melody_issues(vs)],
                            "melody_issues": [v.to_dict() for v in melody_issues(vs)],
                            "summary": summary([v for v in vs if v not in melody_issues(vs)]),
                            **({"explain": r.explain()} if args.explain else {})})
            continue
        if len(results) > 1:
            print(f"=== alternative {n + 1} (cost {r.cost}) ===")
        print(format_piece(r.piece), end="")
        own = melody_issues(vs)
        rest = [v for v in vs if v not in own]
        print(f"# cost {r.cost}; checker: {summary(rest)}")
        for v in rest:
            print("#  " + str(v))
        for v in own:
            print("#  (in the given melody) " + str(v))
        if args.explain:
            print("# per-chord cost breakdown:")
            for row in r.explain():
                parts = ", ".join(f"{k} {v:+g}" for k, v in row["parts"].items())
                print(f"#  {row['index'] + 1:>3} {row['chord']:<8} {' '.join(row['notes']):<16} "
                      f"{row['step_cost']:>6.2f}  {parts}")
    if args.json:
        print(json.dumps(payload, indent=2))
    if results:
        best = results[0]
        _write_outputs(args, best.piece, check(best.piece)[0] if args.mark else ())
    return 0


def cmd_check(args) -> int:
    piece = parse(_read(args.file))
    if not all(v in piece.voices for v in "SATB"):
        raise SystemExit("chorale: check needs a four-part file with S:, A:, T: and B: lines")
    vs, chords = check(piece)
    if piece.romans is None:
        piece.romans = [c.numeral if c else "?" for c in chords]
    if args.json:
        print(json.dumps({"analysis": [c.numeral if c else None for c in chords],
                          "violations": [v.to_dict() for v in vs], "summary": summary(vs)}, indent=2))
    else:
        _print_report(piece, vs, chords)
    _write_outputs(args, piece, vs)
    return 1 if summary(vs)["errors"] else 0


def cmd_render(args) -> int:
    piece = parse(_read(args.file))
    if all(v in piece.voices for v in "SATB") and piece.romans is None:
        _, chords = check(piece)
        piece.romans = [c.numeral if c else "?" for c in chords]
    _write_outputs(args, piece)
    return 0


def cmd_figured(args) -> int:
    from .figured import FiguredError, realize
    piece = parse(_read(args.file), kind="figured")
    try:
        out = realize(piece, beam=args.beam)
    except FiguredError as e:
        print(f"chorale: {e}", file=sys.stderr)
        return 2
    vs, _ = check(out)
    print(format_piece(out), end="")
    print(f"# checker: {summary(vs)}")
    for v in vs:
        print("#  " + str(v))
    _write_outputs(args, out, vs if args.mark else ())
    return 0


def cmd_counterpoint(args) -> int:
    from .counterpoint import CounterpointError, check_species, solve_piece
    piece = parse(_read(args.file), kind="cf")
    above = not args.below
    try:
        if "CP" in piece.voices:
            vs = check_species(piece.voices["CF"], piece.voices["CP"], piece.key, above)
            print(f"{piece.title}: first-species counterpoint {'above' if above else 'below'} the cantus")
            for v in vs:
                print("  " + str(v))
            print(f"errors: {len(vs)}" + ("  ✓ strict Fux style" if not vs else ""))
            if not above:
                piece.voices = {"CF": piece.voices["CF"], "CP": piece.voices["CP"]}
            _write_outputs(args, piece, vs if args.svg else ())
            return 1 if vs else 0
        out = solve_piece(piece, above)
    except CounterpointError as e:
        print(f"chorale: {e}", file=sys.stderr)
        return 2
    vs = check_species(out.voices["CF"], out.voices["CP"], out.key, above)
    print(f"title: {out.title}\nkey: {out.key.name()}\nmeter: {out.meter[0]}/{out.meter[1]}")
    from .notation import format_voice
    for v in out.voices:
        print(f"{v}: " + format_voice(out.voices[v], out.durations, out.fermatas, out.bar_starts))
    print(f"# species check: {len(vs)} errors")
    _write_outputs(args, out)
    return 0


def cmd_serve(args) -> int:
    from .server import serve
    serve(args.host, args.port)
    return 0


def cmd_rules(args) -> int:
    from .counterpoint import SPECIES_RULES
    print("Four-part (SATB) rules:")
    for rid, (sev, desc) in RULES.items():
        print(f"  {rid:<20} {sev:<8} {desc}")
    print("First-species counterpoint rules:")
    for rid, desc in SPECIES_RULES.items():
        print(f"  {rid:<20} {'error':<8} {desc}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="chorale", description="Four-part harmony engine: harmonize melodies, "
                                 "grade SATB voice leading, realize figured bass, write counterpoint.")
    ap.add_argument("--version", action="version", version=f"chorale {__version__}")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def outputs(p):
        p.add_argument("--svg", help="write an engraved score (SVG)")
        p.add_argument("--midi", help="write a Standard MIDI File")
        p.add_argument("--xml", help="write MusicXML")
        p.add_argument("--out", help="write the result in Chorale's SATB text format")

    h = sub.add_parser("harmonize", help="write alto, tenor and bass under a melody")
    h.add_argument("file", help="melody file ('-' for stdin)")
    h.add_argument("--chromatic", action="store_true", help="allow secondary dominants (V/V, V7/vi, ...)")
    h.add_argument("-k", type=int, default=1, help="number of distinct alternatives (default 1)")
    h.add_argument("--beam", type=int, default=120, help="beam width of the search (default 120)")
    h.add_argument("--explain", action="store_true", help="print the per-chord cost breakdown")
    h.add_argument("--mark", action="store_true", help="draw checker findings on the SVG")
    h.add_argument("--json", action="store_true", help="machine-readable output")
    outputs(h)
    h.set_defaults(func=cmd_harmonize)

    c = sub.add_parser("check", help="analyse and grade a four-part harmonization")
    c.add_argument("file")
    c.add_argument("--json", action="store_true")
    outputs(c)
    c.set_defaults(func=cmd_check)

    r = sub.add_parser("render", help="engrave/export any Chorale file without changing it")
    r.add_argument("file")
    outputs(r)
    r.set_defaults(func=cmd_render)

    f = sub.add_parser("figured", help="realize a figured bass in four parts")
    f.add_argument("file", help="file with a B: line, figures in parentheses: C3 A2(6) G2(7)")
    f.add_argument("--beam", type=int, default=160)
    f.add_argument("--mark", action="store_true", help="draw checker findings on the SVG")
    outputs(f)
    f.set_defaults(func=cmd_figured)

    cp = sub.add_parser("counterpoint", help="write (CF only) or check (CF + CP) first-species counterpoint")
    cp.add_argument("file", help="file with a CF: line (and optionally a CP: line to check)")
    cp.add_argument("--below", action="store_true", help="counterpoint below the cantus (default above)")
    outputs(cp)
    cp.set_defaults(func=cmd_counterpoint)

    sv = sub.add_parser("serve", help="start the local web studio")
    sv.add_argument("--host", default="127.0.0.1")
    sv.add_argument("--port", type=int, default=8765)
    sv.set_defaults(func=cmd_serve)

    ru = sub.add_parser("rules", help="list every voice-leading rule the checker knows")
    ru.set_defaults(func=cmd_rules)
    return ap


def main(argv=None) -> int:
    ap = build_parser()
    args = ap.parse_args(argv)
    if not 1 <= getattr(args, "k", 1) <= 20 or not 1 <= getattr(args, "beam", 1) <= 5000:
        ap.error("-k must be 1..20 and --beam 1..5000")
    try:
        return args.func(args)
    except (NotationError, HarmonizeError) as e:
        print(f"chorale: {e}", file=sys.stderr)
        return 2
    except BrokenPipeError:
        return 0
    except OSError as e:
        print(f"chorale: cannot write output: {e.strerror}: {e.filename}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
