//! What the image looks like and which surface is to blame.
use crate::num::{Dual, Num};
use crate::trace::{Aim, D2, Fail, First, Model, Ray, Sys};
use std::f64::consts::PI;

// ---------------------------------------------------------------- third-order theory

/// Seidel sums of one surface, for the full aperture and the largest field:
/// spherical, coma, astigmatism, Petzval, distortion, axial colour, lateral colour.
pub type Seidel<T> = [T; 7];
pub const SEIDEL_NAMES: [&str; 7] = ["spherical", "coma", "astigm.", "Petzval", "distort.", "axial col", "lat. col"];

/// `span` holds the two wavelengths whose colour difference is measured.
pub fn seidel<T: Num>(sys: &Sys<T>, first: &First<T>, w: usize, span: (usize, usize), unit: f64) -> Vec<Seidel<T>> {
    let n = &sys.n[w];
    let (m, c) = (&first.marginal, &first.chief);
    let hb = |i: usize| c.h[i] * unit;
    let ub = |i: usize| c.u[i] * unit;
    // Lagrange invariant.
    let lag = (m.u[0] * hb(0) - ub(0) * m.h[0]) * n[0];
    (0..sys.s.len()).map(|i| {
        let s = &sys.s[i];
        let (n1, n2) = (n[i], n[i + 1]);
        let (h, hb) = (m.h[i], hb(i));
        let a = (h * s.c + m.u[i]) * n1;
        let b = (hb * s.c + ub(i)) * n1;
        let dun = m.u[i + 1] * (1.0 / n2) - m.u[i] * (1.0 / n1);
        let p = s.c * (1.0 / n2 - 1.0 / n1);
        let s1 = -(a * a * h * dun);
        let s2 = -(a * b * h * dun);
        let s3 = -(b * b * h * dun);
        let s4 = -(lag * lag * p);
        // Written so that nothing is divided by the marginal incidence angle.
        let s5 = -(b * b * b * h * (1.0 / (n2 * n2) - 1.0 / (n1 * n1))) + b * hb * p * (b * h - lag);
        let disp = |k: usize| (sys.n[span.0][k] - sys.n[span.1][k]) / n[k];
        let dd = disp(i + 1) - disp(i);
        let mut r = [s1, s2, s3, s4, s5, a * h * dd, b * h * dd];
        // Departure from a sphere acts like a thin plate at the vertex.
        let g = (s.a[0] * 8.0 + s.k * s.c * s.c * s.c) * (n2 - n1);
        if g.v() != 0.0 || !g.is_const() {
            r[0] += g * h * h * h * h;
            r[1] += g * h * h * h * hb;
            r[2] += g * h * h * hb * hb;
            r[4] += g * h * hb * hb * hb;
        }
        r
    }).collect()
}

/// Shortest and longest wavelength.
pub fn span(m: &Model) -> (usize, usize) {
    let w = &m.lens.waves;
    let by = |a: &usize, b: &usize| w[*a].0.total_cmp(&w[*b].0);
    ((0..w.len()).min_by(by).unwrap(), (0..w.len()).max_by(by).unwrap())
}

/// The field as a paraxial quantity: tan of the angle, or object height.
pub fn unit_field(m: &Model, f: f64) -> f64 {
    if m.sys.object.is_some() { f } else { f.to_radians().tan() }
}

pub fn seidel_of(m: &Model) -> Vec<Seidel<f64>> {
    seidel(&m.sys, &m.first, m.lens.primary, span(m), unit_field(m, m.lens.max_field()))
}

// ---------------------------------------------------------------- pupil sampling

