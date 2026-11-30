"""MCMC diagnostics and summaries (pure Python)."""
from __future__ import annotations

import math
import statistics

from .chain import Chain


def _clean(xs):
    return [x for x in xs if not math.isnan(x)]


def autocovariance(xs):
    """Biased (1/n) autocovariance for all lags, via direct sums (O(n * maxlag) with FFT-free cap)."""
    n = len(xs)
    mu = sum(xs) / n
    d = [x - mu for x in xs]
    maxlag = min(n - 1, 1000)
    return [sum(d[i] * d[i + k] for i in range(n - k)) / n for k in range(maxlag + 1)]


def _split(chain_vals):
    out = []
    for c in chain_vals:
        h = len(c) // 2
        if h >= 2:
            out.append(c[:h])
            out.append(c[h:2 * h])
    return out


def rhat(chains):
    """Split-R-hat (Gelman-Rubin on half-chains).  chains: list of lists of floats.
    Returns nan if fewer than 4 draws per chain."""
    parts = _split([_clean(c) for c in chains])
    if len(parts) < 2:
        return math.nan
    n = min(len(p) for p in parts)
    parts = [p[:n] for p in parts]
    means = [sum(p) / n for p in parts]
    W = sum(statistics.variance(p) for p in parts) / len(parts)
    B = n * statistics.variance(means)
    if W == 0:
        return 1.0 if B == 0 else math.inf
    var_plus = (n - 1) / n * W + B / n
    return math.sqrt(var_plus / W)


def ess(chains):
    """Effective sample size (Geyer initial monotone sequence on split chains, as in Stan/BDA3)."""
    parts = _split([_clean(c) for c in chains])
    if not parts:
        cs = [_clean(c) for c in chains if len(_clean(c)) > 3]
        parts = cs
        if not parts:
            return math.nan
    n = min(len(p) for p in parts)
    parts = [p[:n] for p in parts]
    m = len(parts)
    if n < 4:
        return math.nan
    means = [sum(p) / n for p in parts]
    cen = [[x - mu for x in p] for p, mu in zip(parts, means)]
    cache = {}

    def mean_acov(k):
        if k not in cache:
            cache[k] = sum(sum(d[i] * d[i + k] for i in range(n - k)) / n for d in cen) / m
        return cache[k]
    W = mean_acov(0) * n / (n - 1)
    B = n * statistics.variance(means) if m > 1 else 0.0
    var_plus = (n - 1) / n * W + B / n
    if var_plus < 1e-300 or (max(max(p) - min(p) for p in parts) == 0):
        return math.nan          # constant series: ESS undefined (stuck chain or fixed quantity)
    maxlag = min(n - 1, 1000)

    def rho_at(k):
        return 1.0 - (W - mean_acov(k) * n / (n - 1)) / var_plus
    # Geyer: sum pairs while positive, then make monotone (autocovariances computed lazily)
    tau, prev = -1.0, math.inf
    k = 0
    while k + 1 < maxlag:
        pair = rho_at(k) + rho_at(k + 1)
        if pair < 0:
            break
        pair = min(pair, prev)
        prev = pair
        tau += 2 * pair
        k += 2
    tau = max(tau, 1.0 / math.log10(m * n) if m * n > 10 else 1.0)
    # (lower bound keeps antithetic chains from reporting absurd ESS)
    return min(m * n / tau, m * n * math.log10(m * n)) if m * n > 10 else float(m * n)


def quantile(xs, q):
    s = sorted(xs)
    if not s:
        return math.nan
    pos = q * (len(s) - 1)
    lo = int(math.floor(pos))
    hi = min(lo + 1, len(s) - 1)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)


def hdi(xs, mass=0.94):
    """Narrowest interval containing `mass` of the draws."""
    s = sorted(xs)
    n = len(s)
    if n == 0:
        return (math.nan, math.nan)
    k = max(1, int(math.ceil(mass * n)))
    best = min(range(n - k + 1), key=lambda i: s[i + k - 1] - s[i])
    return (s[best], s[best + k - 1])


def summarize(chains, names=None):
    """List of dict rows: one per variable, pooled across chains."""
    if isinstance(chains, Chain):
        chains = [chains]
    if not chains:
        return []
    names = names or chains[0].names()
    rows = []
    for name in names:
        per = [c.series(name) for c in chains]
        pooled = _clean([x for s in per for x in s])
        if not pooled:
            continue
        mean = sum(pooled) / len(pooled)
        sd = statistics.stdev(pooled) if len(pooled) > 1 else 0.0
        e = ess(per)
        lo, hi = hdi(pooled)
        rows.append({
            "name": name, "mean": mean, "sd": sd,
            "q05": quantile(pooled, 0.05), "q50": quantile(pooled, 0.5), "q95": quantile(pooled, 0.95),
            "hdi_lo": lo, "hdi_hi": hi,
            "ess": e, "rhat": rhat(per),
            "mcse": sd / math.sqrt(e) if e and e > 0 and not math.isnan(e) else math.nan,
            "n": len(pooled),
        })
    return rows


def warnings(chains, rows=None):
    """Human-readable convergence warnings."""
    rows = rows if rows is not None else summarize(chains)
    out = []
    for r in rows:
        if not math.isnan(r["rhat"]) and r["rhat"] > 1.05:
            out.append(f"R-hat {r['rhat']:.3f} > 1.05 for {r['name']}: chains have not converged")
        if math.isnan(r["ess"]) and r["sd"] == 0:
            out.append(f"{r['name']} never changed across all draws (stuck chain or constant quantity)")
        elif not math.isnan(r["ess"]) and r["ess"] < 100:
            out.append(f"low ESS ({r['ess']:.0f}) for {r['name']}")
    for c in chains:
        if c.accept_rate < 0.05:
            out.append(f"chain seed {c.seed}: acceptance rate {c.accept_rate:.3f}: the chain barely moved")
        d = c.info.get("divergences")
        if d:
            out.append(f"chain seed {c.seed}: {d} divergent transitions (posterior geometry is hard; "
                       "try reparameterizing)")
    return out


def format_table(rows) -> str:
    if not rows:
        return "(no variables)"
    w = max(8, max(len(r["name"]) for r in rows))
    head = f"{'':<{w}} {'mean':>9} {'sd':>9} {'5%':>9} {'50%':>9} {'95%':>9} {'ess':>7} {'rhat':>6}"
    lines = [head]
    for r in rows:
        rh = "  n/a" if math.isnan(r["rhat"]) else f"{r['rhat']:.3f}"
        es = "   n/a" if math.isnan(r["ess"]) else f"{r['ess']:.0f}"
        lines.append(f"{r['name']:<{w}} {r['mean']:>9.4f} {r['sd']:>9.4f} {r['q05']:>9.4f} "
                     f"{r['q50']:>9.4f} {r['q95']:>9.4f} {es:>7} {rh:>6}")
    return "\n".join(lines)
