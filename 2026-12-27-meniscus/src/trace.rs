//! Paraxial and exact ray tracing.
//!
//! Local coordinates: z along the axis, origin at the vertex of the current surface.
use crate::glass::Glass;
use crate::lens::{Aperture, Lens};
use crate::num::{Dual, Num};

pub type D2 = Dual<2>;

/// A small rigid displacement of one surface, for tolerancing.
#[derive(Clone, Copy, Debug, Default)]
pub struct Pert {
    pub shift: [f64; 3],
    /// Rotations about x and y, radians.
    pub tilt: [f64; 2],
}

#[derive(Clone, Debug)]
pub struct Srf<T> {
    pub c: T,
    pub k: T,
    pub a: [T; 4],
    pub t: T,
    pub asph: bool,
    pub pert: Option<Pert>,
}

/// The numerical form of a lens. n[w][i] is the index in front of surface i.
#[derive(Clone, Debug)]
pub struct Sys<T> {
    pub s: Vec<Srf<T>>,
    pub n: Vec<Vec<f64>>,
    pub stop: usize,
    pub object: Option<f64>,
}

#[derive(Clone, Copy, Debug)]
pub struct Ray<T> {
    pub p: [T; 3],
    pub d: [T; 3],
    pub opl: T,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Fail {
    /// The ray passes outside the surface altogether.
    Miss(usize),
    /// Total internal reflection.
    Tir(usize),
    /// No ray reaches the requested point of the stop.
    Aim,
}

impl std::fmt::Display for Fail {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            Fail::Miss(i) => write!(f, "ray misses surface {}", i + 1),
            Fail::Tir(i) => write!(f, "total internal reflection at surface {}", i + 1),
            Fail::Aim => write!(f, "no ray reaches the edge of the stop"),
        }
    }
}

impl Sys<f64> {
    pub fn new(l: &Lens) -> Sys<f64> {
        let mut s = Sys {
            s: l.surfaces.iter().map(|s| Srf {
                c: s.c, k: s.k, a: s.a, t: s.t,
                asph: s.a.iter().any(|a| *a != 0.0) || s.vary_a.iter().any(|a| *a),
                pert: None,
            }).collect(),
            n: l.waves.iter().map(|w| {
                std::iter::once(Glass::Air.n(w.0)).chain(l.surfaces.iter().map(|s| s.glass.n(w.0))).collect()
            }).collect(),
            stop: l.stop,
            object: l.object,
        };
        if l.focus {
            s.solve_focus(l.primary);
        }
        s
    }
    pub fn lift<T: Num>(&self) -> Sys<T> {
        Sys {
            s: self.s.iter().map(|s| Srf {
                c: T::c(s.c), k: T::c(s.k), a: s.a.map(T::c), t: T::c(s.t), asph: s.asph, pert: s.pert,
            }).collect(),
            n: self.n.clone(),
            stop: self.stop,
            object: self.object,
        }
    }
}

/// A paraxial ray: height at every surface and slope after it.
#[derive(Clone, Debug)]
pub struct Par<T> {
    pub h: Vec<T>,
    /// u[0] is the slope before the first surface, u[i+1] after surface i.
    pub u: Vec<T>,
}

impl<T: Num> Sys<T> {
    pub fn paraxial(&self, w: usize, h: T, u: T) -> Par<T> {
        let n = &self.n[w];
        let mut r = Par { h: Vec::with_capacity(self.s.len()), u: Vec::with_capacity(self.s.len() + 1) };
        let (mut h, mut u) = (h, u);
        r.u.push(u);
        for (i, s) in self.s.iter().enumerate() {
            r.h.push(h);
            u = (u * n[i] - h * s.c * (n[i + 1] - n[i])) * (1.0 / n[i + 1]);
            r.u.push(u);
            h = h + s.t * u;
        }
        r
    }

    /// Put the image plane where paraxial rays from the axis meet.
    pub fn solve_focus(&mut self, w: usize) {
        let m = match self.object {
            None => self.paraxial(w, T::c(1.0), T::c(0.0)),
            Some(d) => self.paraxial(w, T::c(d), T::c(1.0)),
        };
        let u = *m.u.last().unwrap();
        if u.v() != 0.0 {
            self.s.last_mut().unwrap().t = -(*m.h.last().unwrap() / u);
        }
    }

