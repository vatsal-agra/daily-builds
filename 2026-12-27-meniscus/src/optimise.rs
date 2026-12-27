//! Damped least squares on exact derivatives, with the focal length as a true constraint.
use crate::analyse::{half_pupil, seidel, span, unit_field};
use crate::glass::{catalogue, Glass};
use crate::lens::{Aperture, Lens};
use crate::num::{Dual, Num};
use crate::trace::{Aim, First, Model, Sys};

/// Derivatives carried per pass; more variables take more passes.
const CH: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Var { C(usize), T(usize), K(usize), A(usize, usize) }

#[derive(Clone, Debug)]
pub struct Opts {
    /// Focal length to hold (or magnification for a near object). None: keep the present one.
    pub target: Option<f64>,
    /// How much a distortion of 1 mm counts against a spot radius of 1 mm.
    pub distortion: f64,
    pub iters: usize,
    /// Try other glasses where the lens marks them with ~.
    pub glasses: bool,
    /// Random kicks to escape a local minimum.
    pub hops: usize,
    pub seed: u64,
}
impl Default for Opts {
    fn default() -> Self { Opts { target: None, distortion: 0.05, iters: 200, glasses: true, hops: 0, seed: 1 } }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Kind { Third, Real }

pub struct Task {
    pub base: Lens,
    sys: Sys<f64>,
    pub vars: Vec<Var>,
    target: f64,
    f: f64,
    pupil: Vec<(f64, f64, f64)>,
    axis: Vec<(f64, f64, f64)>,
    dist: f64,
    lim: [f64; 5],
    thick: Vec<f64>,
    kind: Kind,
}

/// Variables marked in the lens.
pub fn marked(l: &Lens) -> Vec<Var> {
    let mut v = vec![];
    let mut before = false;
    for (i, s) in l.surfaces.iter().enumerate() {
        // Curving an interface between air and air does nothing.
        let works = before || !s.glass.is_air();
        if s.vary_c && works { v.push(Var::C(i)) }
        if s.vary_k && works { v.push(Var::K(i)) }
        for j in 0..4 { if s.vary_a[j] && works { v.push(Var::A(i, j)) } }
        if s.vary_t { v.push(Var::T(i)) }
        before = !s.glass.is_air();
    }
    v
}

/// Mark every curvature and spacing (and glass) as free.
pub fn mark_all(l: &mut Lens, glass: bool) {
    let mut before = false;
    for s in l.surfaces.iter_mut() {
        s.vary_c = before || !s.glass.is_air();
        s.vary_t = true;
        s.vary_glass = glass && !s.glass.is_air();
        before = !s.glass.is_air();
    }
}

struct Eval<T> { r: Vec<T>, c: T }

impl Task {
    pub fn new(l: &Lens, kind: Kind, o: &Opts) -> Result<Task, String> {
        let mut base = l.clone();
        let mut sys = Sys::new(&base);
        // A free back distance starts at the focus and is then an ordinary number.
        if base.focus && base.surfaces.last().unwrap().vary_t {
            base.focus = false;
            base.surfaces.last_mut().unwrap().t = sys.s.last().unwrap().t;
        }
        let vars = marked(&base);
        for v in &vars { if let Var::A(i, _) = v { sys.s[*i].asph = true } }
        let first = First::new(&sys, base.primary, base.aperture)?;
        let now = if base.object.is_some() { first.mag } else { first.efl };
        let target = o.target.unwrap_or(now);
        if target == 0.0 || !target.is_finite() { return Err("the focal length to hold must be a non-zero number".into()); }
        if target * now < 0.0 { return Err("this lens has the opposite sign of power from the one asked for".into()); }
        let f = if base.object.is_some() { first.efl.abs() } else { target.abs() };
        let d = match base.aperture { Aperture::Epd(e) => e, Aperture::FNumber(n) if base.object.is_none() => f / n, _ => first.epd.abs() };
        let li = &base.limits;
        let track: f64 = sys.s.iter().map(|s| s.t).sum();
        let lim = [li.centre.unwrap_or(0.08 * d), li.edge.unwrap_or(0.06 * d), li.air.unwrap_or(0.015 * d),
            li.length.unwrap_or(track.max(if base.object.is_some() { 6.0 } else { 2.5 } * f)), li.back.unwrap_or(0.02 * f)];
        let thick = base.surfaces.iter().map(|s| s.t.max(0.2 * f)).collect();
        let asph = vars.iter().any(|v| matches!(v, Var::A(..) | Var::K(_)));
        let fast = d / f > 0.4;
        let nr = if asph || fast { 5 } else { 3 };
        let arms = if asph || fast { 6 } else { 4 };
        Ok(Task {
            pupil: half_pupil(nr, arms),
            axis: crate::analyse::rings(nr).into_iter().map(|(r, w)| (0.0, r, w)).collect(),
            base, sys, vars, target, f, dist: o.distortion, lim, thick, kind,
        })
    }