/// Radii (as rho) and weights integrating exactly over the area of a disc: Gauss-Legendre in rho².
pub fn rings(n: usize) -> Vec<(f64, f64)> {
    (0..n).map(|i| {
        let mut x = (PI * (i as f64 + 0.75) / (n as f64 + 0.5)).cos();
        let mut dp = 1.0;
        for _ in 0..50 {
            let (mut p0, mut p1) = (1.0, x);
            for k in 2..=n {
                let p2 = ((2 * k - 1) as f64 * x * p1 - (k - 1) as f64 * p0) / k as f64;
                p0 = p1;
                p1 = p2;
            }
            if n == 1 { p0 = 1.0; }
            dp = n as f64 * (x * p1 - p0) / (x * x - 1.0);
            let dx = p1 / dp;
            x -= dx;
            if dx.abs() < 1e-15 { break; }
        }
        (((1.0 - x) / 2.0).sqrt(), 1.0 / ((1.0 - x * x) * dp * dp))
    }).collect()
}

/// Half-pupil sample (x ≥ 0) with weights adding to 1; the other half is its mirror image.
pub fn half_pupil(nr: usize, arms: usize) -> Vec<(f64, f64, f64)> {
    let mut v = vec![];
    for (rho, w) in rings(nr) {
        // Angles symmetric about the x axis, arms per half turn.
        for j in 0..arms {
            let a = -PI / 2.0 + PI * (j as f64 + 0.5) / arms as f64;
            v.push((rho * a.cos(), rho * a.sin(), w / arms as f64));
        }
    }
    v
}

#[derive(Clone, Debug, Default)]
pub struct Spot {
    /// (wave index, x, y), relative to the chief ray of the primary wavelength, in mm.
    pub pts: Vec<(usize, f64, f64)>,
    pub rms: f64,
    pub centroid: f64,
    /// Largest distance from the centroid.
    pub radius: f64,
    /// Fraction of the pupil that gets through.
    pub open: f64,
    /// Image height of the chief ray.
    pub y: f64,
}

struct Lit { wt: f64, x: f64, y: f64, sx: f64, sy: f64 }

/// Trace a half-pupil bundle of every wavelength; `None` weight entries were blocked.
fn bundle(m: &Model, f: f64, pupil: &[(f64, f64, f64)]) -> (Vec<Lit>, f64) {
    let mut out = vec![];
    let (mut sent, mut got) = (0.0, 0.0);
    for (w, &(_, ww)) in m.lens.waves.iter().enumerate() {
        let chief = m.aim(f, w, 0.0, 0.0, None).ok();
        for &(px, py, wt) in pupil {
            sent += wt * ww;
            let near = chief.as_ref().map(|c| (c, [0.0, 0.0]));
            if let Ok((a, (r, h))) = m.aim(f, w, px, py, near).and_then(|a| Ok((a, m.path(f, w, a.xy)?))) {
                if m.clear(&h) {
                    got += wt * ww;
                    // Light is spread evenly over the beam that enters, not over the stop.
                    let wt = wt * (a.inv[0][0] * a.inv[1][1] - a.inv[0][1] * a.inv[1][0]).abs();
                    out.push(Lit { wt: wt * ww, x: r.p[0], y: r.p[1], sx: r.d[0] / r.d[2], sy: r.d[1] / r.d[2] });
                }
            }
        }
    }
    (out, if sent > 0.0 { got / sent } else { 0.0 })
}

pub fn chief_y(m: &Model, f: f64) -> Result<f64, Fail> {
    let a = m.aim(f, m.lens.primary, 0.0, 0.0, None)?;
    Ok(m.shoot(f, m.lens.primary, a.xy)?.p[1])
}

fn hard(m: &Model) -> bool { m.lens.surfaces.iter().any(|s| s.semi.is_some()) }

/// Pupil sample good for integrals: exact quadrature if nothing is clipped, dense otherwise.
fn fine_pupil(m: &Model) -> Vec<(f64, f64, f64)> {
    if hard(m) { half_pupil(14, 24) } else { half_pupil(6, 8) }
}