    pub fn track(&self) -> T {
        let mut t = T::c(0.0);
        for s in &self.s {
            t += s.t;
        }
        t
    }
}

/// First-order properties. The marginal and chief rays are those of the full aperture and
/// of a unit field (tan of the angle, or 1 mm of object height).
#[derive(Clone, Debug)]
pub struct First<T> {
    pub efl: T,
    /// Last vertex to paraxial image.
    pub bfl: T,
    /// Entrance pupil, from the first vertex.
    pub ep: T,
    pub epd: T,
    pub stop_semi: T,
    pub marginal: Par<T>,
    pub chief: Par<T>,
    /// Image height for a unit field.
    pub mag: T,
}

impl<T: Num> First<T> {
    pub fn new(sys: &Sys<T>, w: usize, ap: Aperture) -> Result<First<T>, String> {
        let (one, zero) = (T::c(1.0), T::c(0.0));
        let a = sys.paraxial(w, one, zero);
        let b = sys.paraxial(w, zero, one);
        let last = sys.s.len();
        let ua = a.u[last];
        if ua.v().abs() < 1e-12 {
            return Err("the lens has no focal length: it neither gathers nor spreads light".into());
        }
        if a.h[sys.stop].v().abs() < 1e-9 {
            return Err("the stop sits at a focus of the glass in front of it, which puts the entrance pupil at infinity; such lenses are not supported".into());
        }
        let ep = b.h[sys.stop] / a.h[sys.stop];
        let mix = |x: T, y: T| Par {
            h: a.h.iter().zip(&b.h).map(|(p, q)| x * *p + y * *q).collect(),
            u: a.u.iter().zip(&b.u).map(|(p, q)| x * *p + y * *q).collect(),
        };
        let (m, cu) = match sys.object {
            None => ((one, zero), one),
            Some(d) => {
                let e = ep + d;
                if e.v() <= 1e-9 {
                    return Err("the entrance pupil is behind the object".into());
                }
                ((T::c(d), one), -(one / e))
            }
        };
        let raw = mix(m.0, m.1);
        let ui = raw.u[last];
        let scale = match ap {
            Aperture::FNumber(f) => {
                if ui.v().abs() < 1e-12 {
                    return Err("light leaves the lens parallel, so an f-number has no meaning".into());
                }
                T::c(0.5 / f) / ui.abs()
            }
            Aperture::Epd(e) => T::c(e / 2.0) / (m.0 + ep * m.1),
        };
        let marginal = mix(m.0 * scale, m.1 * scale);
        let chief = mix(-(ep * cu), cu);
        let zi = -(raw.h[last - 1] / ui);
        // The chief ray enters aimed at the pupil centre: height -ep·u at the first vertex.
        Ok(First {
            efl: -(one / ua),
            bfl: zi,
            ep,
            epd: (marginal.h[0] + ep * marginal.u[0]) * 2.0,
            stop_semi: marginal.h[sys.stop].abs(),
            mag: chief.h[last - 1] + zi * chief.u[last],
            marginal,
            chief,
        })
    }
}

#[inline]
fn rot<T: Num>(v: [T; 3], t: [f64; 2], inv: bool) -> [T; 3] {
    let (sa, ca) = t[0].sin_cos();
    let (sb, cb) = t[1].sin_cos();
    let rx = |v: [T; 3], s: f64| [v[0], v[1] * ca + v[2] * s, v[2] * ca - v[1] * s];
    let ry = |v: [T; 3], s: f64| [v[0] * cb - v[2] * s, v[1], v[2] * cb + v[0] * s];
    if inv { rx(ry(v, -sb), -sa) } else { ry(rx(v, sa), sb) }
}

/// From a tilted surface's own axes back to the lens axes.
pub fn unrotate(v: [f64; 3], tilt: [f64; 2]) -> [f64; 3] { rot(v, tilt, true) }

