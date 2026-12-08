//! Benchmarking and reporting: text tables and a self-contained HTML report.
use crate::gc::*;
use crate::harness::*;
use crate::oracle::NoGc;
use crate::prog::*;
use crate::registry::*;
use std::fmt::Write;
use std::time::Instant;

pub struct BenchRow {
    pub workload: String,
    pub collector: String,
    pub ops: u64,
    pub wall_ns: u64,
    pub stats: Stats,
    pub capacity: usize,
    pub live_words: usize,
    pub digest: u64,
    pub oracle_digest: u64,
    pub error: Option<String>,
    pub samples: Vec<Vec<u8>>,
}

impl BenchRow {
    pub fn gc_pct(&self) -> f64 {
        100.0 * self.stats.total_pause_ns() as f64 / self.wall_ns.max(1) as f64
    }
    pub fn mops(&self) -> f64 {
        self.ops as f64 / (self.wall_ns.max(1) as f64 / 1e3)
    }
    pub fn p99_work(&self) -> u64 {
        let mut v: Vec<u64> = self.stats.pauses.iter().map(|p| p.work).collect();
        if v.is_empty() {
            return 0;
        }
        v.sort_unstable();
        v[((v.len() - 1) * 99) / 100]
    }
}

/// Run `prog` on each collector (timed, no per-op verification) and check the final state against the oracle.
pub fn bench(workload: &str, prog: &[Op], heap: usize, names: &[String], quota: usize, samples: usize) -> Result<Vec<BenchRow>, String> {
    let mut oracle = NoGc::new();
    {
        let mut m = Machine::new(&mut oracle);
        m.run(prog).map_err(|e| e.to_string())?;
    }
    let od = snapshot(&oracle).digest();
    let total = count_ops(prog).max(1);
    let mut rows = vec![];
    for n in names {
        let mut c = build(n, heap, BuildOpts { quota, ..Default::default() })?;
        let t = Instant::now();
        let mut m = Machine::new(&mut *c);
        if samples > 0 {
            m.sample_every = (total / samples as u64).max(1);
        }
        let r = m.run(prog);
        let wall = t.elapsed().as_nanos() as u64;
        let ops = m.ops;
        let smp = std::mem::take(&mut m.samples);
        let mut error = r.err().map(|e| e.to_string());
        let snap = snapshot(&*c);
        if error.is_none() && snap.digest() != od {
            error = Some("final state differs from oracle".into());
        }
        rows.push(BenchRow {
            workload: workload.into(),
            collector: c.name(),
            ops,
            wall_ns: wall,
            stats: c.stats().clone(),
            capacity: c.capacity_words(),
            live_words: snap.live_words(),
            digest: snap.digest(),
            oracle_digest: od,
            error,
            samples: smp,
        });
    }
    Ok(rows)
}

pub fn text_table(rows: &[BenchRow]) -> String {
    let mut s = String::new();
    let _ = writeln!(
        s,
        "{:<13} {:>7} {:>6} {:>7} {:>8} {:>9} {:>9} {:>8} {:>7}  {}",
        "collector", "Mops/s", "gc %", "cycles", "pauses", "max work", "p99 work", "max µs", "peak %", "result"
    );
    for r in rows {
        let _ = writeln!(
            s,
            "{:<13} {:>7.2} {:>6.1} {:>7} {:>8} {:>9} {:>9} {:>8.1} {:>7.1}  {}",
            r.collector,
            r.mops(),
            r.gc_pct(),
            r.stats.cycles,
            r.stats.n_pauses,
            r.stats.max_pause_work(),
            r.p99_work(),
            r.stats.max_pause_ns() as f64 / 1e3,
            100.0 * r.stats.peak_used as f64 / r.capacity.max(1) as f64,
            r.error.as_deref().unwrap_or("ok")
        );
    }
    s
}