pub fn spot(m: &Model, f: f64, draw: bool) -> Result<Spot, String> {
    let (l, open) = bundle(m, f, &fine_pupil(m));
    if l.is_empty() {
        return Err(format!("no light from field {f} reaches the image"));
    }
    let tot: f64 = l.iter().map(|r| r.wt).sum();
    let cy = l.iter().map(|r| r.wt * r.y).sum::<f64>() / tot;
    let ms = l.iter().map(|r| r.wt * (r.x * r.x + (r.y - cy).powi(2))).sum::<f64>() / tot;
    // The chief ray itself may be blocked; the centroid then stands in for it.
    let y = chief_y(m, f).unwrap_or(cy);
    let mut s = Spot { rms: ms.sqrt(), centroid: cy - y, open, y, ..Default::default() };
    let mut pts = vec![];
    let nr = if draw { 7 } else { 5 };
    for w in 0..m.lens.waves.len() {
        let near = m.aim(f, w, 0.0, 0.0, None).ok();
        for i in 0..=nr {
            let k = (6 * i).max(1);
            for j in 0..k {
                let a = 2.0 * PI * j as f64 / k as f64;
                let r = i as f64 / nr as f64;
                if let Ok((q, h)) = m.aim(f, w, r * a.sin(), r * a.cos(), near.as_ref().map(|c| (c, [0.0, 0.0]))).and_then(|a| m.path(f, w, a.xy)) {
                    if m.clear(&h) {
                        s.radius = s.radius.max(q.p[0].hypot(q.p[1] - cy));
                        pts.push((w, q.p[0], q.p[1] - y));
                    }
                }
            }
        }
    }
    if draw { s.pts = pts }
    Ok(s)
}

/// Root-mean-square spot radius over all fields.
pub fn overall(m: &Model) -> Result<f64, String> {
    let mut t = 0.0;
    for &f in &m.lens.fields {
        let r = spot_rms(m, f)?;
        t += r * r;
    }
    Ok((t / m.lens.fields.len() as f64).sqrt())
}
pub fn spot_rms(m: &Model, f: f64) -> Result<f64, String> {
    let (l, _) = bundle(m, f, &fine_pupil(m));
    if l.is_empty() { return Err(format!("no light from field {f} reaches the image")); }
    let tot: f64 = l.iter().map(|r| r.wt).sum();
    let cy = l.iter().map(|r| r.wt * r.y).sum::<f64>() / tot;
    Ok((l.iter().map(|r| r.wt * (r.x * r.x + (r.y - cy).powi(2))).sum::<f64>() / tot).sqrt())
}

/// How far to move the image plane for the smallest spots over all fields.
pub fn best_focus(m: &Model) -> f64 {
    let (mut a, mut b) = (0.0, 0.0);
    for &f in &m.lens.fields {
        let (l, _) = bundle(m, f, &fine_pupil(m));
        let tot: f64 = l.iter().map(|r| r.wt).sum();
        if tot == 0.0 { continue; }
        let my = l.iter().map(|r| r.wt * r.y).sum::<f64>() / tot;
        let ms = l.iter().map(|r| r.wt * r.sy).sum::<f64>() / tot;
        for r in &l {
            a += r.wt / tot * (r.sx * r.sx + (r.sy - ms).powi(2));
            b += r.wt / tot * (r.sx * r.x + (r.sy - ms) * (r.y - my));
        }
    }
    if a > 0.0 { -b / a } else { 0.0 }
}

// ---------------------------------------------------------------- fans and field plots

/// Transverse errors along the two pupil axes: (pupil coordinate, error), per wavelength.
pub struct Fan { pub tan: Vec<(f64, f64)>, pub sag: Vec<(f64, f64)> }

