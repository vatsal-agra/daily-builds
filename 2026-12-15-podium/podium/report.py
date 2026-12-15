"""Self-contained HTML report: consensus leaderboard, rating histories,
calibration, system comparison and a head-to-head prediction matrix.

Everything is inline (CSS, SVG, a few lines of JS for tooltips); the file
opens offline and follows the viewer's light / dark preference.
"""

from __future__ import annotations

import html
import math

from .base import RatingError
from .bt import BradleyTerry
from .elo import Elo
from .evaluate import coin_score, evaluate
from .glicko2 import Glicko2
from .matches import MatchLog
from .trueskill import TrueSkill

SERIES = 6   # categorical slots used for histories (adjacent pairlist validated)

CSS = """
:root{color-scheme:light;--bg:#f6f5f2;--surface:#ffffff;--ink:#191919;--ink2:#666666;--rule:#e4e2dc;
--grid:#ecebe7;--accent:#257de0;--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600;--s5:#ee7fac;--s6:#008a17;
--neg:#ec4647;--pos:#257de0;--mid:#efefef;--gold:#b8860b}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--bg:#111111;--surface:#191919;
--ink:#efefef;--ink2:#9c9c9c;--rule:#2c2c2c;--grid:#262626;--accent:#338ced;--s1:#338ced;--s2:#e76624;--s3:#00a888;
--s4:#d28e05;--s5:#e24d8b;--s6:#0aac23;--neg:#eb6263;--pos:#338ced;--mid:#383838;--gold:#e0b84a}}
:root[data-theme="dark"]{color-scheme:dark;--bg:#111111;--surface:#191919;--ink:#efefef;--ink2:#9c9c9c;--rule:#2c2c2c;
--grid:#262626;--accent:#338ced;--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;--s5:#e24d8b;--s6:#0aac23;
--neg:#eb6263;--pos:#338ced;--mid:#383838;--gold:#e0b84a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);
font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1080px;margin:0 auto;padding:32px 16px 64px}
header h1{font-size:30px;letter-spacing:-.02em;margin:0 0 4px}header p{margin:0;color:var(--ink2)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:24px 0}
.kpi{background:var(--surface);border:1px solid var(--rule);border-radius:12px;padding:14px 16px}
.kpi b{display:block;font-size:24px;font-variant-numeric:tabular-nums}.kpi span{color:var(--ink2);font-size:13px}
section{background:var(--surface);border:1px solid var(--rule);border-radius:14px;padding:20px;margin:18px 0}
section h2{font-size:18px;margin:0 0 2px}section .sub{color:var(--ink2);margin:0 0 14px;font-size:13.5px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{padding:7px 10px;text-align:right;border-bottom:1px solid var(--rule);white-space:nowrap}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--ink2);font-weight:600}
td:first-child,th:first-child,td.l,th.l{text-align:left}tbody tr:hover{background:var(--grid)}
.medal{display:inline-block;width:20px;height:20px;border-radius:50%;text-align:center;line-height:20px;
font-size:11px;font-weight:700;background:var(--grid);color:var(--ink)}.m1{background:var(--gold);color:#111}
.pm{color:var(--ink2);font-size:12px}.best{font-weight:700}.note{color:var(--ink2);font-size:13px}
svg text{fill:var(--ink2);font-size:11px}svg .lbl{fill:var(--ink);font-size:12px}
.legend{display:flex;flex-wrap:wrap;gap:14px;margin:8px 0 0;font-size:13px}
.legend i{display:inline-block;width:14px;height:3px;border-radius:2px;vertical-align:middle;margin-right:6px}
#tip{position:fixed;pointer-events:none;background:var(--ink);color:var(--surface);padding:6px 9px;border-radius:8px;
font-size:12.5px;opacity:0;transition:opacity .08s;max-width:260px;z-index:9}
footer{color:var(--ink2);font-size:12.5px;text-align:center;margin-top:28px}
"""