fn color(name: &str) -> &'static str {
    match name {
        "ms" => "var(--c-ms)",
        "semi" => "var(--c-semi)",
        "mc" => "var(--c-mc)",
        "gen" => "var(--c-gen)",
        "inc-dijkstra" => "var(--c-dij)",
        "inc-yuasa" => "var(--c-yua)",
        _ => "var(--c-x)",
    }
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Self-contained HTML report (inline CSS + SVG, no scripts, light/dark aware).
pub fn html(title: &str, groups: &[(String, Vec<BenchRow>)]) -> String {
    let mut h = String::new();
    h.push_str(
        "<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\">",
    );
    let _ = write!(h, "<title>{}</title>", esc(title));
    h.push_str(CSS);
    let _ = write!(
        h,
        "<body><main><header><h1>{}</h1><p class=sub>Six collectors, one mutator machine, one oracle. Pause <em>work</em> = words marked / copied / swept — \
         a machine-independent proxy for pause length; wall-clock µs is shown alongside.</p></header>",
        esc(title)
    );
    for (wl, rows) in groups {
        let _ = write!(h, "<section><h2>{}</h2>", esc(wl));
        // table
        h.push_str("<div class=scroll><table><thead><tr><th>collector<th>Mops/s<th>GC time<th>cycles<th>pauses<th>max work<th>p99 work<th>max µs<th>peak<th>barrier hits<th>result</tr></thead><tbody>");
        for r in rows {
            let _ = write!(
                h,
                "<tr><td><span class=dot style=\"background:{}\"></span>{}<td>{:.2}<td>{:.1}%<td>{}<td>{}<td>{}<td>{}<td>{:.1}<td>{:.0}%<td>{}<td class={}>{}</tr>",
                color(&r.collector),
                esc(&r.collector),
                r.mops(),
                r.gc_pct(),
                r.stats.cycles,
                r.stats.n_pauses,
                r.stats.max_pause_work(),
                r.p99_work(),
                r.stats.max_pause_ns() as f64 / 1e3,
                100.0 * r.stats.peak_used as f64 / r.capacity.max(1) as f64,
                r.stats.barrier_hits,
                if r.error.is_none() { "ok" } else { "bad" },
                esc(r.error.as_deref().unwrap_or("matches oracle"))
            );
        }
        h.push_str("</tbody></table></div>");
        h.push_str(&max_pause_chart(rows));
        h.push_str(&timeline(rows));
        h.push_str(&heap_strips(rows));
        h.push_str("</section>");
    }
    h.push_str("<footer>Generated by <code>tricolor bench --html</code>.</footer></main></body></html>");
    h
}

fn max_pause_chart(rows: &[BenchRow]) -> String {
    let maxw = rows.iter().map(|r| r.stats.max_pause_work()).max().unwrap_or(1).max(2) as f64;
    let (w, rowh) = (720.0, 26.0);
    let hgt = rows.len() as f64 * rowh + 30.0;
    let mut s = format!(
        "<h3>Worst-case pause (words of work, log scale)</h3><svg viewBox=\"0 0 {} {}\" role=img aria-label=\"max pause per collector\">",
        w, hgt
    );
    for (i, r) in rows.iter().enumerate() {
        let v = r.stats.max_pause_work().max(1) as f64;
        let bw = (v.ln() / maxw.ln() * 480.0).max(2.0);
        let y = i as f64 * rowh + 6.0;
        let _ = write!(
            s,
            "<text x=0 y={} class=lbl>{}</text><rect x=110 y={} width={:.1} height=16 rx=3 fill=\"{}\"/><text x={:.1} y={} class=val>{}</text>",
            y + 13.0,
            esc(&r.collector),
            y,
            bw,
            color(&r.collector),
            110.0 + bw + 6.0,
            y + 13.0,
            r.stats.max_pause_work()
        );
    }
    s.push_str("</svg>");
    s
}

fn timeline(rows: &[BenchRow]) -> String {
    let (w, h) = (720.0, 150.0);
    let top = 10.0;
    let max_alloc = rows.iter().flat_map(|r| r.stats.pauses.iter().map(|p| p.at_alloc)).max().unwrap_or(1).max(1) as f64;
    let max_work = rows.iter().map(|r| r.stats.max_pause_work()).max().unwrap_or(2).max(2) as f64;
    let mut s = format!(
        "<h3>Pause timeline (each mark = one pause; x = allocations so far, y = work, log)</h3><svg viewBox=\"-14 -{} {} {}\" role=img aria-label=\"pause timeline\">",
        top,
        w + 34.0,
        h + 24.0 + top
    );
    for g in 0..=3 {
        let y = h - h * g as f64 / 3.0;
        let _ = write!(s, "<line x1=30 x2={} y1={} y2={} class=grid /><text x=26 y={} class=ax text-anchor=end>{}</text>", w, y, y, y + 3.0, (max_work.powf(g as f64 / 3.0)) as u64);
    }
    for r in rows {
        let stride = (r.stats.pauses.len() / 1500).max(1);
        for p in r.stats.pauses.iter().step_by(stride) {
            let x = 30.0 + p.at_alloc as f64 / max_alloc * (w - 40.0);
            let y = h - (p.work.max(1) as f64).ln() / max_work.ln() * h;
            let _ = write!(s, "<circle cx={:.1} cy={:.1} r=2 fill=\"{}\" fill-opacity=\"0.7\"/>", x, y.clamp(2.0, h), color(&r.collector));
        }
    }
    s.push_str("</svg><div class=legend>");
    for r in rows {
        let _ = write!(s, "<span><i class=dot style=\"background:{}\"></i>{}</span>", color(&r.collector), esc(&r.collector));
    }
    s.push_str("</div>");
    s
}

