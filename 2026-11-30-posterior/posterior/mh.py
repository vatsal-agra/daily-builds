"""Single-site Metropolis-Hastings over program traces (Wingate et al. style).

Each step picks one latent site uniformly and proposes a new value for it:
  * continuous sites: Gaussian random walk in unconstrained space, per-site scale adapted
    during warmup (Robbins-Monro towards ~44% acceptance);
  * discrete sites (or kernel="prior"): a fresh draw from the site's prior.
The model is then re-executed, reusing every other stored value.  If the proposal changes
which sites exist (stochastic control flow), the acceptance ratio includes the standard
correction for the number of sites and for fresh / stale sites:

  log a = [log p(x') - log p(x)] + log|S| - log|S'|
          + [log q(x_s | x') - log q(x'_s | x)]       (prior kernel only; the walk is symmetric
          + sum_{stale} log p_site(x)  - sum_{fresh} log p_site(x')        in u-space, so its
          + [log|J(x')| - log|J(x)|]                  (walk kernel only)     Jacobian appears instead)
"""
from __future__ import annotations

import math
import random

from .chain import assemble
from .runtime import Model, ModelError

TARGET_ACCEPT = 0.44


def _log_accept(x, xp, s, fresh, kernel, fwd=None, back=None, ldj_old=0.0, ldj_new=0.0):
    S, Sp = set(x.latents), set(xp.latents)
    if s not in Sp:
        return -math.inf
    stale = (S - Sp) | (fresh & S)
    fresh_new = fresh & Sp
    la = xp.log_joint - x.log_joint
    la += math.log(len(S)) - math.log(len(Sp))
    la += sum(x.sites[n].logp for n in stale)
    la -= sum(xp.sites[n].logp for n in fresh_new)
    if kernel == "prior":
        la += back - fwd
    else:
        la += ldj_new - ldj_old
    return la


def run_mh(model: Model, n_samples: int, warmup: int = 500, thin: int = 1, seed: int = 0,
           kernel: str = "walk", init: dict | None = None, init_scale: float = 0.5):
    """Run one chain; returns a :class:`~posterior.chain.Chain`."""
    if kernel not in ("walk", "prior"):
        raise ModelError(f"unknown MH kernel {kernel!r} (use 'walk' or 'prior')")
    if n_samples < 1 or warmup < 0 or thin < 1:
        raise ModelError("need n_samples >= 1, warmup >= 0, thin >= 1")
    rng = random.Random(seed)
    if init is not None:
        x, _ = model.replay(rng, init)
        if x is None or not math.isfinite(x.log_joint):
            raise ModelError("initial values give a non-finite log probability")
    else:
        x = model.initial_trace(rng)
    if not x.latents:
        raise ModelError("model has no latent variables to infer")

    log_scale: dict = {}
    site_steps: dict = {}
    rows, dets, lps = [], [], []
    accepted = proposed = 0
    total = warmup + n_samples * thin
    for it in range(total):
        names = list(x.latents)
        s = names[rng.randrange(len(names))]
        site = x.sites[s]
        walk = kernel == "walk" and not site.dist.discrete
        ok = False
        xp = None
        if walk:
            sc = math.exp(log_scale.setdefault(s, math.log(init_scale)))
            u = site.dist.unconstrain(site.value)
            _, ldj_old = site.dist.constrain(u)
            u2 = u + sc * rng.gauss(0.0, 1.0)
            x2, ldj_new = site.dist.constrain(u2)
            vals = x.latent_values()
            vals[s] = x2
            xp, fresh = model.replay(rng, vals)
            if xp is not None and s not in fresh and math.isfinite(xp.log_joint):
                la = _log_accept(x, xp, s, fresh, "walk", ldj_old=ldj_old, ldj_new=ldj_new)
            else:
                la = -math.inf
        else:
            xp, fresh = model.replay(rng, x.latent_values(), resample={s})
            if xp is not None and s in xp.sites and math.isfinite(xp.log_joint):
                sp = xp.sites[s]
                la = _log_accept(x, xp, s, fresh, "prior", fwd=sp.logp, back=sp.dist.log_prob(site.value))
            else:
                la = -math.inf
        if math.log(rng.random() or 1e-300) < la:
            x, ok = xp, True
        if it >= warmup:
            proposed += 1
            accepted += ok
        elif walk:
            k = site_steps.get(s, 0) + 1
            site_steps[s] = k
            log_scale[s] += ((1.0 if ok else 0.0) - TARGET_ACCEPT) / (k + 5) ** 0.6
            log_scale[s] = max(-12.0, min(8.0, log_scale[s]))
        if it >= warmup and (it - warmup) % thin == thin - 1:
            rows.append(x.latent_values())
            dets.append(dict(x.deterministics))
            lps.append(x.log_joint)
    return assemble("mh", seed, rows, dets, lps, accepted / max(proposed, 1),
                    {"kernel": kernel, "warmup": warmup, "thin": thin,
                     "step_scales": {k: math.exp(v) for k, v in log_scale.items()}})