    fn unit(&self, v: Var) -> f64 {
        match v { Var::C(_) => 1.0 / self.f, Var::T(_) => self.f, Var::K(_) => 1.0, Var::A(_, j) => self.f.powi(-(3 + 2 * j as i32)) }
    }
    pub fn start(&self) -> Vec<f64> {
        self.vars.iter().map(|&v| match v {
            Var::C(i) => self.sys.s[i].c, Var::T(i) => self.sys.s[i].t, Var::K(i) => self.sys.s[i].k, Var::A(i, j) => self.sys.s[i].a[j],
        } / self.unit(v)).collect()
    }
    pub fn lens(&self, x: &[f64]) -> Lens {
        let mut l = self.base.clone();
        for (&v, x) in self.vars.iter().zip(x) {
            let y = x * self.unit(v);
            match v { Var::C(i) => l.surfaces[i].c = y, Var::T(i) => l.surfaces[i].t = y, Var::K(i) => l.surfaces[i].k = y, Var::A(i, j) => l.surfaces[i].a[j] = y }
        }
        l
    }
    fn build<const N: usize>(&self, x: &[f64], from: usize) -> Sys<Dual<N>> {
        let mut s: Sys<Dual<N>> = self.sys.lift();
        for (i, (&v, x)) in self.vars.iter().zip(x).enumerate() {
            let u = self.unit(v);
            let mut y = Dual::c(x * u);
            if i >= from && i < from + N { y.d[i - from] = u }
            match v { Var::C(i) => s.s[i].c = y, Var::T(i) => s.s[i].t = y, Var::K(i) => s.s[i].k = y, Var::A(i, j) => s.s[i].a[j] = y }
        }
        if self.base.focus { s.solve_focus(self.base.primary) }
        s
    }
    fn plain(&self, x: &[f64]) -> Sys<f64> {
        let mut s = self.sys.clone();
        for (&v, x) in self.vars.iter().zip(x) {
            let y = x * self.unit(v);
            match v { Var::C(i) => s.s[i].c = y, Var::T(i) => s.s[i].t = y, Var::K(i) => s.s[i].k = y, Var::A(i, j) => s.s[i].a[j] = y }
        }
        if self.base.focus { s.solve_focus(self.base.primary) }
        s
    }

    fn rays(&self, field: f64) -> &[(f64, f64, f64)] { if field == 0.0 { &self.axis } else { &self.pupil } }

    fn aims(&self, sys: &Sys<f64>) -> Option<Vec<Vec<Aim>>> {
        let m = Model::from_sys(&self.base, sys.clone()).ok()?;
        self.base.fields.iter().map(|&f| {
            let chief = m.aim(f, self.base.primary, 0.0, 0.0, None).ok()?;
            let mut v = vec![chief];
            for &(px, py, _) in self.rays(f) { v.push(m.aim(f, self.base.primary, px, py, Some((&chief, [0.0, 0.0]))).ok()?) }
            Some(v)
        }).collect()
    }