impl<T: Num> Sys<T> {
    /// Trace through surfaces 0..=upto. With `upto` equal to the number of surfaces the ray
    /// ends on the image plane. Otherwise it stops at surface `upto`, not yet refracted.
    /// `see` receives the crossing point on every surface.
    pub fn trace(&self, w: usize, r: Ray<T>, upto: usize, mut see: impl FnMut(usize, &[T; 3])) -> Result<Ray<T>, Fail> {
        let n = &self.n[w];
        let Ray { mut p, mut d, mut opl } = r;
        for (i, s) in self.s.iter().enumerate() {
            let (n1, n2) = (n[i], n[i + 1]);
            if let Some(q) = s.pert {
                p = rot([p[0] - q.shift[0], p[1] - q.shift[1], p[2] - q.shift[2]], q.tilt, false);
                d = rot(d, q.tilt, false);
            }
            // Slide to the plane z = 0, then solve the conic from there.
            let t0 = -(p[2] / d[2]);
            let (x, y) = (p[0] + d[0] * t0, p[1] + d[1] * t0);
            let e = s.k * d[2] * d[2] + 1.0;
            let b = d[2] - s.c * (x * d[0] + y * d[1]);
            let cc = s.c * (x * x + y * y);
            let disc = b * b - s.c * e * cc;
            if !(disc.v() >= 0.0) {
                return Err(Fail::Miss(i));
            }
            let root = if disc.v() > 0.0 { disc.sqrt() } else { T::c(0.0) };
            let mut t = cc / (b + root);
            let mut q = [x + d[0] * t, y + d[1] * t, d[2] * t];
            let mut g; // (dz/dr)/r
            if !s.asph {
                let w1 = T::c(1.0) - (s.k + 1.0) * s.c * q[2];
                if !(w1.v() > 0.0) {
                    return Err(Fail::Miss(i));
                }
                g = s.c / w1;
            } else {
                let mut done = 0;
                let mut iter = 0;
                loop {
                    let r2 = q[0] * q[0] + q[1] * q[1];
                    let f = T::c(1.0) - (s.k + 1.0) * s.c * s.c * r2;
                    if !(f.v() > 0.0) {
                        return Err(Fail::Miss(i));
                    }
                    let f = f.sqrt();
                    let a = &s.a;
                    let sag = s.c * r2 / (f + 1.0) + r2 * r2 * (a[0] + r2 * (a[1] + r2 * (a[2] + r2 * a[3])));
                    g = s.c / f + r2 * (a[0] * 4.0 + r2 * (a[1] * 6.0 + r2 * (a[2] * 8.0 + r2 * a[3] * 10.0)));
                    // Two extra rounds after the value settles, so that derivatives settle too.
                    if done == 2 {
                        break;
                    }
                    let miss = q[2] - sag;
                    let slope = d[2] - g * (q[0] * d[0] + q[1] * d[1]);
                    let dt = miss / slope;
                    t = t - dt;
                    q = [x + d[0] * t, y + d[1] * t, d[2] * t];
                    if dt.v().abs() < 1e-11 * (1.0 + t.v().abs()) {
                        done += 1;
                    }
                    iter += 1;
                    if iter > 40 || !t.v().is_finite() {
                        return Err(Fail::Miss(i));
                    }
                }
            }
            opl += (t0 + t) * n1;
            see(i, &q);
            if i == upto {
                return Ok(Ray { p: q, d, opl });
            }
            if n1 != n2 {
                let (gx, gy) = (g * q[0], g * q[1]);
                let inv = T::c(1.0) / (gx * gx + gy * gy + 1.0).sqrt();
                let nn = [-(gx * inv), -(gy * inv), inv];
                let ci = d[0] * nn[0] + d[1] * nn[1] + d[2] * nn[2];
                let m = n1 / n2;
                let k = T::c(1.0) - (T::c(1.0) - ci * ci) * (m * m);
                if !(k.v() > 0.0) || !(ci.v() > 0.0) {
                    return Err(Fail::Tir(i));
                }
                let f = k.sqrt() - ci * m;
                d = [d[0] * m + f * nn[0], d[1] * m + f * nn[1], d[2] * m + f * nn[2]];
            }
            p = q;
            if let Some(q) = s.pert {
                p = rot(p, q.tilt, true);
                p = [p[0] + q.shift[0], p[1] + q.shift[1], p[2] + q.shift[2]];
                d = rot(d, q.tilt, true);
            }
            p[2] = p[2] - s.t;
        }
        let t = -(p[2] / d[2]);
        if !t.v().is_finite() {
            return Err(Fail::Aim);
        }
        opl += t * n[self.s.len()];
        Ok(Ray { p: [p[0] + d[0] * t, p[1] + d[1] * t, T::c(0.0)], d, opl })
    }

