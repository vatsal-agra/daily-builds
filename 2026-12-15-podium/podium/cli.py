"""The ``podium`` command-line interface."""

from __future__ import annotations

import argparse
import json
import math
import sys

from . import matches as M
from .base import RatingError
from .bt import BradleyTerry
from .elo import Elo
from .glicko2 import Glicko2
from .tournament import Tournament, TournamentError, load_players
from .trueskill import TrueSkill

SYSTEMS = ("elo", "glicko2", "trueskill", "bt")


class CLIError(Exception):
    pass


def positive(kind):
    def conv(text: str):
        try:
            v = kind(text)
        except ValueError:
            raise argparse.ArgumentTypeError(f"{text!r} is not a number") from None
        if not (v > 0) or (isinstance(v, float) and not math.isfinite(v)):
            raise argparse.ArgumentTypeError(f"{text!r} must be positive")
        return v
    return conv


def nonneg(text: str) -> float:
    try:
        v = float(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not a number") from None
    if not (v >= 0) or not math.isfinite(v):
        raise argparse.ArgumentTypeError(f"{text!r} must be >= 0")
    return v


def nonneg_int(text: str) -> int:
    try:
        v = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not an integer") from None
    if v < 0:
        raise argparse.ArgumentTypeError(f"{text!r} must be >= 0")
    return v


def probability(text: str) -> float:
    v = nonneg(text)
    if v >= 1:
        raise argparse.ArgumentTypeError(f"{text!r} must be in [0, 1)")
    return v


def add_system_options(p: argparse.ArgumentParser) -> None:
    g = p.add_argument_group("rating-system parameters")
    g.add_argument("--k", type=positive(float), default=24.0, help="Elo K-factor (24)")
    g.add_argument("--home", type=float, default=0.0,
                   help="home advantage in rating points for Elo/Glicko-2 (0)")
    g.add_argument("--tau", type=positive(float), default=0.5, help="Glicko-2 system constant tau (0.5)")
    g.add_argument("--beta", type=positive(float), default=None, help="TrueSkill beta (sigma/2)")
    g.add_argument("--draw", type=probability, default=0.10, help="TrueSkill draw probability (0.10)")
    g.add_argument("--dynamics", type=nonneg, default=None, help="TrueSkill dynamics tau (sigma/100)")
    g.add_argument("--prior", type=nonneg, default=1.0,
                   help="Bradley-Terry virtual win+loss vs a 1500 anchor (1; 0 = pure MLE)")


def make_system(name: str, args) -> object:
    if name == "elo":
        return Elo(k=args.k, home=args.home)
    if name == "glicko2":
        return Glicko2(tau=args.tau, home=args.home)
    if name == "trueskill":
        return TrueSkill(beta=args.beta, tau=args.dynamics, draw_probability=args.draw)
    if name == "bt":
        return BradleyTerry(prior=args.prior)
    raise CLIError(f"unknown system {name!r}")


def load_log(path: str) -> M.MatchLog:
    log = M.load(path)
    if not log.matches:
        raise CLIError(f"{path} contains no matches")
    return log


def fmt_table(headers: list[str], rows: list[list], align: str | None = None) -> str:
    cells = [[str(h) for h in headers]] + [[str(c) for c in r] for r in rows]
    widths = [max(len(r[i]) for r in cells) for i in range(len(headers))]
    align = align or ("l" + "r" * (len(headers) - 1))
    out = []
    for n, r in enumerate(cells):
        out.append("  ".join(c.ljust(w) if a == "l" else c.rjust(w)
                             for c, w, a in zip(r, widths, align)).rstrip())
        if n == 0:
            out.append("  ".join("-" * w for w in widths))
    return "\n".join(out)


def leaderboard_rows(sysname: str, system) -> tuple[list[str], list[list], str]:
    rows = system.leaderboard()
    if sysname == "elo":
        return (["#", "player", "rating", "games"],
                [[i + 1, r.name, f"{r.rating:.1f}", r.games] for i, r in enumerate(rows)], "rlrr")
    if sysname == "glicko2":
        return (["#", "player", "rating", "RD", "95% interval", "volatility", "games"],
                [[i + 1, r.name, f"{r.rating:.1f}", f"{r.extra['rd']:.1f}",
                  f"{r.rating - 1.96 * r.extra['rd']:.0f}..{r.rating + 1.96 * r.extra['rd']:.0f}",
                  f"{r.extra['volatility']:.4f}", r.games] for i, r in enumerate(rows)], "rlrrrrr")
    if sysname == "trueskill":
        return (["#", "player", "mu-3sigma", "mu", "sigma", "games"],
                [[i + 1, r.name, f"{r.rating:.2f}", f"{r.extra['mu']:.2f}",
                  f"{r.extra['sigma']:.2f}", r.games] for i, r in enumerate(rows)], "rlrrrr")
    return (["#", "player", "rating", "std.err", "score", "games"],
            [[i + 1, r.name, f"{r.rating:.1f}",
              "inf" if math.isinf(r.extra["se"]) else f"±{r.extra['se']:.1f}",
              f"{r.extra['wins']:g}", r.games] for i, r in enumerate(rows)], "rlrrrr")


def cmd_rate(args) -> int:
    log = load_log(args.file)
    systems = SYSTEMS if args.system == "all" else (args.system,)
    out_json = {}
    for name in systems:
        system = make_system(name, args)
        try:
            system.fit(log)
        except RatingError as e:
            if args.system == "all":
                print(f"[{name}] skipped: {e}\n", file=sys.stderr)
                continue
            raise
        headers, rows, align = leaderboard_rows(name, system)
        if args.top:
            rows = rows[:args.top]
        if args.json:
            out_json[name] = [dict(name=r.name, rating=r.rating, games=r.games, **r.extra)
                              for r in system.leaderboard()[: args.top or None]]
            continue
        print(f"== {name} ==  ({len(log.matches)} matches, {len(system.games)} players)")
        print(fmt_table(headers, rows, align))
        if name == "bt":
            print(f"(MM converged in {system.iterations} iterations)")
        print()
    if args.json:
        print(json.dumps(out_json, indent=2))
    return 0


def parse_side(text: str) -> tuple[str, ...]:
    names = tuple(x.strip() for x in text.split("+"))
    for n in names:
        if not M.NAME_RE.match(n):
            raise CLIError(f"invalid player name {n!r}")
    return names


def cmd_predict(args) -> int:
    log = load_log(args.file)
    a, b = parse_side(args.a), parse_side(args.b)
    for side in (a, b):
        if len(set(side)) != len(side):
            raise CLIError(f"player appears twice in {'+'.join(side)!r}")
    if set(a) & set(b):
        raise CLIError("a player cannot be on both sides")
    systems = SYSTEMS if args.system == "all" else (args.system,)
    rows = []
    for name in systems:
        system = make_system(name, args)
        if not system.supports_teams and (len(a) > 1 or len(b) > 1):
            rows.append([name, "-", "-", "-", "-", "teams need trueskill/elo"])
            continue
        try:
            system.fit(log)
        except RatingError as e:
            rows.append([name, "-", "-", "-", "-", "cannot rate this file: " + str(e).split(":", 1)[0]])
            continue
        unknown = [p for p in a + b if not system.known(p)]
        note = ("unrated: " + ", ".join(unknown)) if unknown else ""
        home = 0 if args.home_side == "a" else (1 if args.home_side == "b" else None)
        e = system.expected(a, b, home)
        if name == "trueskill":
            w, d, l = system.win_draw_probs(a, b)
            if home is not None:
                note = (note + "; " if note else "") + "no home model"
            rows.append([name, f"{e:.3f}", f"{w:.1%}", f"{d:.1%}", f"{l:.1%}", note])
        else:
            rows.append([name, f"{e:.3f}", "-", "-", "-", note])
    print(f"A = {'+'.join(a)}   B = {'+'.join(b)}")
    print(fmt_table(["system", "E[A score]", "P(A wins)", "P(draw)", "P(B wins)", "note"], rows, "lrrrrl"))
    print("E[score] = P(win) + P(draw)/2. Only TrueSkill models draws explicitly.")
    return 0


def cmd_quality(args) -> int:
    log = load_log(args.file)
    teams = [parse_side(t) for t in args.teams]
    flat = [p for t in teams for p in t]
    if len(set(flat)) != len(flat):
        raise CLIError("a player appears on more than one side")
    ts = make_system("trueskill", args)
    ts.fit(log)
    q = ts.quality(teams)
    print(f"match quality (TrueSkill draw-probability measure): {q:.3f}")
    if len(teams) == 2:
        w, d, l = ts.win_draw_probs(teams[0], teams[1])
        print(f"P({'+'.join(teams[0])} wins) = {w:.1%}   P(draw) = {d:.1%}   "
              f"P({'+'.join(teams[1])} wins) = {l:.1%}")
    return 0


# --- tournaments -------------------------------------------------------------------

def print_round(t: Tournament, k: int) -> None:
    rnd = t.rounds[k]
    print(f"Round {k + 1}")
    rows = []
    for b, g in enumerate(rnd["games"], 1):
        res = g["result"] or "…"
        rows.append([b, g["white"], res, g["black"]])
    print(fmt_table(["board", "white", "result", "black"], rows, "rlcl".replace("c", "l")))
    for bye in rnd.get("byes", []):
        pts = rnd.get("bye_points", t.data["bye_points"])
        print(f"bye: {bye} ({pts:g} pt{'s' if pts != 1 else ''})")
    if rnd.get("rematches"):
        print(f"warning: {rnd['rematches']} forced rematch(es) — no rematch-free pairing existed")
    if rnd.get("repeat_byes"):
        print("warning: a player received a second bye — no pairing without a rematch or repeat bye existed")


def print_standings(t: Tournament) -> None:
    rows = t.standings()
    if t.fmt == "knockout":
        print(fmt_table(["#", "player", "W", "L", "status", "seed rating"],
                        [[r.rank, r.name, r.wins, r.losses, r.note, f"{r.rating:.0f}"] for r in rows],
                        "rlrrlr"))
    else:
        print(fmt_table(["#", "player", "score", "W-D-L", "Buchholz", "S-B", "rating"],
                        [[r.rank, r.name, f"{r.score:g}", f"{r.wins}-{r.draws}-{r.losses}",
                          f"{r.buchholz:g}", f"{r.sonneborn:g}", f"{r.rating:.0f}"] for r in rows],
                        "rlrrrrr"))
    if t.is_finished():
        print(f"\nTournament complete — winner: {t.winner()}")


def cmd_tourney(args) -> int:
    if args.tcmd == "new":
        players = load_players(args.players)
        t = Tournament.create(players, args.format, args.rounds, args.name, args.bye_points)
        t.save(args.out)
        print(f"created {args.format} '{args.name}' with {len(players)} players, "
              f"{t.data['rounds_planned']} rounds -> {args.out}")
        if args.format == "swiss" and t.data["rounds_planned"] > len(players) // 2 + 1:
            print("note: a Swiss this long can paint itself into a corner; if a late round has no "
                  "legal pairing, a rematch is made and flagged")
        return 0
    t = Tournament.load(args.state)
    if args.tcmd == "pair":
        t.pair_next_round()
        t.save(args.state)
        print_round(t, len(t.rounds) - 1)
    elif args.tcmd == "result":
        g = t.record(args.a, args.b, args.result, args.round)
        t.save(args.state)
        print(f"recorded {g['white']} {g['result']} {g['black']}")
        if t.rounds and t.round_complete(t.rounds[-1]):
            if t.is_finished():
                print(f"tournament complete — winner: {t.winner()}")
            else:
                print(f"round {len(t.rounds)} complete; run 'pair' for the next round")
    elif args.tcmd == "show":
        if not t.rounds:
            print("no rounds paired yet")
        for k in range(len(t.rounds)):
            print_round(t, k)
            print()
    elif args.tcmd == "standings":
        print_standings(t)
    elif args.tcmd == "export":
        text = t.to_match_text()
        if args.out:
            with open(args.out, "w", encoding="utf-8") as fh:
                fh.write(text)
            print(f"wrote {args.out}")
        else:
            sys.stdout.write(text)
    elif args.tcmd == "play":
        import random
        rng = random.Random(args.seed)
        played = 0
        while not t.is_finished() and (args.rounds is None or played < args.rounds):
            if not t.rounds or t.round_complete(t.rounds[-1]):
                t.pair_next_round()
            t.simulate_round(rng, draw_rate=args.draw_rate)
            print_round(t, len(t.rounds) - 1)
            print()
            played += 1
        t.save(args.state)
        print_standings(t)
    return 0


# --- stretch: simulation, evaluation, tuning, reports, format study -------------------

def load_truth(path: str | None) -> dict[str, float] | None:
    if not path:
        return None
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
    except OSError as e:
        raise CLIError(f"cannot read {path}: {e.strerror}") from None
    except json.JSONDecodeError as e:
        raise CLIError(f"{path} is not valid JSON: {e}") from None
    if not isinstance(data, dict) or not data:
        raise CLIError(f"{path}: expected an object mapping player -> skill")
    out = {}
    for k, v in data.items():
        if isinstance(v, list) and v:
            v = v[-1]
        if not isinstance(v, (int, float)) or not math.isfinite(v):
            raise CLIError(f"{path}: skill for {k!r} is not a number")
        out[k] = float(v)
    return out


def cmd_simulate(args) -> int:
    from .simulate import simulate
    sim = simulate(players=args.players, periods=args.periods, games=args.games, seed=args.seed,
                   spread=args.spread, drift=args.drift, draw_rate=args.draw_rate, mode=args.mode,
                   field_size=args.field, matchmaking=args.matchmaking, newcomers=args.newcomers)
    text = f"# simulated: {args.players} players, {args.periods} periods, seed {args.seed}, mode {args.mode}\n"
    text += sim.log.to_text()
    with open(args.out, "w", encoding="utf-8") as fh:
        fh.write(text)
    msg = f"wrote {len(sim.log.matches)} matches to {args.out}"
    if args.truth:
        with open(args.truth, "w", encoding="utf-8") as fh:
            json.dump({p: [round(v, 2) for v in h] for p, h in sim.truth.items()}, fh, indent=1)
        msg += f" and true skills to {args.truth}"
    print(msg)
    return 0


def cmd_evaluate(args) -> int:
    from .evaluate import coin_score, evaluate
    log = load_log(args.file)
    truth = load_truth(args.truth)
    if args.burn_in >= len(log.periods()):
        raise CLIError(f"--burn-in {args.burn_in} leaves no periods to score "
                       f"(the file has {len(log.periods())})")
    rows = []
    for name in SYSTEMS:
        s = evaluate(log, lambda: make_system(name, args), name, args.burn_in, truth)
        if s.skipped:
            rows.append([name, "-", "-", "-", "-", 0, "skipped: " + s.skipped.split(": ", 1)[-1][:50]])
            continue
        rows.append([name, f"{s.log_loss:.4f}", f"{s.brier:.4f}", f"{s.accuracy:.1%}",
                     "-" if math.isnan(s.tau) else f"{s.tau:.3f}", s.n, ""])
    c = coin_score(log, args.burn_in)
    rows.append(["coin flip", f"{c.log_loss:.4f}", f"{c.brier:.4f}", "50.0%", "-", c.n, "baseline"])
    print(f"one-step-ahead evaluation of {args.file} "
          f"({len(log.periods())} periods, first {args.burn_in} unscored)")
    print(fmt_table(["system", "log loss", "Brier", "accuracy", "tau vs truth", "predictions", "note"],
                    rows, "lrrrrrl"))
    return 0


def cmd_tune(args) -> int:
    from .tune import GRIDS, tune
    log = load_log(args.file)
    systems = SYSTEMS if args.system == "all" else (args.system,)
    for name in systems:
        try:
            r = tune(log, name, holdout=args.holdout, burn_in=args.burn_in)
        except ValueError as e:
            if args.system == "all" and "rates individuals only" in str(e):
                print(f"[{name}] skipped: {e}\n")
                continue
            raise
        edge = [k for k, v in r.best.items() if k in GRIDS[name] and v in (GRIDS[name][k][0], GRIDS[name][k][-1])
                and len(GRIDS[name][k]) > 1]
        print(f"== {name} ==  ({r.evaluations} configurations evaluated)")
        print("  best: " + ", ".join(f"{k}={v:g}" for k, v in r.best.items()))
        print(f"  log loss on tuning periods : default {r.default_tune_loss:.4f} -> tuned {r.best_tune_loss:.4f}")
        verdict = "better" if r.best_holdout_loss < r.default_holdout_loss else "NOT better (overfit; keep defaults)"
        print(f"  log loss on holdout periods: default {r.default_holdout_loss:.4f} -> tuned "
              f"{r.best_holdout_loss:.4f}  [{verdict}]")
        if edge:
            print(f"  note: {', '.join(edge)} landed on the edge of the search grid")
        if r.holdout_games < 50:
            print(f"  caution: the holdout has only {r.holdout_games} predictions — too few to trust "
                  "either verdict")
        print()
    return 0


def cmd_report(args) -> int:
    from .report import build_report
    log = load_log(args.file)
    params = {"k": args.k, "home": args.home, "tau": args.tau, "beta": args.beta, "draw": args.draw,
              "dynamics": args.dynamics, "prior": args.prior}
    page = build_report(log, args.title, params, load_truth(args.truth), args.top)
    with open(args.out, "w", encoding="utf-8") as fh:
        fh.write(page)
    print(f"wrote {args.out} ({len(page) // 1024} KB)")
    return 0


def cmd_formats(args) -> int:
    from .formats import study
    res = study(players=args.players, trials=args.trials, seed=args.seed, spread=args.spread,
                seed_noise=args.seed_noise, draw_rate=args.draw_rate, swiss_rounds=args.swiss)
    print(f"{args.trials} simulated {args.players}-player events per format "
          f"(skill spread {args.spread:g}, seeding noise {args.seed_noise:g})")
    print(fmt_table(["format", "games", "P(best wins)", "P(top-3 wins)", "winner's true rank", "tau"],
                    [[r.label, f"{r.games:.0f}", f"{r.p_best:.1%} ±{1.96 * r.p_best_se:.1%}",
                      f"{r.p_top3:.1%}", f"{r.mean_rank:.2f}", f"{r.tau:.3f}"] for r in res], "lrrrrr"))
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="podium", description="Skill ratings and tournaments, from scratch.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""examples:
  podium rate examples/club.matches                    all four systems side by side
  podium predict examples/doubles.matches ana+bo cy+dee
  podium tourney new examples/players.txt -r 4 -o t.json && podium tourney pair t.json
  podium simulate -o sim.matches --truth truth.json && podium evaluate sim.matches --truth truth.json
  podium report sim.matches --truth truth.json -o report.html
  podium formats --players 16

match-file syntax: 'a > b' (a beat b), 'a = b' (tie), 'a > b = c > d' (race),
'a+b > c+d' (teams), '*a > b' (a at home), 'a 2-1 b' (score), '@ label' (new period)""")
    sub = p.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("rate", help="rate every player in a match file")
    r.add_argument("file")
    r.add_argument("--system", "-s", choices=SYSTEMS + ("all",), default="all")
    r.add_argument("--top", type=positive(int), default=None, help="show only the top N")
    r.add_argument("--json", action="store_true", help="machine-readable output")
    add_system_options(r)
    r.set_defaults(func=cmd_rate)

    pr = sub.add_parser("predict", help="predict a match between two sides (use + for teams)")
    pr.add_argument("file")
    pr.add_argument("a")
    pr.add_argument("b")
    pr.add_argument("--system", "-s", choices=SYSTEMS + ("all",), default="all")
    pr.add_argument("--home-side", choices=("a", "b"), default=None)
    add_system_options(pr)
    pr.set_defaults(func=cmd_predict)

    q = sub.add_parser("quality", help="TrueSkill match quality for two or more sides")
    q.add_argument("file")
    q.add_argument("teams", nargs="+")
    add_system_options(q)
    q.set_defaults(func=cmd_quality)

    t = sub.add_parser("tourney", help="run a Swiss / round-robin / knockout tournament")
    tsub = t.add_subparsers(dest="tcmd", required=True)
    tn = tsub.add_parser("new", help="create a tournament from a players file ('name [rating]' lines)")
    tn.add_argument("players")
    tn.add_argument("--format", "-f", choices=("swiss", "roundrobin", "knockout"), default="swiss")
    tn.add_argument("--rounds", "-r", type=positive(int), default=None)
    tn.add_argument("--name", default="Tournament")
    tn.add_argument("--bye-points", type=nonneg, default=None,
                    help="points for a Swiss bye: 0, 0.5 or 1 (default 1)")
    tn.add_argument("--out", "-o", required=True, help="tournament state file (JSON)")
    for name, helptext in (("pair", "pair the next round"), ("show", "show all rounds"),
                           ("standings", "current standings with tiebreaks")):
        sp = tsub.add_parser(name, help=helptext)
        sp.add_argument("state")
    tr = tsub.add_parser("result", help="record a result: STATE A RESULT B, e.g. t.json ann 1-0 bob")
    tr.add_argument("state")
    tr.add_argument("a")
    tr.add_argument("result")
    tr.add_argument("b")
    tr.add_argument("--round", type=positive(int), default=None, help="correct an earlier round")
    te = tsub.add_parser("export", help="export finished games as a match file")
    te.add_argument("state")
    te.add_argument("--out", "-o")
    tp = tsub.add_parser("play", help="simulate results from seeding ratings (for demos/what-ifs)")
    tp.add_argument("state")
    tp.add_argument("--seed", type=int, default=0)
    tp.add_argument("--rounds", type=positive(int), default=None, help="simulate at most N rounds")
    tp.add_argument("--draw-rate", type=probability, default=0.2)
    t.set_defaults(func=cmd_tourney)

    sm = sub.add_parser("simulate", help="generate a synthetic league with known true skills")
    sm.add_argument("--out", "-o", required=True)
    sm.add_argument("--truth", help="also write true skills (JSON) here")
    sm.add_argument("--players", type=positive(int), default=30)
    sm.add_argument("--periods", type=positive(int), default=20)
    sm.add_argument("--games", type=positive(int), default=40, help="matches per period")
    sm.add_argument("--seed", type=int, default=0)
    sm.add_argument("--spread", type=nonneg, default=200.0, help="SD of true skill (Elo points)")
    sm.add_argument("--drift", type=nonneg, default=15.0, help="per-period skill random walk SD")
    sm.add_argument("--draw-rate", type=probability, default=0.15)
    sm.add_argument("--mode", choices=("pairs", "ffa"), default="pairs")
    sm.add_argument("--field", type=positive(int), default=6, help="players per FFA race")
    sm.add_argument("--matchmaking", type=nonneg, default=0.5, help="share of skill-matched games (0..1)")
    sm.add_argument("--newcomers", type=nonneg_int, default=0, help="new players joining each period")
    sm.set_defaults(func=cmd_simulate)

    ev = sub.add_parser("evaluate", help="score every system's one-step-ahead predictions")
    ev.add_argument("file")
    ev.add_argument("--truth", help="true skills JSON (from 'simulate --truth') for rank correlation")
    ev.add_argument("--burn-in", type=nonneg_int, default=1, help="unscored warm-up periods (1)")
    add_system_options(ev)
    ev.set_defaults(func=cmd_evaluate)

    tu = sub.add_parser("tune", help="search hyper-parameters minimising out-of-sample log loss")
    tu.add_argument("file")
    tu.add_argument("--system", "-s", choices=SYSTEMS + ("all",), default="all")
    tu.add_argument("--holdout", type=probability, default=0.3, help="final share of periods held out (0.3)")
    tu.add_argument("--burn-in", type=nonneg_int, default=1)
    tu.set_defaults(func=cmd_tune)

    rp = sub.add_parser("report", help="write a self-contained HTML report")
    rp.add_argument("file")
    rp.add_argument("--out", "-o", required=True)
    rp.add_argument("--title", default="Podium report")
    rp.add_argument("--truth")
    rp.add_argument("--top", type=positive(int), default=20)
    add_system_options(rp)
    rp.set_defaults(func=cmd_report)

    fm = sub.add_parser("formats", help="Monte Carlo: which tournament format finds the best player?")
    fm.add_argument("--players", type=positive(int), default=16)
    fm.add_argument("--trials", type=positive(int), default=200)
    fm.add_argument("--seed", type=int, default=0)
    fm.add_argument("--spread", type=positive(float), default=200.0)
    fm.add_argument("--seed-noise", type=nonneg, default=100.0, help="SD of seeding-rating error")
    fm.add_argument("--draw-rate", type=probability, default=0.2)
    fm.add_argument("--swiss", type=positive(int), nargs="+", default=None, help="Swiss round counts to try")
    fm.set_defaults(func=cmd_formats)
    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except (CLIError, M.MatchFormatError, RatingError, TournamentError, ValueError) as e:
        print(f"podium: error: {e}", file=sys.stderr)
        return 2
    except BrokenPipeError:
        return 0


if __name__ == "__main__":
    sys.exit(main())