    fn eval<T: Num>(&self, sys: &Sys<T>, aims: &[Vec<Aim>], exact: bool) -> Option<Eval<T>> {
        let p = self.base.primary;
        let first = First::new(sys, p, self.base.aperture).ok()?;
        let n = sys.s.len();
        let mut r = Vec::with_capacity(200);
        match self.kind {
            Kind::Third => self.third(sys, &first, &mut r),
            Kind::Real => {
                let nf = self.base.fields.len() as f64;
                let wt: f64 = self.base.waves.iter().map(|w| w.1).sum();
                for (&f, aims) in self.base.fields.iter().zip(aims) {
                    let rays = self.rays(f);
                    let mut pts = Vec::with_capacity(rays.len() * self.base.waves.len());
                    let mut mean = T::c(0.0);
                    for (k, a) in aims.iter().enumerate() {
                        let (px, py, w) = if k == 0 { (0.0, 0.0, 0.0) } else { rays[k - 1] };
                        let mut xy = [T::c(a.xy[0]), T::c(a.xy[1])];
                        if !exact {
                            // The entrance point moves with the design. One Newton step in dual
                            // numbers from the solved point gives that motion exactly.
                            let q = sys.trace(p, sys.launch(first.ep, f, xy[0], xy[1]), sys.stop, |_, _| {}).ok()?;
                            let e = [q.p[0] - first.stop_semi * px, q.p[1] - first.stop_semi * py];
                            xy = [xy[0] - e[0] * a.inv[0][0] - e[1] * a.inv[0][1], xy[1] - e[0] * a.inv[1][0] - e[1] * a.inv[1][1]];
                        }
                        let ray = sys.launch(first.ep, f, xy[0], xy[1]);
                        if k == 0 {
                            if f != 0.0 && self.dist > 0.0 {
                                let q = sys.trace(p, ray, n, |_, _| {}).ok()?;
                                let ideal = if sys.object.is_none() { self.target * f.to_radians().tan() } else { self.target * f };
                                r.push((q.p[1] - ideal) * (self.dist / nf.sqrt()));
                            }
                            continue;
                        }
                        for (i, wv) in self.base.waves.iter().enumerate() {
                            let q = sys.trace(i, ray, n, |_, _| {}).ok()?;
                            let w = w * wv.1 / wt;
                            if f != 0.0 { mean += q.p[1] * w }
                            pts.push((q.p[0], q.p[1], w));
                        }
                    }
                    for (x, y, w) in pts {
                        let s = (w / nf).sqrt();
                        if f != 0.0 { r.push(x * s) }
                        r.push((y - mean) * s);
                    }
                }
            }
        }
        self.walls(sys, &first, &mut r);
        let c = (if sys.object.is_some() { first.mag } else { first.efl }) * (1.0 / self.target) - 1.0;
        (r.iter().all(|x| x.v().is_finite()) && c.v().is_finite()).then_some(Eval { r, c })
    }

    /// Third-order errors as image-plane distances, plus a small charge on every surface's own
    /// share, which favours lenses that bend light gently.
    fn third<T: Num>(&self, sys: &Sys<T>, first: &First<T>, r: &mut Vec<T>) {
        let m = Model::from_sys(&self.base, self.sys.clone());
        let (sp, uf) = match &m { Ok(m) => (span(m), unit_field(m, self.base.max_field())), Err(_) => return };
        let s = seidel(sys, first, self.base.primary, sp, uf);
        let k = T::c(0.5) / first.marginal.u.last().unwrap().abs();
        let wt: [f64; 7] = [1.0, 2.0, 2.0, 1.0, 0.0, 1.5, 1.5];
        for j in 0..7 {
            let mut t = T::c(0.0);
            for q in &s {
                t += q[j];
                if j != 3 { r.push(q[j] * k * (0.05 * wt[j].max(0.3))) }
            }
            if j == 4 { r.push(t * k * (2.0 * self.dist)) } else { r.push(t * k * wt[j]) }
        }
    }