pub fn fans(m: &Model, f: f64, n: usize) -> Vec<Fan> {
    let y0 = chief_y(m, f).unwrap_or(0.0);
    (0..m.lens.waves.len()).map(|w| {
        let near = m.aim(f, w, 0.0, 0.0, None).ok();
        let run = |vertical: bool| (0..=n).filter_map(|i| {
            let p = 2.0 * i as f64 / n as f64 - 1.0;
            let (px, py) = if vertical { (0.0, p) } else { (p, 0.0) };
            let a = m.aim(f, w, px, py, near.as_ref().map(|c| (c, [0.0, 0.0]))).ok()?;
            let (r, h) = m.path(f, w, a.xy).ok()?;
            m.clear(&h).then(|| (p, if vertical { r.p[1] - y0 } else { r.p[0] }))
        }).collect();
        Fan { tan: run(true), sag: run(false) }
    }).collect()
}

/// Along the field: (field, image height, distortion fraction, tangential focus, sagittal focus).
/// The foci are where rays close to the chief ray cross, measured from the image plane.
pub struct FieldPoint { pub f: f64, pub y: f64, pub dist: f64, pub tan: f64, pub sag: f64 }

pub fn field_curve(m: &Model, n: usize) -> Vec<FieldPoint> {
    let top = m.lens.max_field();
    let w = m.lens.primary;
    (0..=n).filter_map(|i| {
        let f = top * (i as f64 / n as f64).max(1e-3);
        let a = m.aim(f, w, 0.0, 0.0, None).ok()?;
        let r = shoot2(m, f, w, a.xy).ok()?;
        let focus = |k: usize| -(r.p[k].d[k] / (r.d[k] / r.d[2]).d[k]);
        let id = m.ideal(f);
        Some(FieldPoint { f, y: r.p[1].v, dist: if id != 0.0 { r.p[1].v / id - 1.0 } else { 0.0 }, tan: focus(1), sag: focus(0) })
    }).collect()
}

/// A ray to the image together with its derivatives by the entrance point.
fn shoot2(m: &Model, f: f64, w: usize, xy: [f64; 2]) -> Result<Ray<D2>, Fail> {
    let r = m.sys2.launch(D2::c(m.first.ep), f, Dual::var(xy[0], 0), Dual::var(xy[1], 1));
    m.sys2.trace(w, r, m.count(), |_, _| {})
}

// ---------------------------------------------------------------- wave optics

/// Wavefront error at a pupil point, in waves; positive where the wave is ahead.
/// The reference sphere is centred on the chief ray's image and passes the exit pupil.
pub struct Wave { chief: f64, c: [f64; 2], r: f64, pub w: usize, aim: Aim, f: f64 }

impl Wave {
    pub fn new(m: &Model, f: f64, w: usize) -> Result<Wave, Fail> {
        let aim = m.aim(f, w, 0.0, 0.0, None)?;
        let r = m.shoot(f, w, aim.xy)?;
        let last = m.count();
        let (h, u) = (m.first.chief.h[last - 1], m.first.chief.u[last]);
        let t = m.sys.s[last - 1].t;
        let dist = if u.abs() < 1e-9 { 1e6 } else { t + h / u };
        let rad = (dist.abs() / r.d[2]).clamp(1e-3, 1e6);
        let mut s = Wave { chief: 0.0, c: [r.p[0], r.p[1]], r: rad, w, aim, f };
        s.chief = s.length(&r);
        Ok(s)
    }
    /// Optical length up to the reference sphere.
    fn length(&self, r: &Ray<f64>) -> f64 {
        let e = [r.p[0] - self.c[0], r.p[1] - self.c[1]];
        let ed = e[0] * r.d[0] + e[1] * r.d[1];
        r.opl - ed - (self.r * self.r - e[0] * e[0] - e[1] * e[1] + ed * ed).max(0.0).sqrt()
    }
    pub fn at(&self, m: &Model, px: f64, py: f64) -> Result<f64, Fail> {
        let a = m.aim(self.f, self.w, px, py, Some((&self.aim, [0.0, 0.0])))?;
        let (r, h) = m.path(self.f, self.w, a.xy)?;
        if !m.clear(&h) { return Err(Fail::Aim); }
        Ok((self.chief - self.length(&r)) / (m.lens.waves[self.w].0 * 1e-3))
    }
    /// RMS wavefront error in waves, with piston and tilt taken out.
    pub fn rms(&self, m: &Model) -> f64 {
        let v: Vec<(f64, f64, f64)> = fine_pupil(m).iter().filter_map(|&(x, y, wt)| self.at(m, x, y).ok().map(|o| (y, wt, o))).collect();
        let t: f64 = v.iter().map(|p| p.1).sum();
        if t == 0.0 { return f64::NAN; }
        let av = |f: &dyn Fn(&(f64, f64, f64)) -> f64| v.iter().map(|p| p.1 * f(p)).sum::<f64>() / t;
        let (my, mo) = (av(&|p| p.0), av(&|p| p.2));
        let (yy, yo, oo) = (av(&|p| (p.0 - my).powi(2)), av(&|p| (p.0 - my) * (p.2 - mo)), av(&|p| (p.2 - mo).powi(2)));
        (oo - yo * yo / yy).max(0.0).sqrt()
    }
}

