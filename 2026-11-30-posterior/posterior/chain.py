"""Container for the draws of one chain."""
from __future__ import annotations

import math
from dataclasses import dataclass, field


@dataclass
class Chain:
    method: str
    seed: int
    samples: dict = field(default_factory=dict)         # latent name -> list[float] (nan if absent)
    deterministics: dict = field(default_factory=dict)  # name -> list[float]
    log_joint: list = field(default_factory=list)
    accept_rate: float = float("nan")
    info: dict = field(default_factory=dict)

    def __len__(self):
        return len(self.log_joint)

    def names(self):
        return list(self.samples) + list(self.deterministics)

    def series(self, name):
        if name in self.samples:
            return self.samples[name]
        if name in self.deterministics:
            return self.deterministics[name]
        raise KeyError(f"no such variable {name!r}; have {self.names()}")


def assemble(method, seed, rows, dets, log_joints, accept_rate, info=None) -> Chain:
    """Turn per-draw dicts into column lists, padding absent variables with NaN."""
    def cols(rs):
        names = []
        for r in rs:
            for k in r:
                if k not in names:
                    names.append(k)
        return {k: [r.get(k, math.nan) for r in rs] for k in names}
    return Chain(method=method, seed=seed, samples=cols(rows), deterministics=cols(dets),
                 log_joint=list(log_joints), accept_rate=accept_rate, info=info or {})
