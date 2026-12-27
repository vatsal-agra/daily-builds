//! The lens prescription and its text format.
use crate::glass::Glass;
use std::fmt::Write;

#[derive(Clone, Debug, PartialEq)]
pub struct Surface {
    /// Curvature, 1/radius.
    pub c: f64,
    pub k: f64,
    /// r^4, r^6, r^8, r^10 terms.
    pub a: [f64; 4],
    /// Distance to the next surface.
    pub t: f64,
    /// Material after the surface.
    pub glass: Glass,
    /// Clear semi-diameter. None: made large enough for every ray.
    pub semi: Option<f64>,
    pub vary_c: bool,
    pub vary_t: bool,
    pub vary_glass: bool,
    pub vary_k: bool,
    pub vary_a: [bool; 4],
}

impl Surface {
    pub fn new(c: f64, t: f64, glass: Glass) -> Self {
        Surface {
            c, k: 0.0, a: [0.0; 4], t, glass, semi: None,
            vary_c: false, vary_t: false, vary_glass: false, vary_k: false, vary_a: [false; 4],
        }
    }
    pub fn sag(&self, r: f64) -> f64 {
        let q = 1.0 - (1.0 + self.k) * self.c * self.c * r * r;
        let r2 = r * r;
        self.c * r2 / (1.0 + q.max(0.0).sqrt())
            + r2 * r2 * (self.a[0] + r2 * (self.a[1] + r2 * (self.a[2] + r2 * self.a[3])))
    }
    /// Largest radius at which the surface exists.
    pub fn reach(&self) -> f64 {
        let q = (1.0 + self.k) * self.c * self.c;
        if q > 0.0 { 1.0 / q.sqrt() } else { f64::INFINITY }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Aperture {
    FNumber(f64),
    Epd(f64),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Limits {
    pub centre: Option<f64>,
    pub edge: Option<f64>,
    pub air: Option<f64>,
    pub length: Option<f64>,
    pub back: Option<f64>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Lens {
    pub name: String,
    pub aperture: Aperture,
    /// Degrees off axis, or object height in mm when the object is at a finite distance.
    pub fields: Vec<f64>,
    /// Micrometres, with weights.
    pub waves: Vec<(f64, f64)>,
    pub primary: usize,
    /// Distance from the object to the first surface; None is infinity.
    pub object: Option<f64>,
    pub surfaces: Vec<Surface>,
    pub stop: usize,
    /// Keep the image plane at the paraxial focus.
    pub focus: bool,
    pub limits: Limits,
}

fn number(tok: &str, what: &str) -> Result<(f64, bool), String> {
    let (s, vary) = match tok.strip_suffix('~') {
        Some(s) => (s, true),
        None => (tok, false),
    };
    let v = if s.eq_ignore_ascii_case("inf") || s.eq_ignore_ascii_case("infinity") {
        f64::INFINITY
    } else {
        s.parse::<f64>().map_err(|_| format!("{what} should be a number, got \"{tok}\""))?
    };
    if v.is_nan() {
        return Err(format!("{what} is not a number"));
    }
    Ok((v, vary))
}

fn finite(tok: &str, what: &str) -> Result<f64, String> {
    let (v, vary) = number(tok, what)?;
    if vary {
        return Err(format!("{what} cannot be marked variable with ~"));
    }
    if !v.is_finite() {
        return Err(format!("{what} must be finite"));
    }
    Ok(v)
}

impl Lens {
    pub fn parse(text: &str) -> Result<Lens, String> {
        let mut l = Lens {
            name: "untitled".into(),
            aperture: Aperture::FNumber(8.0),
            fields: vec![0.0],
            waves: vec![(0.4861, 1.0), (0.5876, 1.0), (0.6563, 1.0)],
            primary: 1,
            object: None,
            surfaces: vec![],
            stop: usize::MAX,
            focus: false,
            limits: Limits { centre: None, edge: None, air: None, length: None, back: None },
        };
        let mut aperture = false;
        for (i, raw) in text.lines().enumerate() {
            let line = raw.split('#').next().unwrap().trim();
            if line.is_empty() {
                continue;
            }
            l.line(line, &mut aperture).map_err(|e| format!("line {}: {e}", i + 1))?;
        }
        if l.surfaces.is_empty() {
            return Err("no surfaces: add lines such as `s 50 3 N-BK7`".into());
        }
        if !aperture {
            return Err("no aperture: add a line such as `aperture f/4` or `aperture 12.5`".into());
        }
        if l.stop == usize::MAX {
            return Err("no stop: write `stop` instead of `s` on the surface that limits the beam".into());
        }
        if !l.surfaces.last().unwrap().glass.is_air() {
            return Err("the last surface must open into air".into());
        }
        if l.surfaces.iter().all(|s| s.glass.is_air()) {
            return Err("there is no glass in this lens".into());
        }
        let n = l.surfaces.len();
        for (i, s) in l.surfaces.iter().enumerate() {
            if i + 1 < n && !s.glass.is_air() && s.t <= 0.0 {
                return Err(format!("surface {}: glass thickness must be positive", i + 1));
            }
            if i + 1 < n && s.t < 0.0 {
                return Err(format!("surface {}: spacing must not be negative", i + 1));
            }
            let (lo, hi) = s.glass.range();
            for w in &l.waves {
                if w.0 < lo || w.0 > hi {
                    return Err(format!(
                        "surface {}: {} has no data at {:.0} nm (it covers {:.0}-{:.0} nm)",
                        i + 1, s.glass.name(), w.0 * 1000.0, lo * 1000.0, hi * 1000.0
                    ));
                }
            }
        }
        if l.object.is_none() && l.fields.iter().any(|f| f.abs() >= 80.0) {
            return Err("field angles must be below 80 degrees".into());
        }
        Ok(l)
    }

    fn line(&mut self, line: &str, aperture: &mut bool) -> Result<(), String> {
        let tok: Vec<&str> = line.split_whitespace().collect();
        let need = |n: usize, how: &str| {
            if tok.len() < n + 1 { Err(format!("expected `{how}`")) } else { Ok(()) }
        };
        match tok[0].to_ascii_lowercase().as_str() {
            "name" => self.name = line[4..].trim().into(),
            "aperture" => {
                need(1, "aperture f/4  or  aperture 12.5")?;
                let v = tok[1];
                let (f, v) = match v.strip_prefix("f/").or(v.strip_prefix("F/")) {
                    Some(r) => (true, r),
                    None => (false, v),
                };
                let x = finite(v, "aperture")?;
                if x <= 0.0 {
                    return Err("aperture must be positive".into());
                }
                if f && x < 0.5 {
                    return Err("no lens in air is faster than f/0.5".into());
                }
                self.aperture = if f { Aperture::FNumber(x) } else { Aperture::Epd(x) };
                *aperture = true;
            }
            "field" | "fields" => {
                need(1, "field 0 14 20")?;
                self.fields = tok[1..].iter().map(|t| finite(t, "field")).collect::<Result<_, _>>()?;
                if self.fields.len() > 12 {
                    return Err("at most 12 fields".into());
                }
            }
            "object" => {
                need(1, "object inf  or  object 200")?;
                let (d, _) = number(tok[1], "object distance")?;
                if d <= 0.0 {
                    return Err("object distance must be positive".into());
                }
                self.object = d.is_finite().then_some(d);
            }
            "wave" | "waves" | "wavelengths" => {
                need(1, "waves 486 588* 656")?;
                self.waves.clear();
                self.primary = usize::MAX;
                for t in &tok[1..] {
                    let (s, star) = match t.strip_suffix('*') { Some(s) => (s, true), None => (*t, false) };
                    let (s, w) = match s.split_once(':') {
                        Some((s, w)) => (s, finite(w, "wavelength weight")?),
                        None => (s, 1.0),
                    };
                    let nm = finite(s, "wavelength")?;
                    if !(150.0..=20000.0).contains(&nm) {
                        return Err(format!("wavelength {s} should be in nanometres, 150-20000"));
                    }
                    if w <= 0.0 {
                        return Err("wavelength weight must be positive".into());
                    }
                    if star {
                        self.primary = self.waves.len();
                    }
                    self.waves.push((nm / 1000.0, w));
                }
                if self.waves.len() > 9 {
                    return Err("at most 9 wavelengths".into());
                }
                if self.primary == usize::MAX {
                    self.primary = self.waves.len() / 2;
                }
            }
            "limits" => {
                for t in &tok[1..] {
                    let (k, v) = t.split_once('=').ok_or("write limits as centre=1 edge=0.8 air=0.1 length=80 back=20")?;
                    let v = finite(v, k)?;
                    if v < 0.0 {
                        return Err(format!("limit {k} must not be negative"));
                    }
                    match k {
                        "centre" | "center" => self.limits.centre = Some(v),
                        "edge" => self.limits.edge = Some(v),
                        "air" => self.limits.air = Some(v),
                        "length" => self.limits.length = Some(v),
                        "back" => self.limits.back = Some(v),
                        _ => return Err(format!("unknown limit \"{k}\"")),
                    }
                }
            }
            kind @ ("s" | "stop") => {
                need(2, "s radius thickness glass")?;
                if self.focus {
                    return Err("`focus` is only allowed as the last thickness".into());
                }
                if self.surfaces.len() >= 60 {
                    return Err("at most 60 surfaces".into());
                }
                let (r, vc) = number(tok[1], "radius")?;
                if r == 0.0 {
                    return Err("radius cannot be 0; write inf for a flat surface".into());
                }
                let mut s = Surface::new(1.0 / r, 0.0, Glass::Air);
                s.vary_c = vc;
                if tok[2].trim_end_matches('~').eq_ignore_ascii_case("focus") {
                    self.focus = true;
                    s.vary_t = tok[2].ends_with('~');
                } else {
                    let (t, vt) = number(tok[2], "thickness")?;
                    if !t.is_finite() {
                        return Err("thickness must be finite".into());
                    }
                    s.t = t;
                    s.vary_t = vt;
                }
                for t in &tok[3..] {
                    if let Some((k, v)) = t.split_once('=') {
                        let (x, vary) = number(v, k)?;
                        if !x.is_finite() {
                            return Err(format!("{k} must be finite"));
                        }
                        match k {
                            "k" => { s.k = x; s.vary_k = vary; }
                            "a4" | "a6" | "a8" | "a10" => {
                                let j = k[1..].parse::<usize>().unwrap() / 2 - 2;
                                s.a[j] = x;
                                s.vary_a[j] = vary;
                            }
                            "semi" => {
                                if x <= 0.0 || vary {
                                    return Err("semi must be a positive fixed number".into());
                                }
                                s.semi = Some(x);
                            }
                            _ => return Err(format!("unknown option \"{k}\" (k, a4, a6, a8, a10, semi)")),
                        }
                    } else {
                        if !s.glass.is_air() {
                            return Err(format!("two materials on one surface: \"{t}\""));
                        }
                        let (g, v) = match t.strip_suffix('~') { Some(g) => (g, true), None => (*t, false) };
                        s.glass = Glass::parse(g)?;
                        s.vary_glass = v && !s.glass.is_air();
                    }
                }
                if kind == "stop" {
                    if self.stop != usize::MAX {
                        return Err("there is already a stop".into());
                    }
                    self.stop = self.surfaces.len();
                }
                self.surfaces.push(s);
            }
            other => return Err(format!("unknown word \"{other}\" (name, aperture, field, object, waves, limits, s, stop)")),
        }
        Ok(())
    }

    /// Write the lens back in its own format. Parsing the result gives the same lens.
    pub fn write(&self) -> String {
        let mut o = String::new();
        let _ = writeln!(o, "name {}", self.name);
        let _ = match self.aperture {
            Aperture::FNumber(f) => writeln!(o, "aperture f/{f}"),
            Aperture::Epd(e) => writeln!(o, "aperture {e}"),
        };
        if let Some(d) = self.object {
            let _ = writeln!(o, "object {d}");
        }
        let _ = writeln!(o, "field {}", self.fields.iter().map(|f| f.to_string()).collect::<Vec<_>>().join(" "));
        let _ = writeln!(o, "waves {}", self.waves.iter().enumerate().map(|(i, (w, wt))| {
            format!("{}{}{}", sig(w * 1000.0, 8), if *wt != 1.0 { format!(":{wt}") } else { String::new() },
                if i == self.primary { "*" } else { "" })
        }).collect::<Vec<_>>().join(" "));
        let lim = [("centre", self.limits.centre), ("edge", self.limits.edge), ("air", self.limits.air),
            ("length", self.limits.length), ("back", self.limits.back)];
        if lim.iter().any(|l| l.1.is_some()) {
            let _ = writeln!(o, "limits {}", lim.iter().filter_map(|(k, v)| v.map(|v| format!("{k}={v}"))).collect::<Vec<_>>().join(" "));
        }
        let _ = writeln!(o, "#    radius        thickness     glass");
        let t = |b: bool| if b { "~" } else { "" };
        for (i, s) in self.surfaces.iter().enumerate() {
            let r = if s.c == 0.0 { "inf".into() } else { sig(1.0 / s.c, 8) };
            let last = i + 1 == self.surfaces.len();
            let th = if last && self.focus { "focus".into() } else { sig(s.t, 8) };
            let _ = write!(o, "{:4} {:<13} {:<13} {}", if i == self.stop { "stop" } else { "s" },
                r + t(s.vary_c), th + t(s.vary_t),
                if s.glass.is_air() { String::new() } else { s.glass.name() + t(s.vary_glass) });
            if s.k != 0.0 || s.vary_k {
                let _ = write!(o, " k={}{}", sig(s.k, 8), t(s.vary_k));
            }
            for j in 0..4 {
                if s.a[j] != 0.0 || s.vary_a[j] {
                    let _ = write!(o, " a{}={:e}{}", 4 + 2 * j, format!("{:.7e}", s.a[j]).parse::<f64>().unwrap(), t(s.vary_a[j]));
                }
            }
            if let Some(x) = s.semi {
                let _ = write!(o, " semi={x}");
            }
            while o.ends_with(' ') { o.pop(); }
            o.push('\n');
        }
        o
    }

    pub fn max_field(&self) -> f64 {
        self.fields.iter().cloned().fold(0.0, |a, b| if b.abs() > f64::abs(a) { b } else { a })
    }

    /// Multiply every length by f. A scaled lens has the same rays, scaled.
    pub fn scale(&mut self, f: f64) {
        for s in &mut self.surfaces {
            s.c /= f;
            s.t *= f;
            for j in 0..4 {
                s.a[j] /= f.powi(3 + 2 * j as i32);
            }
        }
    }

    /// Runs of glass: (first surface, last surface). A cemented group is one run.
    pub fn elements(&self) -> Vec<(usize, usize)> {
        let mut v = vec![];
        let mut start = None;
        for (i, s) in self.surfaces.iter().enumerate() {
            match (s.glass.is_air(), start) {
                (false, None) => start = Some(i),
                (true, Some(a)) => { v.push((a, i)); start = None; }
                _ => {}
            }
        }
        v
    }
}

/// Shortest decimal with at most n significant digits.
pub fn sig(x: f64, n: usize) -> String {
    if x == 0.0 || !x.is_finite() {
        return x.to_string();
    }
    let r: f64 = format!("{:.*e}", n - 1, x).parse().unwrap();
    if r.abs() >= 1e9 || r.abs() < 1e-5 { format!("{r:e}") } else { r.to_string() }
}