    /// Penalties for lenses nobody could make.
    fn walls<T: Num>(&self, sys: &Sys<T>, first: &First<T>, r: &mut Vec<T>) {
        let uf = if sys.object.is_some() { self.base.max_field() } else { self.base.max_field().to_radians().tan() }.abs();
        let n = sys.s.len();
        let semi: Vec<T> = (0..n).map(|i| (first.marginal.h[i].abs() + first.chief.h[i].abs() * uf) * 1.05).collect();
        let mut least = |x: T, lim: f64| if x.v() < lim { r.push((x - lim) * 0.5) } else { r.push(T::c(0.0)) };
        let mut total = T::c(0.0);
        for i in 0..n {
            let s = &sys.s[i];
            total += s.t;
            let q = |s: &crate::trace::Srf<T>, h: T| (s.k + 1.0) * s.c * s.c * h * h;
            least(-q(s, semi[i]) * self.f, -0.85 * self.f);
            if i + 1 == n {
                if !matches!(self.vars.last(), Some(Var::T(k)) if *k == i) && !self.base.focus { continue; }
                least(s.t, self.lim[4]);
                continue;
            }
            let glass = !self.base.surfaces[i].glass.is_air();
            let (cl, el) = if glass { (self.lim[0], self.lim[1]) } else { (self.lim[2], self.lim[2]) };
            least(s.t, cl);
            let h = if semi[i].v() > semi[i + 1].v() { semi[i] } else { semi[i + 1] };
            let sag = |s: &crate::trace::Srf<T>| {
                let k = q(s, h);
                let root = if k.v() < 0.96 { (T::c(1.0) - k).sqrt() } else { T::c(0.2) };
                let h2 = h * h;
                s.c * h2 / (root + 1.0) + h2 * h2 * (s.a[0] + h2 * (s.a[1] + h2 * (s.a[2] + h2 * s.a[3])))
            };
            least(s.t + sag(&sys.s[i + 1]) - sag(s), el);
            if glass { least(-s.t, -self.thick[i]) }
        }
        least(-total, -self.lim[3]);
    }

    /// Largest amount, in mm, by which a limit on thickness or length is broken.
    pub fn breach(&self) -> f64 {
        let mut r = vec![];
        match First::new(&self.sys, self.base.primary, self.base.aperture) {
            Ok(f) => self.walls(&self.sys, &f, &mut r),
            Err(_) => return f64::INFINITY,
        }
        r.iter().fold(0.0, |a: f64, b| a.max(b.abs() / 0.5))
    }

    /// Sum of squares and constraint error.
    pub fn cost(&self, x: &[f64]) -> Option<(f64, f64)> {
        let s = self.plain(x);
        let aims = if self.kind == Kind::Real { self.aims(&s)? } else { vec![] };
        let e = self.eval(&s, &aims, true)?;
        Some((e.r.iter().map(|r| r * r).sum(), e.c))
    }

    /// Residuals, their Jacobian (by variable), the constraint and its gradient.
    #[allow(clippy::type_complexity)]
    pub fn jacobian(&self, x: &[f64]) -> Option<(Vec<f64>, Vec<Vec<f64>>, f64, Vec<f64>)> {
        let aims = if self.kind == Kind::Real { self.aims(&self.plain(x))? } else { vec![] };
        let (mut r, mut c) = (vec![], 0.0);
        let mut j = vec![vec![]; x.len()];
        let mut jc = vec![0.0; x.len()];
        let mut from = 0;
        while from < x.len().max(1) {
            let e = self.eval(&self.build::<CH>(x, from), &aims, false)?;
            if from == 0 { r = e.r.iter().map(|v| v.v).collect(); c = e.c.v; }
            for k in from..(from + CH).min(x.len()) {
                j[k] = e.r.iter().map(|v| v.d[k - from]).collect();
                jc[k] = e.c.d[k - from];
            }
            from += CH;
        }
        Some((r, j, c, jc))
    }