/// One wavelength's exit pupil on a square grid of direction cosines at the image.
/// Each cell is one plane wave of the image-forming beam, so shifts in this grid are exactly
/// spatial frequencies and no small-angle approximation is made.
struct Pupil { half: usize, rows: usize, re: Vec<f64>, im: Vec<f64>, area: f64, power: f64, blur: f64 }

fn pupil(m: &Model, f: f64, w: usize, du: f64, c: [f64; 2]) -> Result<Pupil, Fail> {
    let lam = m.lens.waves[w].0 * 1e-3;
    let chief = m.aim(f, w, 0.0, 0.0, None)?;
    let rs = m.first.stop_semi;
    let (mut lo, mut hi, mut xm) = (f64::INFINITY, f64::NEG_INFINITY, 0f64);
    let mut any = false;
    for k in 0..24 {
        // Work inwards until a ray gets through, for vignetted or failing edges.
        let a = PI * k as f64 / 12.0;
        for r in [1.0, 0.9, 0.75, 0.5] {
            if let Ok(r) = m.aim(f, w, r * a.sin(), r * a.cos(), Some((&chief, [0.0, 0.0]))).and_then(|a| m.shoot(f, w, a.xy)) {
                lo = lo.min(r.d[1]); hi = hi.max(r.d[1]); xm = xm.max(r.d[0].abs());
                any = true;
                break;
            }
        }
    }
    if !any { return Err(Fail::Aim); }
    let half = (xm / du).ceil() as usize + 2;
    let j0 = (lo / du).floor() as i64 - 2;
    let rows = ((hi / du).ceil() as i64 + 2 - j0) as usize;
    let mut p = Pupil { half, rows, re: vec![0.0; half * rows], im: vec![0.0; half * rows], area: 0.0, power: 0.0, blur: 0.0 };
    let c0 = shoot2(m, f, w, chief.xy)?;
    let jac = |r: &Ray<D2>| {
        let j = [r.d[0].d, r.d[1].d];
        let det = j[0][0] * j[1][1] - j[0][1] * j[1][0];
        ([[j[1][1] / det, -j[0][1] / det], [-j[1][0] / det, j[0][0] / det]], 1.0 / det.abs())
    };
    let base = (chief.xy, jac(&c0).0, [c0.d[0].v, c0.d[1].v]);
    let mut near = base;
    for j in 0..rows {
        let my = (j0 + j as i64) as f64 * du;
        for i in 0..half {
            let goal = [(i as f64 + 0.5) * du, my];
            let mut solved = None;
            for start in [near, base] {
                let (mut xy, mut inv, mut at) = start;
                for _ in 0..12 {
                    let e = [goal[0] - at[0], goal[1] - at[1]];
                    if e[0].hypot(e[1]) < 1e-12 { break; }
                    xy = [xy[0] + inv[0][0] * e[0] + inv[0][1] * e[1], xy[1] + inv[1][0] * e[0] + inv[1][1] * e[1]];
                    let mut hits = Vec::with_capacity(m.count());
                    let r = m.sys2.launch(D2::c(m.first.ep), f, Dual::var(xy[0], 0), Dual::var(xy[1], 1));
                    let Ok(r) = m.sys2.trace(w, r, m.count(), |_, q| hits.push(*q)) else { break };
                    let (iv, amp) = jac(&r);
                    inv = iv;
                    at = [r.d[0].v, r.d[1].v];
                    if (goal[0] - at[0]).hypot(goal[1] - at[1]) < 1e-9 {
                        solved = Some((xy, inv, at, r, amp, hits));
                        break;
                    }
                }
                if solved.is_some() { break; }
            }
            let Some((xy, inv, at, r, amp, hits)) = solved else { continue };
            near = (xy, inv, at);
            // Share of the cell inside every aperture, from the distance to the nearest rim.
            let mut cover = 1f64;
            for (k, q) in hits.iter().enumerate() {
                let lim = if k == m.sys.stop { Some(rs) } else { None };
                for lim in [lim, m.lens.surfaces[k].semi].into_iter().flatten() {
                    let rho = (q[0] * q[0] + q[1] * q[1]).sqrt();
                    if rho.v > 1e-9 {
                        // d rho / d(direction cosines)
                        let g = [rho.d[0] * inv[0][0] + rho.d[1] * inv[1][0], rho.d[0] * inv[0][1] + rho.d[1] * inv[1][1]];
                        cover = cover.min((0.5 + (lim - rho.v) / (g[0].hypot(g[1]) * du)).clamp(0.0, 1.0));
                    }
                }
            }
            if cover <= 0.0 { continue; }
            let e = [r.p[0].v - c[0], r.p[1].v - c[1]];
            // Phase of this plane wave at the reference point.
            let ph = 2.0 * PI / lam * (r.opl.v - c0.opl.v - e[0] * r.d[0].v - e[1] * r.d[1].v);
            let a = amp.sqrt() * cover;
            let k = j * half + i;
            p.re[k] = a * ph.cos();
            p.im[k] = a * ph.sin();
            p.area += 2.0 * cover * du * du;
            p.power += 2.0 * amp * cover;
            p.blur = p.blur.max(e[0].abs()).max(e[1].abs());
        }
    }
    if p.power == 0.0 { return Err(Fail::Aim); }
    Ok(p)
}