fn heap_strips(rows: &[BenchRow]) -> String {
    let mut s = String::from("<h3>Heap occupancy over time (x = time, y = address, darker = denser)</h3><div class=strips>");
    for r in rows {
        if r.samples.is_empty() {
            continue;
        }
        let nx = r.samples.len();
        let ny = r.samples[0].len();
        let cw = (300.0 / nx as f64).min(6.0);
        let ch = 80.0 / ny as f64;
        let _ = write!(
            s,
            "<figure><figcaption>{}</figcaption><svg viewBox=\"0 0 {:.1} 80\" preserveAspectRatio=none role=img aria-label=\"heap map {}\"><rect width=\"100%\" height=80 class=strip-bg />",
            esc(&r.collector),
            cw * nx as f64,
            esc(&r.collector)
        );
        for (x, col) in r.samples.iter().enumerate() {
            for (y, &v) in col.iter().enumerate() {
                if v > 0 {
                    let _ = write!(
                        s,
                        "<rect x={:.2} y={:.2} width={:.2} height={:.2} fill=\"{}\" fill-opacity={:.2} />",
                        x as f64 * cw,
                        y as f64 * ch,
                        cw + 0.3,
                        ch + 0.2,
                        color(&r.collector),
                        v as f64 / 255.0
                    );
                }
            }
        }
        s.push_str("</svg></figure>");
    }
    s.push_str("</div>");
    s
}

const CSS: &str = "<style>
:root{--bg:#f7f6f2;--fg:#1f2328;--mut:#68707a;--card:#fff;--line:#e2e0d8;--ok:#1a7f4b;--bad:#c4342d;
--c-ms:#c2562b;--c-semi:#2f6fb0;--c-mc:#7a56b8;--c-gen:#1f8a70;--c-dij:#b8860b;--c-yua:#d1478a;--c-x:#666}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#15171a;--fg:#e6e6e0;--mut:#9aa0a8;--card:#1e2126;--line:#30343a;--ok:#4cc38a;--bad:#ff6b63;
--c-ms:#f08a5d;--c-semi:#6aa6e8;--c-mc:#a98ae0;--c-gen:#4cc9a6;--c-dij:#e5b94b;--c-yua:#f07ab4;--c-x:#aaa}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:860px;margin:0 auto;padding:28px 16px 60px}h1{font-size:28px;margin:0 0 4px;letter-spacing:-.01em}
.sub{color:var(--mut);margin:0 0 24px}section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px 18px 8px;margin:0 0 22px}
h2{margin:0 0 12px;font-size:20px;text-transform:capitalize}h3{font-size:13px;color:var(--mut);font-weight:600;margin:20px 0 6px;text-transform:uppercase;letter-spacing:.05em}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;font-size:13px}
th,td{padding:6px 8px;text-align:right;border-bottom:1px solid var(--line);white-space:nowrap}th:first-child,td:first-child{text-align:left}th{color:var(--mut);font-weight:600;font-size:12px}
td.ok{color:var(--ok)}td.bad{color:var(--bad);font-weight:600}.dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px}
svg{width:100%;height:auto;display:block}.lbl,.val,.ax{fill:var(--fg);font:12px ui-monospace,monospace}.val,.ax{fill:var(--mut)}.grid{stroke:var(--line)}
.legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12px;color:var(--mut);margin:6px 0 4px}.legend .dot{margin-right:5px}
.strips{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px;margin-bottom:12px}figure{margin:0}figcaption{font-size:12px;color:var(--mut);margin-bottom:3px}
.strip-bg{fill:var(--bg);stroke:var(--line)}footer{color:var(--mut);font-size:12px;text-align:center;margin-top:30px}code{font-family:ui-monospace,monospace}
</style>";
