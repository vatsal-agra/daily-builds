//! Cross-section drawing as SVG.
use crate::trace::Model;
use std::fmt::Write;

pub const FIELD_COLOURS: [&str; 6] = ["#3b6fd4", "#1f9d74", "#d9622b", "#9a4fc4", "#b58a00", "#c23a63"];

/// Semi-diameters for drawing: what rays need plus a rim, kept inside every curve.
pub fn rims(m: &Model, semi: &[f64]) -> Vec<f64> {
    let mut r = semi.to_vec();
    for (a, b) in m.lens.elements() {
        // One element or cemented group is one cylinder of glass.
        let top = (a..=b).map(|i| semi[i]).fold(0.0, f64::max) * 1.06;
        let mut h = (a..=b).map(|i| m.lens.surfaces[i].reach() * 0.995).fold(top, f64::min);
        // Do not let the drawn rims cross where the used part does not.
        let used = (a..=b).map(|i| semi[i]).fold(0.0, f64::max);
        for i in a..b {
            while h > used && m.sys.s[i].t + m.lens.surfaces[i + 1].sag(h) - m.lens.surfaces[i].sag(h) < 0.0 { h -= (top - used) / 20.0 + 1e-9; }
        }
        for v in &mut r[a..=b] { *v = h.max(used) }
    }
    r
}

/// The lens, its stop, the image plane and rays from each field. Every surface carries
/// `data-s` so that a page can make it draggable.
pub fn layout(m: &Model, width: f64) -> Result<String, String> {
    let semi = m.semis()?;
    let rim = rims(m, &semi);
    let l = &m.lens;
    let n = l.surfaces.len();
    let mut z = vec![0.0];
    for s in &m.sys.s { z.push(z.last().unwrap() + s.t); }
    let track = z[n];
    let ys: Vec<f64> = l.fields.iter().filter_map(|f| crate::analyse::chief_y(m, *f).ok()).collect();
    let tall = rim.iter().cloned().fold(0.0, f64::max).max(ys.iter().fold(0.0, |a, y| a.max(y.abs())));
    let lead = (0.16 * track.abs()).max(tall * 0.35);
    let (x0, x1) = (-lead - rim[0] * 0.1, track.max(z[n - 1]) + 0.06 * track.abs().max(tall));
    let k = width / (x1 - x0);
    let half = tall * 1.12 + 6.0 / k;
    let height = 2.0 * half * k;
    let px = |z: f64| (z - x0) * k;
    let py = |y: f64| (half - y) * k;
    let mut o = String::new();
    let _ = write!(o, "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {width:.0} {height:.0}\" data-k=\"{k:.6}\" class=\"layout\">");
    let _ = write!(o, "<line class=\"axis\" x1=\"0\" y1=\"{0:.2}\" x2=\"{width:.0}\" y2=\"{0:.2}\" stroke=\"#9aa3ad\" stroke-width=\"0.8\" stroke-dasharray=\"9 4 2 4\"/>", py(0.0));
    let arc = |i: usize, h: f64, up: bool| -> String {
        let s = &l.surfaces[i];
        let mut p = String::new();
        for j in 0..=40 {
            let y = h * (1.0 - j as f64 / 20.0) * if up { -1.0 } else { 1.0 };
            let _ = write!(p, "{}{:.2} {:.2}", if j == 0 { "" } else { "L" }, px(z[i] + s.sag(y.abs())), py(y));
        }
        p
    };
    for (a, b) in l.elements() {
        for i in a..b {
            let (nd, vd) = l.surfaces[i].glass.nd_vd();
            // Denser glass is drawn darker; flint is greener than crown.
            let fill = if vd > 50.0 { "#7fb2e5" } else { "#8fbf9f" };
            let _ = write!(o, "<path class=\"glass\" d=\"M{}L{}Z\" fill=\"{fill}\" fill-opacity=\"{:.2}\" stroke=\"none\"/>",
                arc(i, rim[i], false), arc(i + 1, rim[i + 1], true), (0.25 + (nd - 1.45) * 0.9).clamp(0.2, 0.75));
            let _ = write!(o, "<path class=\"edge\" d=\"M{0:.2} {1:.2}L{2:.2} {3:.2}M{0:.2} {4:.2}L{2:.2} {5:.2}\" stroke=\"#33404d\" stroke-width=\"1\" fill=\"none\"/>",
                px(z[i] + l.surfaces[i].sag(rim[i])), py(rim[i]), px(z[i + 1] + l.surfaces[i + 1].sag(rim[i + 1])), py(rim[i + 1]), py(-rim[i]), py(-rim[i + 1]));
        }
    }
    for (j, &f) in l.fields.iter().enumerate() {
        let col = FIELD_COLOURS[j % FIELD_COLOURS.len()];
        let chief = match m.aim(f, l.primary, 0.0, 0.0, None) { Ok(a) => a, Err(_) => continue };
        for p in [-1.0, -0.5, 0.0, 0.5, 1.0] {
            let Ok((r, h)) = m.aim(f, l.primary, 0.0, p, Some((&chief, [0.0, 0.0]))).and_then(|a| m.path(f, l.primary, a.xy)) else { continue };
            if !m.clear(&h) { continue }
            let dir = match l.object {
                None => (f.to_radians().sin(), f.to_radians().cos()),
                Some(d) => (h[0][1] - f, h[0][2] + d),
            };
            let from = x0.max(l.object.map_or(f64::NEG_INFINITY, |d| -d));
            let mut d = format!("M{:.2} {:.2}", px(from), py(h[0][1] - (h[0][2] - from) * dir.0 / dir.1));
            for (i, q) in h.iter().enumerate() { let _ = write!(d, "L{:.2} {:.2}", px(z[i] + q[2]), py(q[1])); }
            let _ = write!(d, "L{:.2} {:.2}", px(z[n]), py(r.p[1]));
            let _ = write!(o, "<path class=\"ray f{j}\" d=\"{d}\" stroke=\"{col}\" stroke-width=\"{}\" stroke-opacity=\"0.8\" fill=\"none\"/>", if p == 0.0 { 1.2 } else { 0.8 });
        }
    }
    for i in 0..n {
        let before = i > 0 && !l.surfaces[i - 1].glass.is_air();
        if before || !l.surfaces[i].glass.is_air() {
            let _ = write!(o, "<path class=\"surf\" data-s=\"{i}\" d=\"M{}\" stroke=\"#22303d\" stroke-width=\"1.4\" fill=\"none\"/>", arc(i, rim[i], false));
        }
    }
    let s = l.stop;
    let (sx, r) = (px(z[s] + l.surfaces[s].sag(m.first.stop_semi)), m.first.stop_semi);
    let top = (tall * 1.08).max(r * 1.2);
    let _ = write!(o, "<path class=\"stop\" d=\"M{sx:.2} {:.2}V{:.2}M{sx:.2} {:.2}V{:.2}\" stroke=\"#b3261e\" stroke-width=\"2.4\" fill=\"none\"/>", py(top), py(r), py(-r), py(-top));
    let _ = write!(o, "<line class=\"image\" x1=\"{0:.2}\" x2=\"{0:.2}\" y1=\"{1:.2}\" y2=\"{2:.2}\" stroke=\"#22303d\" stroke-width=\"1.6\"/>", px(z[n]), py(tall * 1.08), py(-tall * 1.08));
    o.push_str("</svg>");
    Ok(o)
}
