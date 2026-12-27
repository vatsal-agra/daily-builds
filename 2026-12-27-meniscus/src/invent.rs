//! From a specification to a lens. Starts are random powers, bendings, gaps and glasses;
//! no known design is stored anywhere.
use crate::analyse::overall;
use crate::glass::Glass;
use crate::lens::{Aperture, Lens, Limits, Surface};
use crate::optimise::{descend, mark_all, swap_glasses, Kind, Opts, Rng, Task};
use crate::trace::Model;

#[derive(Clone, Debug)]
pub struct Spec {
    pub efl: f64,
    pub fno: f64,
    /// Half field, degrees.
    pub field: f64,
    pub elements: usize,
    pub waves: Vec<(f64, f64)>,
    pub primary: usize,
    pub back: Option<f64>,
    pub length: Option<f64>,
    pub starts: usize,
    pub keep: usize,
    pub seed: u64,
    /// Allow cemented faces.
    pub cement: bool,
}

impl Default for Spec {
    fn default() -> Self {
        Spec {
            efl: 50.0, fno: 4.0, field: 20.0, elements: 3,
            waves: vec![(0.4861, 1.0), (0.5876, 1.0), (0.6563, 1.0)], primary: 1,
            back: None, length: None, starts: 1500, keep: 5, seed: 1, cement: true,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Found { pub lens: Lens, pub merit: f64, pub rms: f64, pub shape: String, pub kin: &'static str }

const CROWN: [&str; 5] = ["N-BK7", "N-SK16", "N-LAK33B", "N-SSK5", "N-LAF21"];
const FLINT: [&str; 5] = ["F2", "N-SF5", "N-SF10", "N-SF6", "N-KZFS5"];

impl Spec {
    pub fn check(&self) -> Result<(), String> {
        let rule = |ok: bool, s: &str| if ok { Ok(()) } else { Err(s.to_string()) };
        rule(self.efl > 0.0 && self.efl.is_finite(), "the focal length must be positive")?;
        rule((1.0..=64.0).contains(&self.fno), "the f-number must be between 1 and 64")?;
        rule((0.0..=45.0).contains(&self.field), "the half field must be between 0 and 45 degrees")?;
        rule((1..=6).contains(&self.elements), "between 1 and 6 elements")?;
        rule((1..=1_000_000).contains(&self.starts), "between 1 and 1000000 starts")?;
        rule(self.keep >= 1, "keep at least one design")?;
        rule(self.back.is_none_or(|b| b > 0.0 && b < 3.0 * self.efl), "the back distance must be positive and below three focal lengths")?;
        rule(self.length.is_none_or(|l| l > 0.2 * self.efl), "the length limit must be above a fifth of the focal length")?;
        rule(self.length.zip(self.back).is_none_or(|(l, b)| l > b), "the length limit must be longer than the back distance")
    }

    fn random(&self, i: usize) -> Lens {
        let mut g = Rng::new(self.seed.wrapping_mul(1_000_003).wrapping_add(i as u64));
        let (f, n) = (self.efl, self.elements);
        // Element powers in units of the lens power. Mixed signs are what make correction possible.
        let sign: Vec<f64> = (0..n).map(|_| if n == 1 || g.next() < 0.62 { 1.0 } else { -1.0 }).collect();
        let glass: Vec<Glass> = sign.iter().map(|s| {
            let list = if *s > 0.0 { &CROWN } else { &FLINT };
            Glass::parse(list[g.below(list.len())]).expect("starter glass")
        }).collect();
        let lam = self.waves[self.primary].0;
        // On the axis alone the place of the stop makes no difference.
        let stop_at = if self.field == 0.0 { 0 } else { g.below(n + 1) };
        let mut s: Vec<Surface> = vec![];
        let mut stop = 0;
        let mut joined = false;
        let mut last_c = 0.0;
        let gap = |g: &mut Rng| f * 0.01 * 25f64.powf(g.next());
        for e in 0..n {
            if stop_at == e && !joined {
                stop = s.len();
                s.push(Surface::new(0.0, gap(&mut g), Glass::Air));
            }
            let power = sign[e] * g.range(0.3, 3.2) / f;
            let dc = power / (glass[e].n(lam) - 1.0);
            let c1 = if joined { last_c } else { dc / 2.0 * (1.0 + 1.5 * g.normal()) };
            let c2 = c1 - dc;
            last_c = c2;
            s.push(Surface::new(c1, f * g.range(0.03, 0.09), glass[e].clone()));
            let next_joined = self.cement && e + 1 < n && sign[e] != sign[e + 1] && stop_at != e + 1 && g.next() < 0.3;
            if !next_joined {
                s.push(Surface::new(c2, gap(&mut g), Glass::Air));
            }
            joined = next_joined;
        }
        if stop_at == n {
            stop = s.len();
            s.push(Surface::new(0.0, 0.0, Glass::Air));
        }
        s.last_mut().unwrap().t = 0.7 * f;
        let mut l = Lens {
            name: String::new(), aperture: Aperture::FNumber(self.fno),
            fields: if self.field > 0.0 { vec![0.0, 0.7 * self.field, self.field] } else { vec![0.0] },
            waves: self.waves.clone(), primary: self.primary, object: None, surfaces: s, stop, focus: false,
            limits: Limits { centre: None, edge: None, air: None, length: self.length.or(Some(1.8 * f)), back: self.back.or(Some(0.1 * f)) },
        };
        mark_all(&mut l, true);
        l
    }

    fn opts(&self, iters: usize) -> Opts {
        Opts { target: Some(self.efl), distortion: 0.05, iters, glasses: false, hops: 0, seed: self.seed }
    }

    /// Stage one, cheap: correct the third-order sums of a random start.
    pub fn sketch(&self, i: usize) -> Option<(f64, Lens)> {
        let mut l = self.random(i);
        // Reach positive power before asking for the exact focal length.
        l.focus = true;
        let m = Model::new(&l).ok()?;
        if !(m.first.efl > 0.05 * self.efl && m.first.efl < 20.0 * self.efl) || m.first.bfl <= 0.0 { return None; }
        l.scale(self.efl / m.first.efl);
        let t = Task::new(&l, Kind::Third, &self.opts(0)).ok()?;
        let (x, c) = t.solve(&t.start(), 40, |_| {})?;
        c.is_finite().then(|| (c, t.lens(&x)))
    }

    /// Stage two: real rays.
    pub fn refine(&self, l: &Lens, iters: usize) -> Option<(f64, Lens)> {
        let (l, c) = descend(l, &self.opts(iters), &mut |_| {}).ok()?;
        Some((c, l))
    }

    /// Stage three: choose glasses, settle, and make sure the thing can be built.
    pub fn finish(&self, l: &Lens, c: f64) -> Option<Found> {
        let mut log = vec![];
        let (l, _) = swap_glasses(l, c, &self.opts(0), 7, 3, &mut log);
        let (mut l, merit) = descend(&l, &self.opts(150), &mut |_| {}).ok()?;
        let m = Model::new(&l).ok()?;
        if !m.faults().is_empty() || Task::new(&l, Kind::Real, &self.opts(0)).ok()?.breach() > 2e-3 * self.efl { return None; }
        let rms = overall(&m).ok()?;
        let (shape, kin) = shape(&l);
        l.name = format!("{}mm f/{} {}deg {shape}", self.efl, self.fno, self.field);
        Some(Found { lens: l, merit, rms, shape, kin })
    }
}

/// Signs of the elements, with cemented ones in brackets and the stop as a bar.
pub fn shape(l: &Lens) -> (String, &'static str) {
    let lam = l.waves[l.primary].0;
    let mut o = String::new();
    let mut parts: Vec<String> = vec![];
    for (a, b) in l.elements() {
        if l.stop < a && !o.contains('|') { o.push_str("| "); }
        let e: String = (a..b).map(|i| {
            let p = (l.surfaces[i].glass.n(lam) - 1.0) * (l.surfaces[i].c - l.surfaces[i + 1].c);
            if p >= 0.0 { '+' } else { '-' }
        }).collect();
        o.push_str(&if b - a > 1 { format!("({e}) ") } else { format!("{e} ") });
        parts.push(e);
    }
    if !o.contains('|') { o.push('|'); }
    let p: Vec<&str> = parts.iter().map(|s| s.as_str()).collect();
    let inside = { let t = o.trim(); !t.starts_with('|') && !t.ends_with('|') };
    let kin = match p[..] {
        ["+-"] | ["-+"] => "cemented achromat",
        ["+", "-"] | ["-", "+"] if !inside => "air-spaced achromat",
        ["-", "+"] => "reversed telephoto",
        ["+", "-"] => "telephoto pair",
        ["+", "+"] if inside => "periscopic pair",
        ["+", "-", "+"] if inside => "Cooke triplet",
        ["+", "-", "+"] => "triplet, stop outside",
        ["+", "-", "-+"] | ["+", "-", "+-"] if inside => "Tessar",
        ["+-", "-", "+"] | ["-+", "-", "+"] => "reversed Tessar",
        ["+-", "-", "+-"] | ["+-", "-", "-+"] | ["-+", "-", "+-"] | ["-+", "-", "-+"] => "Heliar",
        ["+-", "-+"] if inside => "Rapid Rectilinear",
        ["+", "-", "-", "+"] if inside => "dialyte",
        ["+", "-", "+", "+"] | ["+", "+", "-", "+"] => "split triplet",
        ["+", "+", "-", "-", "+", "+"] | ["+", "+-", "-+", "+"] if inside => "double Gauss",
        ["+"] if l.max_field() == 0.0 => "singlet",
        ["+"] => "landscape lens",
        _ => "no name I know",
    };
    (o.trim().into(), kin)
}

/// Are two designs the same solution, allowing small differences?
fn alike(a: &Lens, b: &Lens, f: f64) -> bool {
    a.surfaces.len() == b.surfaces.len() && a.stop == b.stop
        && a.surfaces.iter().zip(&b.surfaces).all(|(p, q)| (p.c - q.c).abs() * f < 0.25 && (p.t - q.t).abs() < 0.05 * f)
}

/// Run f over items on several threads; results come back in order, so the outcome does not
/// depend on how many threads there are.
#[cfg(not(target_arch = "wasm32"))]
pub fn spread<A: Sync, B: Send>(items: &[A], f: impl Fn(&A) -> B + Sync) -> Vec<B> {
    use std::sync::{atomic::{AtomicUsize, Ordering}, Mutex};
    let next = AtomicUsize::new(0);
    let out = Mutex::new(Vec::with_capacity(items.len()));
    let n = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1);
    std::thread::scope(|s| for _ in 0..n {
        s.spawn(|| loop {
            let i = next.fetch_add(1, Ordering::Relaxed);
            let Some(x) = items.get(i) else { break };
            let r = f(x);
            out.lock().unwrap().push((i, r));
        });
    });
    let mut v = out.into_inner().unwrap();
    v.sort_by_key(|x| x.0);
    v.into_iter().map(|x| x.1).collect()
}
#[cfg(target_arch = "wasm32")]
pub fn spread<A: Sync, B: Send>(items: &[A], f: impl Fn(&A) -> B + Sync) -> Vec<B> { items.iter().map(f).collect() }

/// Sort and drop repeats.
pub fn distinct(mut v: Vec<(f64, Lens)>, f: f64, most: usize) -> Vec<(f64, Lens)> {
    v.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out: Vec<(f64, Lens)> = vec![];
    for x in v {
        if out.len() >= most { break; }
        if !out.iter().any(|o| alike(&o.1, &x.1, f)) { out.push(x); }
    }
    out
}

pub fn invent(s: &Spec, say: &mut dyn FnMut(String)) -> Result<Vec<Found>, String> {
    s.check()?;
    let ids: Vec<usize> = (0..s.starts).collect();
    let a: Vec<_> = spread(&ids, |&i| s.sketch(i)).into_iter().flatten().collect();
    say(format!("{} random starts, {} usable", s.starts, a.len()));
    let a = distinct(a, s.efl, (s.starts / 6).clamp(40, 400));
    let n = a.len();
    let b: Vec<_> = spread(&a, |(_, l)| s.refine(l, 25)).into_iter().flatten().collect();
    say(format!("{n} traced with real rays, {} survive", b.len()));
    let b = distinct(b, s.efl, s.keep * 4 + 8);
    let c: Vec<_> = spread(&b, |(_, l)| s.refine(l, 150)).into_iter().flatten().collect();
    let c = distinct(c, s.efl, s.keep * 2 + 2);
    say(format!("choosing glasses for the best {}", c.len()));
    let mut d: Vec<Found> = spread(&c, |(c, l)| s.finish(l, *c)).into_iter().flatten().collect();
    d.sort_by(|a, b| a.merit.total_cmp(&b.merit));
    let mut out: Vec<Found> = vec![];
    for x in d {
        if out.len() < s.keep && !out.iter().any(|o| alike(&o.lens, &x.lens, s.efl)) { out.push(x); }
    }
    if out.is_empty() { return Err("no design met the specification; try more elements, more starts, a slower f-number or a smaller field".into()); }
    Ok(out)
}
