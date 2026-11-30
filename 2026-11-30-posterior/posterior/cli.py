"""Command line interface:  python -m posterior <command> MODEL.py [options]"""
from __future__ import annotations

import argparse
import csv
import importlib.util
import math
import os
import sys

from . import api, diagnostics, importance, report
from .enumerate import enumerate_posterior
from .dists import DistError
from .runtime import Model, ModelError


def load_model(path: str) -> Model:
    if not os.path.isfile(path):
        raise ModelError(f"model file not found: {path}")
    spec = importlib.util.spec_from_file_location("user_model", path)
    mod = importlib.util.module_from_spec(spec)
    d = os.path.dirname(os.path.abspath(path))
    sys.path.insert(0, d)
    try:
        spec.loader.exec_module(mod)
    except Exception as e:  # user code
        raise ModelError(f"failed to import {path}: {type(e).__name__}: {e}") from e
    finally:
        sys.path.pop(0)
    if not callable(getattr(mod, "model", None)):
        raise ModelError(f"{path} must define a function `model(m, **data)`")
    data = getattr(mod, "DATA", {})
    if not isinstance(data, dict):
        raise ModelError("DATA must be a dict of keyword arguments for model()")
    return Model(mod.model, **data)


def _positive(name, v, allow_zero=False):
    if v < 0 or (v == 0 and not allow_zero):
        raise ModelError(f"--{name} must be {'>= 0' if allow_zero else '> 0'}, got {v}")


