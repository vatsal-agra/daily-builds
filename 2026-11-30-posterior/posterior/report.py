"""Self-contained HTML report (inline SVG, no external assets)."""
from __future__ import annotations

import html
import math

from . import diagnostics

PALETTE = ["#2f6fed", "#e8590c", "#12a37f", "#a855f7", "#d6336c", "#8a8f98"]
MAX_CARDS = 30


def _fmt(x, d=3):
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "–"
    if abs(x) >= 1e5 or (x != 0 and abs(x) < 1e-3):
        return f"{x:.2e}"
    return f"{x:.{d}f}"


def _ticks(lo, hi):
    return [lo, (lo + hi) / 2, hi]


def trace_svg(series_per_chain, w=520, h=150):
    pad_l, pad_r, pad_t, pad_b = 46, 8, 8, 18
    allv = [v for s in series_per_chain for v in s if not math.isnan(v)]
    if not allv:
        return ""
    lo, hi = min(allv), max(allv)
    if hi == lo:
        lo, hi = lo - 1, hi + 1
    n = max(len(s) for s in series_per_chain)
    iw, ih = w - pad_l - pad_r, h - pad_t - pad_b
    x = lambda i: pad_l + iw * i / max(n - 1, 1)
    y = lambda v: pad_t + ih * (1 - (v - lo) / (hi - lo))
    parts = [f'<svg viewBox="0 0 {w} {h}" role="img" aria-label="trace plot">']
    for t in _ticks(lo, hi):
        parts.append(f'<line class="grid" x1="{pad_l}" x2="{w - pad_r}" y1="{y(t):.1f}" y2="{y(t):.1f}"/>'
                     f'<text class="tick" x="{pad_l - 5}" y="{y(t) + 3:.1f}" text-anchor="end">{_fmt(t, 2)}</text>')
    step = max(1, n // 500)
    for ci, s in enumerate(series_per_chain):
        pts = " ".join(f"{x(i):.1f},{y(s[i]):.1f}" for i in range(0, len(s), step) if not math.isnan(s[i]))
        parts.append(f'<polyline fill="none" stroke="{PALETTE[ci % len(PALETTE)]}" stroke-width="1" '
                     f'stroke-opacity=".8" points="{pts}"/>')
    parts.append(f'<text class="tick" x="{pad_l}" y="{h - 4}">draw 0</text>'
                 f'<text class="tick" x="{w - pad_r}" y="{h - 4}" text-anchor="end">{n}</text></svg>')
    return "".join(parts)


def hist_svg(pooled, w=260, h=150, bins=30):
    pad_l, pad_r, pad_t, pad_b = 8, 8, 8, 28
    lo, hi = min(pooled), max(pooled)
    distinct = sorted(set(pooled))
    if len(distinct) <= 12:  # discrete-looking: one bar per value
        counts = [pooled.count(v) for v in distinct]
        edges = distinct
        labels = distinct
        nb = len(distinct)
    else:
        if hi == lo:
            hi = lo + 1
        nb = bins
        counts = [0] * nb
        for v in pooled:
            counts[min(nb - 1, int((v - lo) / (hi - lo) * nb))] += 1
        edges = [lo + (hi - lo) * i / nb for i in range(nb + 1)]
        labels = None
    mx = max(counts)
    iw, ih = w - pad_l - pad_r, h - pad_t - pad_b
    bw = iw / nb
    parts = [f'<svg viewBox="0 0 {w} {h}" role="img" aria-label="histogram">']
    for i, c in enumerate(counts):
        bh = ih * c / mx
        parts.append(f'<rect class="bar" x="{pad_l + i * bw + 0.5:.1f}" y="{pad_t + ih - bh:.1f}" '
                     f'width="{max(bw - 1, 1):.1f}" height="{bh:.1f}" rx="1.5"/>')
    if labels:
        for i, v in enumerate(labels[:12]):
            parts.append(f'<text class="tick" x="{pad_l + (i + .5) * bw:.1f}" y="{h - 14}" text-anchor="middle">{_fmt(v, 0) if float(v).is_integer() else _fmt(v, 2)}</text>')
    else:
        parts.append(f'<text class="tick" x="{pad_l}" y="{h - 14}">{_fmt(lo, 2)}</text>'
                     f'<text class="tick" x="{w - pad_r}" y="{h - 14}" text-anchor="end">{_fmt(hi, 2)}</text>')
    parts.append("</svg>")
    return "".join(parts)


def acf_svg(series, w=260, h=150, maxlag=40):
    xs = [v for v in series if not math.isnan(v)]
    n = len(xs)
    if n < 10:
        return ""
    mu = sum(xs) / n
    d = [v - mu for v in xs]
    c0 = sum(v * v for v in d) / n
    if c0 == 0:
        return ""
    maxlag = min(maxlag, n // 3)
    rho = [sum(d[i] * d[i + k] for i in range(n - k)) / n / c0 for k in range(maxlag + 1)]
    pad_l, pad_r, pad_t, pad_b = 26, 8, 8, 18
    iw, ih = w - pad_l - pad_r, h - pad_t - pad_b
    y = lambda v: pad_t + ih * (1 - (v + 0.2) / 1.2)
    bw = iw / (maxlag + 1)
    parts = [f'<svg viewBox="0 0 {w} {h}" role="img" aria-label="autocorrelation">',
             f'<line class="grid" x1="{pad_l}" x2="{w - pad_r}" y1="{y(0):.1f}" y2="{y(0):.1f}"/>',
             f'<text class="tick" x="{pad_l - 4}" y="{y(1) + 3:.1f}" text-anchor="end">1</text>',
             f'<text class="tick" x="{pad_l - 4}" y="{y(0) + 3:.1f}" text-anchor="end">0</text>']
    for k, r in enumerate(rho):
        top, bot = y(max(r, 0)), y(min(r, 0))
        parts.append(f'<rect class="bar" x="{pad_l + k * bw + 0.5:.1f}" y="{top:.1f}" '
                     f'width="{max(bw - 1, 1):.1f}" height="{max(bot - top, 0.5):.1f}"/>')
    parts.append(f'<text class="tick" x="{pad_l}" y="{h - 4}">lag 0</text>'
                 f'<text class="tick" x="{w - pad_r}" y="{h - 4}" text-anchor="end">lag {maxlag}</text></svg>')
    return "".join(parts)


CSS = """
:root{--bg:#f6f7f9;--card:#fff;--ink:#14171c;--mute:#5d6672;--line:#e3e6ea;--bar:#2f6fed;--ok:#12a37f;--warn:#c77700;--bad:#d6336c;--chip:#eef1f5}
@media (prefers-color-scheme:dark){:root{--bg:#0e1116;--card:#171b22;--ink:#e8ebef;--mute:#9aa4b0;--line:#272d37;--bar:#6c9bff;--ok:#3ddbb0;--warn:#f0b24a;--bad:#ff7aa8;--chip:#202632}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:1100px;margin:0 auto;padding:32px 20px 64px}
h1{margin:0 0 4px;font-size:28px;letter-spacing:-.02em}h2{font-size:17px;margin:32px 0 12px}
.sub{color:var(--mute);margin:0 0 16px}.chips{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0 4px}
.chip{background:var(--chip);border-radius:999px;padding:3px 12px;font-size:13px;color:var(--mute)}.chip b{color:var(--ink);font-weight:600}
.warn{background:color-mix(in srgb,var(--warn) 14%,transparent);border:1px solid color-mix(in srgb,var(--warn) 40%,transparent);border-radius:10px;padding:10px 14px;margin:8px 0;font-size:14px}
.ok{background:color-mix(in srgb,var(--ok) 12%,transparent);border:1px solid color-mix(in srgb,var(--ok) 35%,transparent);border-radius:10px;padding:10px 14px;margin:8px 0;font-size:14px}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;font-variant-numeric:tabular-nums;font-size:14px}
th,td{padding:8px 12px;text-align:right;border-bottom:1px solid var(--line)}th:first-child,td:first-child{text-align:left;font-weight:600}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mute);background:var(--chip)}tr:last-child td{border-bottom:0}
.good{color:var(--ok)}.meh{color:var(--warn)}.bad{color:var(--bad)}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,540px),1fr));gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}
.card h3{margin:0 0 2px;font-size:16px}.card .meta{color:var(--mute);font-size:13px;margin-bottom:10px;font-variant-numeric:tabular-nums}
.row{display:flex;gap:12px;flex-wrap:wrap}.row>div{flex:1 1 220px;min-width:0}.row>div.wide{flex:2 1 320px}
.lbl{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--mute);margin-bottom:2px}
svg{width:100%;height:auto;display:block}.grid{stroke:var(--line);stroke-width:1}.tick{fill:var(--mute);font-size:10px;font-family:system-ui}
.bar{fill:var(--bar);opacity:.85}.legend{display:flex;gap:10px;font-size:12px;color:var(--mute);margin-top:4px}
.legend i{display:inline-block;width:10px;height:3px;border-radius:2px;margin-right:4px;vertical-align:middle}
footer{margin-top:40px;color:var(--mute);font-size:13px}
@media (max-width:560px){main{padding:20px 16px 48px}h1{font-size:23px}th,td{padding:7px 8px}}
"""


def _rhat_cls(r):
    if math.isnan(r):
        return ""
    return "good" if r < 1.01 else "meh" if r < 1.05 else "bad"


def render(chains, title="Posterior report", model_name="", meta=None) -> str:
    rows = diagnostics.summarize(chains)
    warns = diagnostics.warnings(chains, rows)
    e = html.escape
    out = [f"<!doctype html><html lang='en'><head><meta charset='utf-8'>"
           f"<meta name='viewport' content='width=device-width,initial-scale=1'><title>{e(title)}</title>"
           f"<style>{CSS}</style></head><body><main>",
           f"<h1>{e(title)}</h1><p class='sub'>{e(model_name)}</p><div class='chips'>"]
    info = {"method": chains[0].method.upper(), "chains": len(chains), "draws / chain": len(chains[0])}
    info.update(meta or {})
    for k, v in info.items():
        out.append(f"<span class='chip'>{e(str(k))}: <b>{e(str(v))}</b></span>")
    out.append("</div>")
    if warns:
        out += [f"<div class='warn'>⚠ {e(w)}</div>" for w in warns]
    else:
        out.append("<div class='ok'>✓ No convergence warnings: R-hat &lt; 1.05 and ESS ≥ 100 for every variable.</div>")
    out.append("<h2>Summary</h2><div style='overflow-x:auto'><table><tr><th>variable</th><th>mean</th><th>sd</th>"
               "<th>94% HDI</th><th>median</th><th>ESS</th><th>R-hat</th></tr>")
    for r in rows:
        out.append(f"<tr><td>{e(r['name'])}</td><td>{_fmt(r['mean'])}</td><td>{_fmt(r['sd'])}</td>"
                   f"<td>[{_fmt(r['hdi_lo'])}, {_fmt(r['hdi_hi'])}]</td><td>{_fmt(r['q50'])}</td>"
                   f"<td>{_fmt(r['ess'], 0)}</td><td class='{_rhat_cls(r['rhat'])}'>{_fmt(r['rhat'])}</td></tr>")
    out.append("</table></div><h2>Diagnostics per variable</h2><div class='cards'>")
    shown = rows[:MAX_CARDS]
    legend = "".join(f"<span><i style='background:{PALETTE[i % len(PALETTE)]}'></i>chain {i}</span>" for i in range(len(chains)))
    for r in shown:
        per = [c.series(r["name"]) for c in chains]
        pooled = [v for s in per for v in s if not math.isnan(v)]
        out.append(f"<div class='card'><h3>{e(r['name'])}</h3><div class='meta'>mean {_fmt(r['mean'])} · sd {_fmt(r['sd'])} · "
                   f"ESS {_fmt(r['ess'], 0)} · R-hat <span class='{_rhat_cls(r['rhat'])}'>{_fmt(r['rhat'])}</span> · MCSE {_fmt(r['mcse'], 4)}</div>"
                   f"<div class='row'><div class='wide'><div class='lbl'>trace</div>{trace_svg(per)}<div class='legend'>{legend}</div></div>"
                   f"<div><div class='lbl'>posterior</div>{hist_svg(pooled)}</div>"
                   f"<div><div class='lbl'>autocorrelation (chain 0)</div>{acf_svg(per[0])}</div></div></div>")
    out.append("</div>")
    if len(rows) > MAX_CARDS:
        out.append(f"<p class='sub'>Showing {MAX_CARDS} of {len(rows)} variables; all are in the summary table.</p>")
    out.append("<footer>Generated by Posterior — from-scratch probabilistic programming in pure Python.</footer></main></body></html>")
    return "".join(out)