    /// The ray of a field through the point (x, y) of the entrance-pupil plane at z = ep.
    pub fn launch(&self, ep: T, field: f64, x: T, y: T) -> Ray<T> {
        let z = T::c(0.0);
        match self.object {
            None => {
                let (s, c) = field.to_radians().sin_cos();
                Ray { p: [x, y, ep], d: [z, T::c(s), T::c(c)], opl: y * s }
            }
            Some(o) => {
                let v = [x, y - field, ep + o];
                let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
                let i = T::c(1.0) / len;
                Ray { p: [x, y, ep], d: [v[0] * i, v[1] * i, v[2] * i], opl: len }
            }
        }
    }
}

/// Where a ray enters, chosen so that it crosses a given point of the real stop.
#[derive(Clone, Copy, Debug)]
pub struct Aim {
    pub xy: [f64; 2],
    /// Inverse of d(stop point)/d(entrance point).
    pub inv: [[f64; 2]; 2],
}

/// A lens ready to be traced.
#[derive(Clone, Debug)]
pub struct Model {
    pub lens: Lens,
    pub sys: Sys<f64>,
    pub sys2: Sys<D2>,
    pub first: First<f64>,
}

impl Model {
    pub fn new(l: &Lens) -> Result<Model, String> {
        Model::from_sys(l, Sys::new(l))
    }
    pub fn from_sys(l: &Lens, sys: Sys<f64>) -> Result<Model, String> {
        let first = First::new(&sys, l.primary, l.aperture)?;
        Ok(Model { lens: l.clone(), sys2: sys.lift(), sys, first })
    }
    pub fn count(&self) -> usize { self.sys.s.len() }

    /// Paraxial entrance coordinates of a pupil point: the starting guess.
    fn guess(&self, px: f64, py: f64) -> [f64; 2] {
        // The image of the stop in the entrance pupil is upright unless light crosses first.
        let s = self.first.epd / 2.0;
        let sg = if self.first.marginal.h[self.sys.stop] < 0.0 { -1.0 } else { 1.0 };
        [px * s * sg, py * s * sg]
    }

    /// Entrance point of the ray crossing the stop at (px, py) times its radius.
    pub fn aim(&self, field: f64, w: usize, px: f64, py: f64, near: Option<(&Aim, [f64; 2])>) -> Result<Aim, Fail> {
        let rs = self.first.stop_semi;
        let goal = [px * rs, py * rs];
        let mut xy = match near {
            Some((a, at)) => {
                let d = [goal[0] - at[0] * rs, goal[1] - at[1] * rs];
                [a.xy[0] + a.inv[0][0] * d[0] + a.inv[0][1] * d[1], a.xy[1] + a.inv[1][0] * d[0] + a.inv[1][1] * d[1]]
            }
            None => self.guess(px, py),
        };
        let mut best = f64::INFINITY;
        let mut last = Fail::Aim;
        let mut from = [0.0, 0.0];
        let mut have = false;
        for _ in 0..25 {
            let r = self.sys2.launch(D2::c(self.first.ep), field, D2::var(xy[0], 0), D2::var(xy[1], 1));
            match self.sys2.trace(w, r, self.sys.stop, |_, _| {}) {
                Ok(r) => {
                    let e = [r.p[0].v - goal[0], r.p[1].v - goal[1]];
                    let j = [r.p[0].d, r.p[1].d];
                    let det = j[0][0] * j[1][1] - j[0][1] * j[1][0];
                    if det.abs() < 1e-12 {
                        return Err(Fail::Aim);
                    }
                    let inv = [[j[1][1] / det, -j[0][1] / det], [-j[1][0] / det, j[0][0] / det]];
                    let err = e[0].hypot(e[1]);
                    if err < 1e-11 * rs.max(1e-3) || (err < 1e-9 * rs && err >= best) {
                        return Ok(Aim { xy, inv });
                    }
                    if err >= best {
                        // Overshot: go half way back.
                        xy = [(xy[0] + from[0]) / 2.0, (xy[1] + from[1]) / 2.0];
                        continue;
                    }
                    best = err;
                    from = xy;
                    have = true;
                    xy = [xy[0] - inv[0][0] * e[0] - inv[0][1] * e[1], xy[1] - inv[1][0] * e[0] - inv[1][1] * e[1]];
                }
                Err(f) => {
                    last = f;
                    if have {
                        xy = [(xy[0] + from[0]) / 2.0, (xy[1] + from[1]) / 2.0];
                    } else {
                        xy = [xy[0] * 0.7, xy[1] * 0.7];
                    }
                }
            }
        }
        Err(last)
    }

