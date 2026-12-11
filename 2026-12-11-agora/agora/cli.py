"""Command-line interface: ``python -m agora <command> ...``"""
from __future__ import annotations

import argparse
import json
import sys
from fractions import Fraction

from . import __version__
from .profile import Profile, ProfileError, load
from .result import fmt_num, jsonable


def _load(args) -> Profile:
    p = load(args.file, args.format)
    if getattr(args, "tiebreak", None):
        names = [x.strip() for x in args.tiebreak.split(",") if x.strip()]
        try:
            tb = [p.index(x) for x in names]
        except ProfileError as e:
            raise ProfileError(f"--tiebreak: {e}") from None
        if sorted(tb) != list(range(p.n)):
            raise ProfileError("--tiebreak must list every candidate exactly once")
        p.tiebreak = tb
    return p


def _warn_empty(p: Profile) -> None:
    if not any(b.weight and (b.ranking or (b.scores and any(b.scores))) for b in p.ballots):
        print("  warning: no ballot expresses any preference — every result below is a pure tie-break",
              file=sys.stderr)


def _print_json(obj) -> None:
    print(json.dumps(jsonable(obj), indent=2, ensure_ascii=False))


def pairwise_table(p: Profile) -> str:
    d = p.pairwise()
    C = p.candidates
    w = max(len(c) for c in C)
    widths = [max(6, len(c)) for c in C]
    lines = ["Pairwise matrix (row's voters preferring row over column; + = row wins, = = tie):",
             " " * (w + 2) + "  ".join(f"{c:>{widths[j]}}" for j, c in enumerate(C))]
    for i, c in enumerate(C):
        cells = []
        for j in range(p.n):
            if i == j:
                cells.append(f"{'-':>{widths[j]}}")
            else:
                mark = "+" if d[i][j] > d[j][i] else ("=" if d[i][j] == d[j][i] else " ")
                cells.append(f"{fmt_num(d[i][j]) + mark:>{widths[j]}}")
        lines.append(f"{c:<{w}}  " + "  ".join(cells))
    cw, cl = p.condorcet_winner(), p.condorcet_loser()
    lines.append(f"Condorcet winner: {C[cw] if cw is not None else 'none (majority cycle or tie)'}")
    lines.append(f"Condorcet loser:  {C[cl] if cl is not None else 'none'}")
    lines.append("Smith set:    {" + ", ".join(C[c] for c in p.smith_set()) + "}")
    lines.append("Schwartz set: {" + ", ".join(C[c] for c in p.schwartz_set()) + "}")
    return "\n".join(lines)


def cmd_methods(args) -> int:
    from .single import METHODS
    from .apportion import METHODS as AP
    print("Single-winner methods (agora count -m NAME):")
    for k, (_, label, fam) in METHODS.items():
        print(f"  {k:<18} {label:<22} [{fam}]")
    print("\nMulti-winner: agora stv --rule wigm|meek ; agora committee --rule av|sav|pav|seq-pav|phragmen")
    print("Criteria (agora audit): condorcet, condorcet-loser, majority, mutual-majority, smith, monotonicity,")
    print("  participation, later-no-harm, iia, isda, clones, manipulation")
    print("\nApportionment methods (agora apportion -m NAME):")
    for k, label in AP.items():
        print(f"  {k:<22} {label}")
    return 0


def cmd_count(args) -> int:
    from .single import METHODS, canonical, run_all
    p = _load(args)
    names = list(METHODS) if args.method == "all" else [m for m in args.method.split(",") if m.strip()]
    keys = list(dict.fromkeys(canonical(nm) for nm in names))     # validates, de-duplicates
    res = run_all(p, keys)
    if args.json:
        _print_json({"profile": p.summary(),
                     "results": {k: (r.to_dict() if not isinstance(r, str) else {"error": r}) for k, r in res.items()}})
        return 0
    print(f"{p.title or args.file}: {p.n} candidates, {fmt_num(p.total_weight())} voters ({p.kind} ballots)")
    _warn_empty(p)
    if len(res) == 1 or args.explain:
        for k, r in res.items():
            print(r if isinstance(r, str) else r.explain())
            print()
    else:
        w = max(len(METHODS[k][1]) for k in res)
        for k, r in res.items():
            if isinstance(r, str):
                print(f"  {METHODS[k][1]:<{w}}  error: {r}")
            else:
                tie = "  (tie-break)" if r.tiebreaks else ""
                print(f"  {METHODS[k][1]:<{w}}  {p.candidates[r.winner]}{tie}")
        winners = {r.winner for r in res.values() if not isinstance(r, str)}
        if len(winners) > 1:
            print(f"  -> {len(winners)} different winners across methods")
        cw = p.condorcet_winner()
        print(f"  Condorcet winner: {p.candidates[cw] if cw is not None else 'none'}; "
              f"Smith set {{{', '.join(p.candidates[c] for c in p.smith_set())}}}")
    return 0