def cmd_run(args):
    model = load_model(args.model)
    _positive("chains", args.chains)
    _positive("samples", args.samples)
    _positive("warmup", args.warmup, True)
    kw = {}
    if args.method == "mh":
        kw["kernel"] = args.kernel
        kw["thin"] = args.thin
    chains = api.sample(model, args.method, chains=args.chains, samples=args.samples,
                        warmup=args.warmup, seed=args.seed, **kw)
    rows = diagnostics.summarize(chains)
    print(f"{args.method.upper()}  chains={args.chains} samples={args.samples} warmup={args.warmup} seed={args.seed}")
    print(diagnostics.format_table(rows))
    for c in chains:
        extra = f"step={c.info['step_size']:.3f} divergences={c.info['divergences']}" if args.method == "hmc" else ""
        print(f"  chain seed={c.seed}: accept={c.accept_rate:.2f} {extra}")
    for w in diagnostics.warnings(chains, rows):
        print("WARNING:", w)
    if args.csv:
        names = chains[0].names()
        with open(args.csv, "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["chain", "draw", "log_joint"] + names)
            for ci, c in enumerate(chains):
                for i in range(len(c)):
                    w.writerow([ci, i, c.log_joint[i]] + [c.series(n)[i] for n in names])
        print(f"wrote {args.csv}")
    return 0


def _sample_from_args(args, model):
    _positive("chains", args.chains)
    _positive("samples", args.samples)
    _positive("warmup", args.warmup, True)
    kw = {}
    if args.method == "mh":
        kw["kernel"] = args.kernel
    return api.sample(model, args.method, chains=args.chains, samples=args.samples,
                      warmup=args.warmup, seed=args.seed, **kw)


def cmd_enum(args):
    model = load_model(args.model)
    e = enumerate_posterior(model, max_executions=args.max_executions)
    print(f"exact enumeration: {len(e.executions)} executions, log evidence = {e.log_evidence:.6f}")
    for name in e.names():
        m = e.marginal(name)
        body = "  ".join(f"{k}: {v:.4f}" for k, v in m.items())
        print(f"  {name:<12} mean={e.mean(name):.4f}   {body}")
    return 0


def cmd_evidence(args):
    results = []
    for path in args.models:
        r = importance.importance_sample(load_model(path), n=args.n, seed=args.seed)
        results.append((path, r))
        print(f"{os.path.basename(path):<24} log evidence = {r.log_evidence:10.4f} ± {r.log_evidence_se:.4f}   "
              f"(importance ESS {r.ess:.0f} of {args.n})")
        if r.ess < 50:
            print("  WARNING: very few effective samples; the estimate is unreliable (prior far from posterior)")
    if len(results) == 2:
        lbf, se = importance.log_bayes_factor(results[0][1], results[1][1])
        print(f"log Bayes factor ({os.path.basename(results[0][0])} vs {os.path.basename(results[1][0])}) = "
              f"{lbf:.3f} ± {se:.3f}  ->  BF = {math.exp(min(lbf, 700)):.3g}")
    return 0


def cmd_predict(args):
    model = load_model(args.model)
    chains = _sample_from_args(args, model)
    rep, observed = importance.posterior_predictive(model, chains, n=args.draws, seed=args.seed)
    for label, stat in (("mean", lambda ys: sum(ys) / len(ys)),
                        ("max", max), ("min", min)):
        t_obs, t_rep, p = importance.predictive_check(rep, observed, stat)
        lo, hi = diagnostics.quantile(t_rep, 0.05), diagnostics.quantile(t_rep, 0.95)
        flag = "  <-- poorly captured" if p < 0.025 or p > 0.975 else ""
        print(f"{label:<5} observed={t_obs:9.4f}   replicated 90% = [{lo:.4f}, {hi:.4f}]   p = {p:.3f}{flag}")
    return 0


def cmd_report(args):
    model = load_model(args.model)
    chains = _sample_from_args(args, model)
    page = report.render(chains, title=f"Posterior report — {os.path.basename(args.model)}",
                         model_name=os.path.abspath(args.model) if args.abs else os.path.basename(args.model),
                         meta={"warmup": args.warmup, "seed": args.seed})
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(page)
    print(f"wrote {args.out} ({len(page) // 1024} KiB)")
    return 0


def build_parser():
    p = argparse.ArgumentParser(prog="posterior", description="Probabilistic programming + MCMC lab")
    p.add_argument("--debug", action="store_true", help="show tracebacks")
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="sample the posterior of a model file")
    r.add_argument("model")
    r.add_argument("--method", choices=["hmc", "mh"], default="hmc")
    r.add_argument("--chains", type=int, default=4)
    r.add_argument("--samples", type=int, default=1000)
    r.add_argument("--warmup", type=int, default=1000)
    r.add_argument("--seed", type=int, default=0)
    r.add_argument("--kernel", choices=["walk", "prior"], default="walk", help="MH proposal")
    r.add_argument("--thin", type=int, default=1)
    r.add_argument("--csv", help="write draws to CSV")
    r.set_defaults(fn=cmd_run)

    def add_sampling(sp):
        sp.add_argument("--method", choices=["hmc", "mh"], default="hmc")
        sp.add_argument("--chains", type=int, default=4)
        sp.add_argument("--samples", type=int, default=1000)
        sp.add_argument("--warmup", type=int, default=1000)
        sp.add_argument("--seed", type=int, default=0)
        sp.add_argument("--kernel", choices=["walk", "prior"], default="walk")

    e = sub.add_parser("enum", help="exact posterior of a finite discrete model by enumeration")
    e.add_argument("model")
    e.add_argument("--max-executions", type=int, default=200_000)
    e.set_defaults(fn=cmd_enum)
    v = sub.add_parser("evidence", help="estimate log marginal likelihood (1 model) or a Bayes factor (2 models)")
    v.add_argument("models", nargs="+")
    v.add_argument("-n", type=int, default=50_000)
    v.add_argument("--seed", type=int, default=0)
    v.set_defaults(fn=cmd_evidence)
    pr = sub.add_parser("predict", help="posterior predictive check")
    pr.add_argument("model")
    add_sampling(pr)
    pr.add_argument("--draws", type=int, default=500)
    pr.set_defaults(fn=cmd_predict)
    rp = sub.add_parser("report", help="write a self-contained HTML report")
    rp.add_argument("model")
    add_sampling(rp)
    rp.add_argument("--out", default="report.html")
    rp.add_argument("--abs", action="store_true", help="show absolute model path in the report")
    rp.set_defaults(fn=cmd_report)
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    try:
        return args.fn(args)
    except (ModelError, DistError) as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    except OSError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    except Exception as e:  # an exception raised by the user's model code
        if getattr(args, "debug", False):
            raise
        print(f"error: model raised {type(e).__name__}: {e}  (re-run with --debug for a traceback)",
              file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