JS = """
const tip=document.getElementById('tip');
document.querySelectorAll('[data-tip]').forEach(el=>{
 el.addEventListener('mousemove',e=>{tip.textContent=el.dataset.tip;tip.style.opacity=1;
  const x=Math.min(e.clientX+14,innerWidth-tip.offsetWidth-8);tip.style.left=x+'px';tip.style.top=(e.clientY+14)+'px'});
 el.addEventListener('mouseleave',()=>{tip.style.opacity=0});});
"""


def esc(x) -> str:
    return html.escape(str(x))


def _fit_all(log: MatchLog, params: dict) -> dict:
    systems = {
        "elo": Elo(k=params.get("k", 24.0), home=params.get("home", 0.0)),
        "glicko2": Glicko2(tau=params.get("tau", 0.5), home=params.get("home", 0.0)),
        "trueskill": TrueSkill(beta=params.get("beta"), draw_probability=params.get("draw", 0.10),
                               tau=params.get("dynamics")),
        "bt": BradleyTerry(prior=params.get("prior", 1.0)),
    }
    fitted, skipped = {}, {}
    for name, s in systems.items():
        try:
            fitted[name] = s.fit(log)
        except RatingError as e:
            skipped[name] = str(e)
    return {"fitted": fitted, "skipped": skipped}


