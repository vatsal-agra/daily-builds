"""Command line interface:  python -m posterior <command> MODEL.py [options]"""
from __future__ import annotations

import argparse
import csv
import importlib.util
import math
import os
import sys

from . import api, diagnostics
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
