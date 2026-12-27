//! What happens when the workshop is not perfect.
use crate::analyse::{overall, rings};
use crate::invent::spread;
use crate::optimise::Rng;
use crate::trace::{unrotate, Fail, Model, Pert, Sys};
use std::f64::consts::PI;

/// Largest allowed errors, each way.
#[derive(Clone, Copy, Debug)]
pub struct Grade {
    /// Radius, as a fraction.
    pub radius: f64,
    /// Glass and air thickness, mm.
    pub thick: f64,
    pub index: f64,
    /// Sideways shift of an element, mm.
    pub decentre: f64,
    /// Tilt of an element, minutes of arc.
    pub tilt: f64,
}
pub const GRADES: [(&str, Grade); 3] = [
    ("commercial", Grade { radius: 0.002, thick: 0.1, index: 0.001, decentre: 0.05, tilt: 3.0 }),
    ("precision", Grade { radius: 0.001, thick: 0.05, index: 0.0005, decentre: 0.02, tilt: 1.0 }),
    ("high", Grade { radius: 0.0005, thick: 0.02, index: 0.0002, decentre: 0.01, tilt: 0.5 }),
];

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Part { Radius(usize), Thick(usize), Index(usize), ShiftY(usize), ShiftX(usize), TiltY(usize), TiltX(usize) }

impl Part {
    pub fn say(&self) -> String {
        match self {
            Part::Radius(i) => format!("radius of surface {}", i + 1),
            Part::Thick(i) => format!("thickness after surface {}", i + 1),
            Part::Index(i) => format!("index of the glass after surface {}", i + 1),
            Part::ShiftY(e) | Part::ShiftX(e) => format!("decentre of element {}", e + 1),
            Part::TiltY(e) | Part::TiltX(e) => format!("tilt of element {}", e + 1),
        }
    }
}

pub fn parts(m: &Model) -> Vec<Part> {
    let l = &m.lens;
    let mut v = vec![];
    for (i, s) in l.surfaces.iter().enumerate() {
        if s.c != 0.0 { v.push(Part::Radius(i)) }
        // The last gap is refocused, so its error does not matter.
        if i + 1 < l.surfaces.len() { v.push(Part::Thick(i)) }
        if !s.glass.is_air() { v.push(Part::Index(i)) }
    }
    for e in 0..l.elements().len() { v.extend([Part::ShiftY(e), Part::ShiftX(e), Part::TiltY(e), Part::TiltX(e)]) }
    v
}

/// The lens with errors; each is in units of its tolerance, -1 to 1.
pub fn disturbed(m: &Model, g: &Grade, errors: &[(Part, f64)]) -> Sys<f64> {
    let mut s = m.sys.clone();
    let el = m.lens.elements();
    let mut move_ = vec![[0.0f64; 4]; el.len()];
    for &(p, x) in errors {
        match p {
            Part::Radius(i) => s.s[i].c /= 1.0 + x * g.radius,
            Part::Thick(i) => s.s[i].t = (s.s[i].t + x * g.thick).max(0.0),
            Part::Index(i) => for n in &mut s.n { n[i + 1] += x * g.index },
            Part::ShiftX(e) => move_[e][0] += x * g.decentre,
            Part::ShiftY(e) => move_[e][1] += x * g.decentre,
            Part::TiltX(e) => move_[e][2] += x * g.tilt / 60.0 * PI / 180.0,
            Part::TiltY(e) => move_[e][3] += x * g.tilt / 60.0 * PI / 180.0,
        }
    }
    for (&(a, b), q) in el.iter().zip(&move_) {
        if q.iter().all(|v| *v == 0.0) { continue; }
        // The element turns as one body about its front vertex.
        let mut z = 0.0;
        for i in a..=b {
            let tilt = [q[2], q[3]];
            let v = unrotate([0.0, 0.0, z], tilt);
            s.s[i].pert = Some(Pert { shift: [q[0] + v[0], q[1] + v[1], v[2] - z], tilt });
            z += s.s[i].t;
        }
    }
    s
}

/// RMS spot over the picture (both signs of every field) after refocusing.
pub struct Judge { /* field, its weight, rays */ rays: Vec<(f64, f64, Vec<([f64; 2], f64)>)>, waves: Vec<f64> }