def cmd_pairwise(args) -> int:
    p = _load(args)
    if args.json:
        cw, cl = p.condorcet_winner(), p.condorcet_loser()
        _print_json({"candidates": p.candidates, "matrix": p.pairwise(),
                     "condorcet_winner": p.candidates[cw] if cw is not None else None,
                     "condorcet_loser": p.candidates[cl] if cl is not None else None,
                     "smith": [p.candidates[c] for c in p.smith_set()],
                     "schwartz": [p.candidates[c] for c in p.schwartz_set()]})
        return 0
    print(pairwise_table(p))
    return 0


def cmd_stv(args) -> int:
    from .stv import stv_meek, stv_wigm
    p = _load(args)
    seats = args.seats or p.seats
    if not args.json:
        _warn_empty(p)
    r = (stv_meek if args.rule == "meek" else stv_wigm)(p, seats)
    if args.json:
        _print_json(r.to_dict())
    else:
        print(r.explain())
    return 0


def cmd_audit(args) -> int:
    from .audit import Auditor, format_findings
    p = _load(args)
    crits = [c.strip() for c in args.criteria.split(",")] if args.criteria else None
    a = Auditor(p, args.method, budget=args.budget)
    findings = a.audit(crits)
    if args.json:
        _print_json({"method": a.method_name, "winner": a.C[a.W], "winner_by_tiebreak": a.base_tie,
                     "evaluations": a.evals, "findings": [f.to_dict() for f in findings]})
    else:
        print(format_findings(a, findings))
    return 1 if args.fail_on_violation and any(f.status == "violated" for f in findings) else 0


def cmd_apportion(args) -> int:
    from . import apportion as ap
    with open(args.file, encoding="utf-8") as f:
        parties, votes = ap.parse_votes(f.read())
    thr = Fraction(args.threshold).limit_denominator(10 ** 6) if args.threshold else 0
    methods = list(ap.METHODS) if args.method == "all" else [args.method]
    out = {}
    for m in methods:
        try:
            a = ap.apportion(parties, votes, args.seats, m, thr)
        except ap.ApportionError as e:
            if len(methods) == 1:
                raise
            out[m] = {"error": str(e)}
            if not args.json:
                print(f"{m}: {e}\n")
            continue
        out[m] = a.to_dict()
        if not args.json:
            print(a.table())
            print()
        if args.alabama:
            lo, _, hi = args.alabama.partition(":")
            if not (lo.isdigit() and hi.isdigit()) or int(lo) >= int(hi):
                raise ap.ApportionError("--alabama expects FROM:TO house sizes, e.g. 10:60")
            found = ap.alabama_scan(parties, votes, m, int(lo), int(hi), thr)
            out[m]["alabama"] = found
            if not args.json:
                if found:
                    for f in found:
                        print(f"  ALABAMA PARADOX: growing the house {f['house']} -> {f['house_plus_1']} "
                              f"cuts {f['party']} from {f['seats']} to {f['seats_after']} seats")
                else:
                    print(f"  no Alabama paradox for house sizes {lo}..{hi}")
                print()
        if args.compare:
            with open(args.compare, encoding="utf-8") as f:
                p2, v2 = ap.parse_votes(f.read())
            if p2 != parties:
                raise ap.ApportionError("--compare file must list the same parties in the same order")
            found = ap.population_paradox(parties, votes, v2, args.seats, m, thr)
            out[m]["population_paradox"] = found
            if not args.json:
                for f in found:
                    print(f"  POPULATION PARADOX: {f['loser']} grew x{f['growth_loser']:.4f} but lost a seat "
                          f"({f['loser_seats'][0]}->{f['loser_seats'][1]}) while {f['gainer']} grew only "
                          f"x{f['growth_gainer']:.4f} and gained one")
                if not found:
                    print("  no population paradox between the two vote counts")
                print()
        if args.new_party:
            name, _, nv = args.new_party.rpartition(":")
            if not name or not nv.strip().isdigit():
                raise ap.ApportionError("--new-party expects NAME:VOTES")
            found = ap.new_states_paradox(parties, votes, args.seats, m, name.strip(), int(nv))
            out[m]["new_states_paradox"] = found
            if not args.json:
                if found:
                    ch = "; ".join(f"{x['party']} {x['before']}->{x['after']}" for x in found["changes"])
                    print(f"  NEW-STATES PARADOX: adding {found['new_party']} with its fair share of "
                          f"{found['added_seats']} new seat(s) shifts incumbents: {ch}")
                else:
                    print(f"  no new-states paradox when adding {name.strip()}")
                print()
    if args.json:
        _print_json(out)
    return 0


