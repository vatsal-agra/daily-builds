"""High-level multi-chain runner."""
from __future__ import annotations

from .hmc import run_hmc
from .mh import run_mh
from .runtime import Model, ModelError


def sample(model: Model, method: str = "hmc", chains: int = 4, samples: int = 1000,
           warmup: int = 1000, seed: int = 0, **kw):
    """Run ``chains`` independent chains (seeds seed, seed+1, ...) and return a list of Chains."""
    if chains < 1:
        raise ModelError("chains must be >= 1")
    out = []
    for i in range(chains):
        s = seed + i
        if method == "hmc":
            out.append(run_hmc(model, samples, warmup=warmup, seed=s, **kw))
        elif method == "mh":
            out.append(run_mh(model, samples, warmup=warmup, seed=s, **kw))
        else:
            raise ModelError(f"unknown method {method!r} (hmc | mh)")
    return out