    /// Returns the best point and its cost.
    pub fn solve(&self, x0: &[f64], iters: usize, mut watch: impl FnMut(f64)) -> Option<(Vec<f64>, f64)> {
        let heavy = (0.05 * self.f).powi(2);
        let phi = |c: (f64, f64)| c.0 + heavy * c.1 * c.1;
        let n = x0.len();
        let mut x = x0.to_vec();
        let mut best = phi(self.cost(&x)?);
        if n == 0 { return Some((x, best)); }
        let mut lam = 1e-2;
        let mut slow = 0;
        'outer: for _ in 0..iters {
            let Some((r, j, c, jc)) = self.jacobian(&x) else { break };
            let mut h = vec![vec![0.0; n + 2]; n + 1];
            for a in 0..n {
                for b in a..n {
                    let s: f64 = j[a].iter().zip(&j[b]).map(|(p, q)| p * q).sum();
                    h[a][b] = s;
                    h[b][a] = s;
                }
                h[a][n + 1] = -j[a].iter().zip(&r).map(|(p, q)| p * q).sum::<f64>();
                h[a][n] = jc[a];
                h[n][a] = jc[a];
            }
            h[n][n + 1] = -c;
            let mean = (0..n).map(|a| h[a][a]).sum::<f64>() / n as f64;
            loop {
                let mut g = h.clone();
                for a in 0..n { g[a][a] += lam * (h[a][a] + 1e-4 * mean) + 1e-18; }
                // A cautious step also asks for only part of the way back to the constraint.
                g[n][n + 1] = -c / (1.0 + 10.0 * lam);
                if jc.iter().all(|v| v.abs() < 1e-14) { g[n][n] = 1.0; }
                if let Some(d) = gauss(g) {
                    let big = d[..n].iter().fold(0f64, |a, b| a.max(b.abs()));
                    let s = if big > 0.6 { 0.6 / big } else { 1.0 };
                    let y: Vec<f64> = x.iter().zip(&d).map(|(a, b)| a + s * b).collect();
                    if let Some(v) = self.cost(&y).map(phi) {
                        if v < best {
                            slow = if best - v < 1e-5 * best { slow + 1 } else { 0 };
                            best = v;
                            x = y;
                            watch(best);
                            lam = (lam / 5.0).max(1e-12);
                            if slow >= 4 { break 'outer; }
                            break;
                        }
                    }
                }
                lam *= 4.0;
                if lam > 1e8 { break 'outer; }
            }
        }
        Some((x, best))
    }
}

fn gauss(mut a: Vec<Vec<f64>>) -> Option<Vec<f64>> {
    let n = a.len();
    for i in 0..n {
        let p = (i..n).max_by(|&x, &y| a[x][i].abs().total_cmp(&a[y][i].abs()))?;
        if !(a[p][i].abs() > 1e-300) { return None; }
        a.swap(i, p);
        let (top, rest) = a.split_at_mut(i + 1);
        let top = &top[i];
        for row in rest {
            let f = row[i] / top[i];
            if f != 0.0 { for k in i..=n { row[k] -= f * top[k]; } }
        }
    }
    let mut x = vec![0.0; n];
    for i in (0..n).rev() {
        let s: f64 = (i + 1..n).map(|k| a[i][k] * x[k]).sum();
        x[i] = (a[i][n] - s) / a[i][i];
        if !x[i].is_finite() { return None; }
    }
    Some(x)
}

/// Small deterministic generator (xorshift64* seeded by splitmix).
#[derive(Clone)]
pub struct Rng(u64);
impl Rng {
    pub fn new(seed: u64) -> Rng {
        let mut z = seed.wrapping_add(0x9e3779b97f4a7c15);
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        Rng((z ^ (z >> 31)) | 1)
    }
    pub fn next(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545f4914f6cdd1d) >> 11) as f64 / (1u64 << 53) as f64
    }
    pub fn range(&mut self, a: f64, b: f64) -> f64 { a + (b - a) * self.next() }
    pub fn below(&mut self, n: usize) -> usize { ((self.next() * n as f64) as usize).min(n - 1) }
    pub fn normal(&mut self) -> f64 { (-2.0 * (1.0 - self.next()).ln()).sqrt() * (2.0 * std::f64::consts::PI * self.next()).cos() }
}