def cmd_committee(args) -> int:
    from .committee import RULES, check_axioms, committee
    p = _load(args)
    k = args.seats or p.seats
    rules = RULES if args.rule == "all" else [args.rule]
    out = []
    for rule in rules:
        r = committee(p, k, rule)
        ax = check_axioms(p, r.winners, k)
        out.append({"rule": rule, "label": r.method, "winners": [p.candidates[c] for c in r.winners],
                    "tiebreaks": r.tiebreaks, "notes": r.notes,
                    "axioms": {a: {"ok": v[0], "witness": v[1]} for a, v in ax.items() if a != "note"}})
        if not args.json:
            flags = "  ".join(f"{a} {'yes' if v[0] else 'NO'}" for a, v in ax.items() if a != "note")
            print(f"{r.method:<42} {', '.join(p.candidates[c] for c in r.winners):<28} {flags}")
            for a, v in ax.items():
                if a != "note" and not v[0]:
                    print(f"    {a} violated: {v[1]}")
                    break
            for t in r.tiebreaks:
                print(f"    tie-break: {t}")
    if args.json:
        _print_json(out)
    elif out and out[0]["notes"]:
        print(f"note: {out[0]['notes'][0]}")
    return 0


def _parse_cands(spec: str):
    from .spatial import Cand
    cands = []
    for part in spec.split(";"):
        part = part.strip()
        if not part:
            continue
        name, _, xy = part.partition("@")
        try:
            x, y = (float(v) for v in xy.split(","))
        except ValueError:
            raise ProfileError(f"bad candidate spec {part!r}; use NAME@X,Y;NAME@X,Y with 0<=X,Y<=1") from None
        cands.append(Cand(name.strip(), x, y))
    return cands


def cmd_yee(args) -> int:
    from .spatial import yee_png
    cands = _parse_cands(args.candidates)
    png, stats = yee_png(cands, args.method, res=args.res, sigma=args.sigma, voters=args.voters,
                         seed=args.seed, scale=args.scale)
    with open(args.output, "wb") as f:
        f.write(png)
    share = ", ".join(f"{k} {v:.1%}" for k, v in stats["area"].items())
    print(f"wrote {args.output} ({args.res * args.scale}px): area won — {share}; "
          f"{stats['tie_cells']:.1%} of cells tie-broken")
    return 0


def cmd_simulate(args) -> int:
    from .spatial import format_simulation, simulate
    methods = [m.strip() for m in args.methods.split(",")] if args.methods else None
    res = simulate(args.model, args.trials, args.voters, args.candidates, methods, args.seed)
    if args.json:
        _print_json(res)
    else:
        print(format_simulation(res))
    return 0


def cmd_report(args) -> int:
    from .report import build_report
    from .single import canonical
    p = _load(args)
    am = None if args.audit == "all" else ([] if args.audit == "none" else
                                          [canonical(m) for m in args.audit.split(",")])
    html = build_report(p, am, args.budget)
    with open(args.output, "w", encoding="utf-8") as f:
        f.write(html)
    print(f"wrote {args.output} ({len(html) // 1024} KB)")
    return 0