impl Judge {
    pub fn new(m: &Model) -> Result<Judge, String> {
        let w = m.lens.primary;
        // Both sides of the axis share the weight of their field, as in `overall`.
        let share = 1.0 / m.lens.fields.len() as f64;
        let fields: Vec<(f64, f64)> = m.lens.fields.iter().flat_map(|&f| if f == 0.0 { vec![(f, share)] } else { vec![(f, share / 2.0), (-f, share / 2.0)] }).collect();
        let mut rays = vec![];
        for (f, share) in fields {
            let c = m.aim(f, w, 0.0, 0.0, None).map_err(|e| format!("field {f}: {e}"))?;
            let mut v = vec![];
            for (r, wt) in rings(4) {
                for j in 0..10 {
                    let a = 2.0 * PI * (j as f64 + 0.25) / 10.0;
                    let (px, py) = (r * a.cos(), r * a.sin());
                    if let Ok((q, h)) = m.aim(f, w, px, py, Some((&c, [0.0, 0.0]))).and_then(|q| Ok((q, m.path(f, w, q.xy)?.1))) {
                        let area = (q.inv[0][0] * q.inv[1][1] - q.inv[0][1] * q.inv[1][0]).abs();
                        if m.clear(&h) { v.push((q.xy, wt * area)) }
                    }
                }
            }
            if v.is_empty() { return Err(format!("no light from field {f}")); }
            rays.push((f, share, v));
        }
        Ok(Judge { rays, waves: m.lens.waves.iter().map(|w| w.1).collect() })
    }
    pub fn rms(&self, m: &Model, s: &Sys<f64>) -> Result<f64, Fail> {
        let n = s.s.len();
        // Sums of position·position, position·slope and slope·slope about each centroid.
        let (mut pp, mut ps, mut ss) = (0.0, 0.0, 0.0);
        for (f, share, rays) in &self.rays {
            let mut a = [0.0; 8];
            for (xy, wt) in rays {
                for (w, ww) in self.waves.iter().enumerate() {
                    let r = s.trace(w, s.launch(m.first.ep, *f, xy[0], xy[1]), n, |_, _| {})?;
                    let (x, y, u, v) = (r.p[0], r.p[1], r.d[0] / r.d[2], r.d[1] / r.d[2]);
                    let k = wt * ww;
                    for (a, b) in a.iter_mut().zip([1.0, x, y, u, v, x * x + y * y, x * u + y * v, u * u + v * v]) { *a += k * b }
                }
            }
            let t = a[0];
            pp += share * (a[5] / t - (a[1] * a[1] + a[2] * a[2]) / (t * t));
            ps += share * (a[6] / t - (a[1] * a[3] + a[2] * a[4]) / (t * t));
            ss += share * (a[7] / t - (a[3] * a[3] + a[4] * a[4]) / (t * t));
        }
        Ok((pp - ps * ps / ss).max(0.0).sqrt())
    }
}

#[derive(Clone, Debug)]
pub struct Batch {
    pub nominal: f64,
    /// RMS spots of the simulated lenses, best first. A lens that passes no light is infinite.
    pub made: Vec<f64>,
    /// Growth of the spot (mm) with one error at its limit, worst first.
    pub blame: Vec<(String, f64)>,
}

impl Batch {
    pub fn quantile(&self, q: f64) -> f64 { self.made[((self.made.len() - 1) as f64 * q).round() as usize] }
    pub fn yield_at(&self, limit: f64) -> f64 { self.made.iter().filter(|x| **x <= limit).count() as f64 / self.made.len() as f64 }
}

pub fn batch(m: &Model, g: &Grade, count: usize, seed: u64) -> Result<Batch, String> {
    if count == 0 { return Err("simulate at least one lens".into()); }
    overall(m)?;
    let j = Judge::new(m)?;
    let nominal = j.rms(m, &m.sys).map_err(|e| e.to_string())?;
    let all = parts(m);
    let mut blame: Vec<(String, f64)> = vec![];
    for p in &all {
        let worst = [-1.0, 1.0].iter().map(|x| j.rms(m, &disturbed(m, g, &[(*p, *x)])).unwrap_or(f64::INFINITY)).fold(0.0, f64::max) - nominal;
        let name = p.say();
        match blame.iter_mut().find(|b| b.0 == name) { Some(b) => b.1 = b.1.max(worst), None => blame.push((name, worst)) }
    }
    blame.sort_by(|a, b| b.1.total_cmp(&a.1));
    let ids: Vec<u64> = (0..count as u64).collect();
    let mut made = spread(&ids, |i| {
        let mut r = Rng::new(seed.wrapping_mul(7919).wrapping_add(*i));
        // Errors bunch around zero (standard deviation half the limit) and never pass the limit.
        let e: Vec<(Part, f64)> = all.iter().map(|p| (*p, loop { let x = r.normal() / 2.0; if x.abs() <= 1.0 { break x } })).collect();
        j.rms(m, &disturbed(m, g, &e)).unwrap_or(f64::INFINITY)
    });
    made.sort_by(|a, b| a.total_cmp(b));
    Ok(Batch { nominal, made, blame })
}