def _history_chart(system, players: list[str], labels: list[str], title_unit: str) -> str:
    W, H, L, R, T, B = 1000, 320, 52, 110, 12, 30
    series = {p: system.history.get(p, []) for p in players}
    pts = [v for s in series.values() for _, v in s]
    if not pts or len(labels) < 2:
        return '<p class="note">Not enough rating periods to draw histories.</p>'
    lo, hi = min(pts), max(pts)
    pad = (hi - lo) * 0.08 or 10
    lo, hi = lo - pad, hi + pad
    n = len(labels)
    x = lambda k: L + (W - L - R) * (k / max(n - 1, 1))
    y = lambda v: T + (H - T - B) * (1 - (v - lo) / (hi - lo))
    out = [f'<svg viewBox="0 0 {W} {H}" width="100%" role="img" aria-label="rating history">']
    for i in range(5):
        v = lo + (hi - lo) * i / 4
        out.append(f'<line x1="{L}" x2="{W - R}" y1="{y(v):.1f}" y2="{y(v):.1f}" stroke="var(--grid)"/>'
                   f'<text x="{L - 8}" y="{y(v) + 4:.1f}" text-anchor="end">{v:.0f}</text>')
    step = max(1, n // 8)
    for k in range(0, n, step):
        out.append(f'<text x="{x(k):.1f}" y="{H - 8}" text-anchor="middle">{esc(labels[k][:12])}</text>')
    ends = []
    for idx, p in enumerate(players):
        s = series[p]
        if not s:
            continue
        col = f"var(--s{idx + 1})"
        d = " ".join(f"{'M' if i == 0 else 'L'}{x(k):.1f},{y(v):.1f}" for i, (k, v) in enumerate(s))
        out.append(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="2" stroke-linejoin="round"/>')
        for k, v in s:
            out.append(f'<circle cx="{x(k):.1f}" cy="{y(v):.1f}" r="7" fill="transparent" '
                       f'data-tip="{esc(p)} · {esc(labels[k])}: {v:.1f} {title_unit}"/>')
        ends.append([y(s[-1][1]), p, col, s[-1][0]])
    ends.sort()
    for i in range(1, len(ends)):                       # de-collide end labels
        ends[i][0] = max(ends[i][0], ends[i - 1][0] + 14)
    for yy, p, col, k in ends:
        out.append(f'<circle cx="{x(k):.1f}" cy="{y(system.history[p][-1][1]):.1f}" r="4" fill="{col}" '
                   f'stroke="var(--surface)" stroke-width="2"/>'
                   f'<text class="lbl" x="{W - R + 10}" y="{yy + 4:.1f}">{esc(p)}</text>')
    out.append("</svg>")
    legend = "".join(f'<span><i style="background:var(--s{i + 1})"></i>{esc(p)}</span>'
                     for i, p in enumerate(players))
    return "".join(out) + f'<div class="legend">{legend}</div>'


def _calibration_chart(scores) -> str:
    W, H, L, B, T, R = 420, 380, 48, 40, 12, 16
    x = lambda v: L + (W - L - R) * (v - 0.5) * 2            # favourite's prediction: 0.5..1
    y = lambda v: T + (H - T - B) * (1 - v)
    out = [f'<svg viewBox="0 0 {W} {H}" width="100%" style="max-width:460px" role="img" aria-label="calibration">']
    for i in range(6):
        v = i / 5
        xv = 0.5 + i / 10
        out.append(f'<line x1="{x(0.5)}" x2="{x(1)}" y1="{y(v):.1f}" y2="{y(v):.1f}" stroke="var(--grid)"/>'
                   f'<text x="{L - 8}" y="{y(v) + 4:.1f}" text-anchor="end">{v:.1f}</text>'
                   f'<text x="{x(xv):.1f}" y="{H - 22}" text-anchor="middle">{xv:.1f}</text>')
    out.append(f'<line x1="{x(0.5)}" y1="{y(0.5)}" x2="{x(1)}" y2="{y(1)}" stroke="var(--ink2)" stroke-dasharray="4 4"/>')
    out.append(f'<text x="{(x(0.5) + x(1)) / 2}" y="{H - 4}" text-anchor="middle">favourite\'s predicted score</text>')
    for idx, s in enumerate(scores):
        if not s.calibration:
            continue
        col = f"var(--s{idx + 1})"
        d = " ".join(f"{'M' if i == 0 else 'L'}{x(pe):.1f},{y(ob):.1f}" for i, (pe, ob, _) in enumerate(s.calibration))
        out.append(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="2"/>')
        for pe, ob, c in s.calibration:
            out.append(f'<circle cx="{x(pe):.1f}" cy="{y(ob):.1f}" r="4" fill="{col}" stroke="var(--surface)" '
                       f'stroke-width="2" data-tip="{esc(s.system)}: predicted {pe:.2f}, observed {ob:.2f} (n={c})"/>')
    out.append("</svg>")
    legend = "".join(f'<span><i style="background:var(--s{i + 1})"></i>{esc(s.system)}</span>'
                     for i, s in enumerate(scores) if s.calibration)
    return "".join(out) + f'<div class="legend">{legend}</div>'


def _matrix(system, players: list[str], name: str) -> str:
    n = len(players)
    if n < 2:
        return ""
    cell = 44
    L, T = 90, 90
    W, H = L + cell * n + 4, T + cell * n + 4
    out = [f'<svg viewBox="0 0 {W} {H}" width="100%" style="max-width:{W}px" role="img" aria-label="head-to-head">']
    for j, p in enumerate(players):
        out.append(f'<text x="{L + cell * j + cell / 2}" y="{T - 8}" text-anchor="start" '
                   f'transform="rotate(-45 {L + cell * j + cell / 2} {T - 8})">{esc(p)}</text>')
    for i, a in enumerate(players):
        out.append(f'<text x="{L - 8}" y="{T + cell * i + cell / 2 + 4}" text-anchor="end">{esc(a)}</text>')
        for j, b in enumerate(players):
            xx, yy = L + cell * j, T + cell * i
            if i == j:
                out.append(f'<rect x="{xx + 1}" y="{yy + 1}" width="{cell - 2}" height="{cell - 2}" rx="4" fill="var(--grid)"/>')
                continue
            e = system.expected((a,), (b,))
            t = min(abs(e - 0.5) * 2, 1.0)
            pole = "var(--pos)" if e >= 0.5 else "var(--neg)"
            out.append(f'<rect x="{xx + 1}" y="{yy + 1}" width="{cell - 2}" height="{cell - 2}" rx="4" '
                       f'fill="var(--mid)"/><rect x="{xx + 1}" y="{yy + 1}" width="{cell - 2}" height="{cell - 2}" '
                       f'rx="4" fill="{pole}" fill-opacity="{0.15 + 0.85 * t:.2f}" '
                       f'data-tip="{esc(a)} vs {esc(b)}: expected score {e:.2f} ({name})"/>'
                       f'<text x="{xx + cell / 2}" y="{yy + cell / 2 + 4}" text-anchor="middle" class="lbl" '
                       f'style="pointer-events:none;font-size:11px">{round(e * 100)}</text>')
    out.append("</svg>")
    return "".join(out)


def build_report(log: MatchLog, title: str = "Podium report", params: dict | None = None,
                 truth: dict[str, float] | None = None, top: int = 20) -> str:
    params = params or {}
    if not log.matches:
        raise ValueError("no matches to report on")
    res = _fit_all(log, params)
    fitted, skipped = res["fitted"], res["skipped"]
    players = log.players
    periods = log.periods()
    burn = max(1, len(periods) // 10) if len(periods) > 3 else 0

    # consensus rank = mean rank across the systems that could rate the file
    ranks: dict[str, list[int]] = {p: [] for p in players}
    for name, s in fitted.items():
        rows = s.leaderboard()
        if name == "trueskill":
            rows = sorted(rows, key=lambda r: -r.extra["mu"])
        for i, r in enumerate(rows):
            ranks[r.name].append(i + 1)
    consensus = sorted(players, key=lambda p: (sum(ranks[p]) / len(ranks[p]), p))

    def cell(name: str, p: str) -> str:
        if name not in fitted:
            return '<td class="pm">—</td>'
        s = fitted[name]
        if name == "elo":
            return f"<td>{s.r(p):.0f}</td>"
        if name == "glicko2":
            r, rd, _ = s.get(p)
            return f'<td>{r:.0f} <span class="pm">±{1.96 * rd:.0f}</span></td>'
        if name == "trueskill":
            g = s.get(p)
            return f'<td>{g.mu:.1f} <span class="pm">±{3 * g.sigma:.1f}</span></td>'
        se = s.se.get(p, math.inf)
        return f'<td>{s.rating(p):.0f} <span class="pm">±{1.96 * se:.0f}</span></td>' if math.isfinite(se) \
            else f"<td>{s.rating(p):.0f}</td>"

    games = {p: 0 for p in players}
    for m in log.matches:
        for p in m.players:
            games[p] += 1
    rows_html = []
    for i, p in enumerate(consensus[:top]):
        medal = f'<span class="medal{" m1" if i == 0 else ""}">{i + 1}</span>'
        tcell = f"<td>{truth[p]:.0f}</td>" if truth and p in truth else ("<td class='pm'>—</td>" if truth else "")
        rows_html.append(f"<tr><td>{medal}</td><td class='l'>{esc(p)}</td>"
                         + "".join(cell(n, p) for n in ("elo", "glicko2", "trueskill", "bt"))
                         + tcell + f"<td>{games[p]}</td></tr>")
    truth_head = "<th>true skill</th>" if truth else ""

    # evaluation
    makers = {"elo": lambda: Elo(k=params.get("k", 24.0), home=params.get("home", 0.0)),
              "glicko2": lambda: Glicko2(tau=params.get("tau", 0.5), home=params.get("home", 0.0)),
              "trueskill": lambda: TrueSkill(beta=params.get("beta"), draw_probability=params.get("draw", 0.10),
                                             tau=params.get("dynamics")),
              "bt": lambda: BradleyTerry(prior=params.get("prior", 1.0))}
    scores = [evaluate(log, makers[n], n, burn_in=burn, truth=truth) for n in fitted]
    scores = [s for s in scores if not s.skipped and s.n]
    coin = coin_score(log, burn)
    eval_html = ""
    if scores:
        best = min(s.log_loss for s in scores)
        trs = []
        for s in scores + [coin]:
            cls = " class='best'" if s.log_loss == best and s.system != "coin flip" else ""
            tau = (f"<td>{s.tau:.3f}</td>" if not math.isnan(s.tau) else "<td class='pm'>—</td>") if truth else ""
            trs.append(f"<tr{cls}><td class='l'>{esc(s.system)}</td><td>{s.log_loss:.4f}</td>"
                       f"<td>{s.brier:.4f}</td><td>{s.accuracy:.1%}</td>{tau}<td>{s.n}</td></tr>")
        tau_head = "<th>Kendall τ vs truth</th>" if truth else ""
        eval_html = f"""
<section><h2>Which system predicts best?</h2>
<p class="sub">Every game predicted <em>before</em> its rating period was seen (first {burn} period(s) skipped as burn-in).
Lower log loss and Brier are better.</p>
<div class="scroll"><table><thead><tr><th class="l">system</th><th>log loss</th><th>Brier</th><th>accuracy</th>{tau_head}<th>predictions</th></tr></thead>
<tbody>{''.join(trs)}</tbody></table></div>
<h2 style="margin-top:20px">Calibration</h2>
<p class="sub">When a system makes someone a 70% favourite, do they really score 70%? Points on the dashed diagonal are perfectly calibrated; below it means over-confident.</p>
{_calibration_chart(scores)}</section>"""

    hist_sys = fitted.get("elo") or fitted.get("trueskill")
    hist_name = "Elo" if "elo" in fitted else "TrueSkill μ"
    labels = log.period_labels or [str(i + 1) for i in range(len(periods))]
    hist_html = _history_chart(hist_sys, consensus[:SERIES], labels,
                               "" if hist_name == "Elo" else "μ") if hist_sys else ""
    mat_sys_name = next((n for n in ("bt", "trueskill", "elo") if n in fitted), None)
    matrix_html = _matrix(fitted[mat_sys_name], consensus[:10], mat_sys_name) if mat_sys_name else ""
    skipped_html = "".join(f"<p class='note'>{esc(n)} not shown: {esc(m)}</p>" for n, m in skipped.items())
    n_draws = sum(1 for m in log.matches if len(set(m.ranks)) < len(m.ranks))

    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{esc(title)}</title>
<style>{CSS}</style></head><body><main>
<header><h1>{esc(title)}</h1><p>Generated by Podium from {len(log.matches)} matches.</p></header>
<div class="kpis">
<div class="kpi"><b>{len(players)}</b><span>players</span></div>
<div class="kpi"><b>{len(log.matches)}</b><span>matches</span></div>
<div class="kpi"><b>{len(periods)}</b><span>rating periods</span></div>
<div class="kpi"><b>{n_draws}</b><span>with a tie</span></div>
<div class="kpi"><b>{esc(consensus[0])}</b><span>consensus #1</span></div>
</div>
<section><h2>Leaderboard</h2>
<p class="sub">Ordered by mean rank across systems. Intervals: Glicko-2 and Bradley–Terry ±1.96 SE (95%), TrueSkill ±3σ.</p>
<div class="scroll"><table><thead><tr><th>#</th><th class="l">player</th><th>Elo</th><th>Glicko-2</th><th>TrueSkill μ</th>
<th>Bradley–Terry</th>{truth_head}<th>games</th></tr></thead><tbody>{''.join(rows_html)}</tbody></table></div>
{skipped_html}</section>
<section><h2>Rating history</h2><p class="sub">{esc(hist_name)} after each period, top {min(SERIES, len(consensus))} players by consensus.</p>
{hist_html}</section>
{eval_html}
<section><h2>Head-to-head forecast</h2>
<p class="sub">Expected score of the row player against the column player ({esc(mat_sys_name or '')}), in percent. Blue favours the row player, red the column player.</p>
<div class="scroll">{matrix_html}</div></section>
<footer>Podium · Elo · Glicko-2 · TrueSkill · Bradley–Terry — all computed from scratch.</footer>
</main><div id="tip" role="tooltip"></div><script>{JS}</script></body></html>
"""