impl Pupil {
    fn at(&self, i: i64, j: usize) -> (f64, f64) {
        // Mirror symmetry: column -1 equals column 0.
        let i = if i < 0 { -1 - i } else { i } as usize;
        if i >= self.half { return (0.0, 0.0); }
        (self.re[j * self.half + i], self.im[j * self.half + i])
    }
    /// Autocorrelation for a shift of s cells, sagittal (x) or tangential (y).
    fn otf(&self, s: usize, tangential: bool) -> (f64, f64) {
        let (mut re, mut im) = (0.0, 0.0);
        let h = self.half as i64;
        for j in 0..self.rows {
            if tangential {
                if j + s >= self.rows { break; }
                for i in 0..h {
                    let (a, b) = (self.at(i, j), self.at(i, j + s));
                    re += 2.0 * (a.0 * b.0 + a.1 * b.1);
                    im += 2.0 * (a.1 * b.0 - a.0 * b.1);
                }
            } else {
                for i in -h..h - s as i64 {
                    let (a, b) = (self.at(i, j), self.at(i + s as i64, j));
                    re += a.0 * b.0 + a.1 * b.1;
                    im += a.1 * b.0 - a.0 * b.1;
                }
            }
        }
        (re, im)
    }
}

/// Diffraction MTF of all wavelengths together.
#[derive(Clone, Debug)]
pub struct Mtf {
    /// Cycles per mm between samples.
    pub step: f64,
    /// Complex transfer function; its size is the MTF.
    pub tan: Vec<(f64, f64)>,
    pub sag: Vec<(f64, f64)>,
    /// Solid angle of the beam times cosine: proportional to image brightness.
    pub area: f64,
    /// False if the blur is too large for the sampling, so high frequencies are doubtful.
    pub sound: bool,
}