def cmd_serve(args) -> int:
    from .server import serve
    serve(args.host, args.port)
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="agora", description="Agora — a social-choice laboratory")
    ap.add_argument("--version", action="version", version=f"agora {__version__}")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def prof_args(sp):
        sp.add_argument("file", help="ballot file (.txt Agora format, .blt, .csv)")
        sp.add_argument("--format", choices=["text", "blt", "csv", "csv-score"], help="override format detection")
        sp.add_argument("--tiebreak", help="comma-separated candidate order used to break ties")
        sp.add_argument("--json", action="store_true", help="machine-readable output")

    sp = sub.add_parser("methods", help="list every method")
    sp.set_defaults(fn=cmd_methods)

    sp = sub.add_parser("count", help="count an election with one, several or all methods")
    prof_args(sp)
    sp.add_argument("-m", "--method", default="all", help="method name, comma list, or 'all' (default)")
    sp.add_argument("--explain", action="store_true", help="show round-by-round working for every method")
    sp.set_defaults(fn=cmd_count)

    sp = sub.add_parser("pairwise", help="pairwise matrix, Condorcet winner/loser, Smith and Schwartz sets")
    prof_args(sp)
    sp.set_defaults(fn=cmd_pairwise)

    sp = sub.add_parser("stv", help="multi-winner single transferable vote")
    prof_args(sp)
    sp.add_argument("--seats", type=int, help="seats to fill (default: from the file, else 1)")
    sp.add_argument("--rule", choices=["wigm", "meek"], default="wigm")
    sp.set_defaults(fn=cmd_stv)

    sp = sub.add_parser("audit", help="search for counterexamples to fairness criteria")
    prof_args(sp)
    sp.add_argument("-m", "--method", required=True)
    sp.add_argument("--criteria", help="comma list (default: all)")
    sp.add_argument("--budget", type=int, default=6000, help="max re-counts per audit (default 6000)")
    sp.add_argument("--fail-on-violation", action="store_true", help="exit 1 if any criterion is violated")
    sp.set_defaults(fn=cmd_audit)

    sp = sub.add_parser("apportion", help="allocate seats to parties")
    sp.add_argument("file", help="lines of 'Party: votes'")
    sp.add_argument("--seats", type=int, required=True)
    sp.add_argument("-m", "--method", default="dhondt", help="method name or 'all'")
    sp.add_argument("--threshold", type=float, default=0, help="electoral threshold as a fraction, e.g. 0.05")
    sp.add_argument("--alabama", metavar="FROM:TO", help="scan house sizes for the Alabama paradox")
    sp.add_argument("--compare", metavar="NEWVOTES", help="second vote file: check the population paradox")
    sp.add_argument("--new-party", metavar="NAME:VOTES", help="check the new-states paradox for an added party")
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(fn=cmd_apportion)

    sp = sub.add_parser("committee", help="approval-based committees with JR/PJR/EJR checks")
    prof_args(sp)
    sp.add_argument("--seats", type=int, help="committee size (default: from the file)")
    sp.add_argument("--rule", default="all", choices=["all", "av", "sav", "pav", "seq-pav", "phragmen"])
    sp.set_defaults(fn=cmd_committee)

    sp = sub.add_parser("yee", help="render a Yee diagram (spatial model) to PNG")
    sp.add_argument("-m", "--method", default="plurality")
    sp.add_argument("-c", "--candidates", default="A@0.3,0.62;B@0.5,0.42;C@0.72,0.6",
                    help="NAME@X,Y;NAME@X,Y in the unit square")
    sp.add_argument("-o", "--output", default="yee.png")
    sp.add_argument("--res", type=int, default=64, help="grid cells per side (4-256)")
    sp.add_argument("--scale", type=int, default=6, help="pixels per cell")
    sp.add_argument("--sigma", type=float, default=0.2, help="voter spread")
    sp.add_argument("--voters", type=int, default=120)
    sp.add_argument("--seed", type=int, default=1)
    sp.set_defaults(fn=cmd_yee)

    sp = sub.add_parser("simulate", help="Monte Carlo: Condorcet efficiency and voter satisfaction per method")
    sp.add_argument("--model", choices=["spatial", "impartial"], default="spatial")
    sp.add_argument("--trials", type=int, default=200)
    sp.add_argument("--voters", type=int, default=51)
    sp.add_argument("--candidates", type=int, default=4)
    sp.add_argument("--methods", help="comma list (default: all)")
    sp.add_argument("--seed", type=int, default=1)
    sp.add_argument("--json", action="store_true")
    sp.set_defaults(fn=cmd_simulate)

    sp = sub.add_parser("report", help="write a self-contained HTML report")
    prof_args(sp)
    sp.add_argument("-o", "--output", default="report.html")
    sp.add_argument("--audit", default="all", help="'all', 'none', or a comma list of methods to audit")
    sp.add_argument("--budget", type=int, default=1500, help="re-counts per criterion per method")
    sp.set_defaults(fn=cmd_report)

    sp = sub.add_parser("serve", help="start the web studio")
    sp.add_argument("--host", default="127.0.0.1")
    sp.add_argument("--port", type=int, default=8765)
    sp.set_defaults(fn=cmd_serve)
    return ap


def main(argv=None) -> int:
    from .single import MethodError
    from .apportion import ApportionError
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.fn(args)
    except (ProfileError, MethodError, ApportionError) as e:
        print(f"agora: error: {e}", file=sys.stderr)
        return 2
    except FileNotFoundError as e:
        print(f"agora: error: file not found: {e.filename}", file=sys.stderr)
        return 2
    except BrokenPipeError:  # pragma: no cover
        return 0