#[derive(Clone, Debug)]
pub struct Report {
    pub before: Option<f64>,
    pub after: f64,
    pub swaps: Vec<String>,
    pub vars: usize,
    /// Millimetres by which the worst limit is still broken.
    pub breach: f64,
}

fn shrink(l: &Lens, s: f64) -> Lens {
    let mut l = l.clone();
    l.aperture = match l.aperture { Aperture::FNumber(f) => Aperture::FNumber(f / s), Aperture::Epd(e) => Aperture::Epd(e * s) };
    for f in &mut l.fields { *f *= s }
    l
}

/// One descent from the lens as it stands. If rays fail at full size, start with a narrower
/// beam and field and open up. Returns the lens and its merit.
pub fn descend(l: &Lens, o: &Opts, watch: &mut dyn FnMut(f64)) -> Result<(Lens, f64), String> {
    let mut cur = l.clone();
    let mut size = 0.0;
    for s in [1.0, 0.75, 0.55, 0.35, 0.2] {
        let t = Task::new(&shrink(&cur, s), Kind::Real, o)?;
        if t.cost(&t.start()).is_some() { size = s; break; }
    }
    if size == 0.0 { return Err("rays do not get through this lens even with a small beam".into()); }
    loop {
        let t = Task::new(&shrink(&cur, size), Kind::Real, o)?;
        let full = size >= 1.0;
        let (x, c) = t.solve(&t.start(), if full { o.iters } else { 15 }, &mut *watch).ok_or("rays stopped getting through while optimising")?;
        let mut got = t.lens(&x);
        got.aperture = cur.aperture;
        got.fields = cur.fields.clone();
        cur = got;
        if full {
            // Exact focal length by scaling, which changes nothing else.
            if cur.object.is_none() {
                let f = First::new(&Sys::new(&cur), cur.primary, cur.aperture)?.efl;
                cur.scale(o.target.unwrap_or(t.target) / f);
            }
            return Ok((cur, c));
        }
        // Open up as far as rays allow; give up when that is no longer real progress.
        let from = size;
        size = (size * 1.3).min(1.0);
        loop {
            let t = Task::new(&shrink(&cur, size), Kind::Real, o)?;
            if t.cost(&t.start()).is_some() { break; }
            size = from + (size - from) * 0.6;
            if size < from * 1.03 { return Err("rays stopped getting through while opening the lens up".into()); }
        }
    }
}

/// Glasses close to g in index and dispersion, nearest first.
pub fn neighbours(g: &Glass, waves: &[(f64, f64)], n: usize) -> Vec<Glass> {
    let (nd, vd) = g.nd_vd();
    let mut v: Vec<(f64, usize)> = catalogue().iter().enumerate()
        .filter(|(_, e)| e.group == "schott" || e.name == "F2" || e.name == "F5" || e.name == "LF5" || e.name == "LLF1")
        .filter(|(i, e)| Glass::Cat(*i) != *g && waves.iter().all(|w| w.0 >= e.lo && w.0 <= e.hi))
        .map(|(i, e)| (((e.nd - nd) / 0.05).powi(2) + ((e.vd - vd) / 6.0).powi(2), i)).collect();
    v.sort_by(|a, b| a.0.total_cmp(&b.0));
    v.into_iter().take(n).map(|x| Glass::Cat(x.1)).collect()
}