pub fn mtf(m: &Model, f: f64, n: usize) -> Result<Mtf, String> {
    let bad = |e: Fail| format!("field {f}: {e}");
    let waves = &m.lens.waves;
    let long = waves.iter().map(|w| w.0).fold(0.0, f64::max) * 1e-3;
    let last = m.count();
    let na = m.first.marginal.u[last].abs();
    let na = na / (1.0 + na * na).sqrt();
    let yc = chief_y(m, f).map_err(bad)?;
    let most_n = n * 5 / 2;
    let mut n = n;
    loop {
        let step = 2.0 * na / n as f64 / long;
        let ps = waves.iter().enumerate().map(|(w, v)| pupil(m, f, w, step * v.0 * 1e-3, [0.0, yc]).map(|p| (p, v.1)))
            .collect::<Result<Vec<_>, _>>().map_err(bad)?;
        let blur = ps.iter().map(|p| p.0.blur).fold(0.0, f64::max);
        // The curve wiggles faster the larger the blur, so sample finely enough to follow it.
        let fine = 2.0 * blur * step;
        let sound = fine < 0.9;
        if fine > 0.35 && n < most_n {
            n = ((n as f64 * (fine / 0.33).max(1.2)) as usize).min(most_n);
            continue;
        }
        let most = ps.iter().map(|(p, _)| p.rows.max(2 * p.half)).max().unwrap();
        // Energy: every wavelength enters with its own weight.
        let run = |t: bool| (0..=most).map(|s| {
            if s == 0 { return (1.0, 0.0); }
            let (mut re, mut im, mut tot) = (0.0, 0.0, 0.0);
            for (p, w) in &ps {
                let o = p.otf(s, t);
                re += w * o.0 / p.power;
                im += w * o.1 / p.power;
                tot += w;
            }
            (re / tot, im / tot)
        }).collect::<Vec<_>>();
        let area = ps.iter().map(|(p, w)| p.area * w).sum::<f64>() / ps.iter().map(|p| p.1).sum::<f64>();
        return Ok(Mtf { step, tan: run(true), sag: run(false), area, sound });
    }
}

/// MTF at a frequency, by cubic interpolation of the complex transfer function.
pub fn sample(c: &[(f64, f64)], step: f64, freq: f64) -> f64 {
    let x = freq / step;
    let i = x.floor() as i64;
    let t = x - i as f64;
    let g = |k: i64| if k < c.len() as i64 { c[k as usize] } else { (0.0, 0.0) };
    // The curve has a kink at zero, so the first cell extrapolates from its right side.
    let left = if i > 0 { g(i - 1) } else { let (p, q, r) = (g(0), g(1), g(2)); (3.0 * p.0 - 3.0 * q.0 + r.0, 3.0 * p.1 - 3.0 * q.1 + r.1) };
    let (b, d, e) = (g(i), g(i + 1), g(i + 2));
    let mix = |a: f64, b: f64, d: f64, e: f64| b + 0.5 * t * (d - a + t * (2.0 * a - 5.0 * b + 4.0 * d - e + t * (3.0 * (b - d) + e - a)));
    mix(left.0, b.0, d.0, e.0).hypot(mix(left.1, b.1, d.1, e.1)).min(1.0)
}

/// MTF of a perfect lens with a round pupil.
pub fn perfect_mtf(freq: f64, na: f64, lam_um: f64) -> f64 {
    let v = freq * lam_um * 1e-3 / (2.0 * na);
    if v >= 1.0 { 0.0 } else { 2.0 / PI * (v.acos() - v * (1.0 - v * v).sqrt()) }
}