    /// Full trace to the image from an entrance point.
    pub fn shoot(&self, field: f64, w: usize, xy: [f64; 2]) -> Result<Ray<f64>, Fail> {
        self.sys.trace(w, self.sys.launch(self.first.ep, field, xy[0], xy[1]), self.count(), |_, _| {})
    }
    /// Same, also returning the point crossed on every surface.
    pub fn path(&self, field: f64, w: usize, xy: [f64; 2]) -> Result<(Ray<f64>, Vec<[f64; 3]>), Fail> {
        let mut v = Vec::with_capacity(self.count());
        let r = self.sys.trace(w, self.sys.launch(self.first.ep, field, xy[0], xy[1]), self.count(), |_, p| v.push(*p))?;
        Ok((r, v))
    }
    /// Is every crossing inside the stated clear apertures?
    pub fn clear(&self, hits: &[[f64; 3]]) -> bool {
        self.lens.surfaces.iter().zip(hits).all(|(s, p)| s.semi.is_none_or(|m| p[0].hypot(p[1]) <= m * (1.0 + 1e-9)))
    }
    /// Undistorted image height of a field, on the image plane where it stands: a refocused
    /// image is a little larger or smaller, which is not distortion.
    pub fn ideal(&self, field: f64) -> f64 {
        let last = self.count();
        let y = self.first.chief.h[last - 1] + self.sys.s[last - 1].t * self.first.chief.u[last];
        y * if self.sys.object.is_some() { field } else { field.to_radians().tan() }
    }

    /// Semi-diameter needed at each surface by the rays of all fields (stated ones win).
    pub fn semis(&self) -> Result<Vec<f64>, String> {
        let mut m = vec![0f64; self.count()];
        for &f in &self.lens.fields {
            let chief = self.aim(f, self.lens.primary, 0.0, 0.0, None).map_err(|e| format!("field {f}: chief ray: {e}"))?;
            for k in 0..8 {
                let a = std::f64::consts::PI * k as f64 / 4.0;
                let (py, px) = a.sin_cos();
                let hit = self.aim(f, self.lens.primary, px, py, Some((&chief, [0.0, 0.0])))
                    .and_then(|a| self.path(f, self.lens.primary, a.xy));
                match hit {
                    Ok((_, h)) => for (m, p) in m.iter_mut().zip(&h) { *m = m.max(p[0].hypot(p[1])) },
                    // A ray the stated apertures would block anyway may fail.
                    Err(e) if self.lens.surfaces.iter().all(|s| s.semi.is_none()) => return Err(format!("field {f}: edge ray: {e}")),
                    Err(_) => {}
                }
            }
        }
        for (m, s) in m.iter_mut().zip(&self.lens.surfaces) {
            if let Some(x) = s.semi { *m = x }
        }
        Ok(m)
    }

    /// Problems that would stop somebody making this lens.
    pub fn faults(&self) -> Vec<String> {
        let mut v = vec![];
        let semi = match self.semis() { Ok(s) => s, Err(e) => return vec![e] };
        for (i, s) in self.lens.surfaces.iter().enumerate() {
            if semi[i] >= s.reach() * 0.9999 {
                v.push(format!("surface {} is not wide enough: it needs a semi-diameter of {:.2} but the curve ends at {:.2}", i + 1, semi[i], s.reach()));
            }
            if i + 1 < self.count() {
                let nx = &self.lens.surfaces[i + 1];
                // Glass is ground to the larger of its two faces; across air only the overlap can touch.
                let r = if s.glass.is_air() { semi[i].min(semi[i + 1]) } else { semi[i].max(semi[i + 1]) }.min(s.reach()).min(nx.reach());
                let gap = |r: f64| self.sys.s[i].t + nx.sag(r) - s.sag(r);
                let worst = (0..=40).map(|j| gap(r * j as f64 / 40.0)).fold(f64::INFINITY, f64::min);
                if worst < -1e-9 {
                    v.push(if s.glass.is_air() {
                        format!("surfaces {} and {} run into each other ({worst:.3} mm)", i + 1, i + 2)
                    } else {
                        format!("the glass after surface {} has a negative edge ({worst:.3} mm)", i + 1)
                    });
                }
            }
        }
        if self.sys.s.last().unwrap().t <= 0.0 {
            v.push("the image is inside the lens".into());
        }
        v
    }
}