/// Replace a glass, bending its faces so that the element keeps its power.
fn swap(l: &Lens, i: usize, g: &Glass) -> Lens {
    let mut l = l.clone();
    let lam = l.waves[l.primary].0;
    let r = (l.surfaces[i].glass.n(lam) - 1.0) / (g.n(lam) - 1.0);
    if i > 0 && l.surfaces[i - 1].glass.is_air() && l.surfaces[i].vary_c { l.surfaces[i].c *= r }
    if l.surfaces[i + 1].glass.is_air() && l.surfaces[i + 1].vary_c { l.surfaces[i + 1].c *= r }
    l.surfaces[i].glass = g.clone();
    l
}

/// Improve each free glass in turn until no neighbour is better.
pub fn swap_glasses(l: &Lens, merit: f64, o: &Opts, reach: usize, rounds: usize, log: &mut Vec<String>) -> (Lens, f64) {
    let (mut cur, mut best) = (l.clone(), merit);
    let quick = Opts { iters: 12, ..o.clone() };
    for _ in 0..rounds {
        let mut moved = false;
        for i in 0..cur.surfaces.len() {
            if !cur.surfaces[i].vary_glass { continue; }
            let mut tries: Vec<(f64, Lens)> = neighbours(&cur.surfaces[i].glass, &cur.waves, reach).iter()
                .filter_map(|g| descend(&swap(&cur, i, g), &quick, &mut |_| {}).ok()).map(|(l, c)| (c, l)).collect();
            tries.sort_by(|a, b| a.0.total_cmp(&b.0));
            if let Some((_, t)) = tries.into_iter().next() {
                if let Ok((t, c)) = descend(&t, &Opts { iters: 40, ..o.clone() }, &mut |_| {}) {
                    if c < best * 0.995 {
                        log.push(format!("{} -> {}", cur.surfaces[i].glass.name(), t.surfaces[i].glass.name()));
                        cur = t;
                        best = c;
                        moved = true;
                    }
                }
            }
        }
        if !moved { break; }
    }
    (cur, best)
}

pub fn optimise(l: &Lens, o: &Opts, watch: &mut dyn FnMut(f64)) -> Result<(Lens, Report), String> {
    let mut l = l.clone();
    if marked(&l).is_empty() && !l.surfaces.iter().any(|s| s.vary_glass) {
        return Err("nothing to change: mark numbers with ~ (like `s 50~ 3 N-BK7~`) or free everything with --all".into());
    }
    let before = Model::new(&l).ok().and_then(|m| crate::analyse::overall(&m).ok());
    // Keep the present focal length through every stage.
    let mut o = o.clone();
    if o.target.is_none() {
        let f = First::new(&Sys::new(&l), l.primary, l.aperture)?;
        o.target = Some(if l.object.is_some() { f.mag } else { f.efl });
    }
    let vars = marked(&l).len();
    let (mut cur, mut best) = descend(&l, &o, watch)?;
    let mut swaps = vec![];
    if o.glasses { (cur, best) = swap_glasses(&cur, best, &o, 8, 4, &mut swaps) }
    let mut rng = Rng::new(o.seed);
    for _ in 0..o.hops {
        let t = Task::new(&cur, Kind::Real, &o)?;
        let size = 0.02 * 10f64.powf(rng.next());
        let x: Vec<f64> = t.start().iter().map(|v| v + size * (v.abs() + 0.1) * rng.normal()).collect();
        if let Ok((c, m)) = descend(&t.lens(&x), &Opts { iters: 60, ..o.clone() }, &mut |_| {}) {
            if m < best { cur = c; best = m; watch(best); }
        }
    }
    let (cur, _) = descend(&cur, &o, watch)?;
    l = cur;
    let m = Model::new(&l)?;
    let breach = Task::new(&l, Kind::Real, &o)?.breach();
    Ok((l, Report { breach, before, after: crate::analyse::overall(&m)?, swaps, vars }))
}
