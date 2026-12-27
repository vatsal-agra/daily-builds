//! Dispersion formulas and the glass catalogue.
use std::sync::OnceLock;

pub const LD: f64 = 0.5875618;
pub const LF: f64 = 0.4861327;
pub const LC: f64 = 0.6562725;

#[derive(Clone, Debug, PartialEq)]
pub enum Glass {
    Air,
    /// Index into the catalogue.
    Cat(usize),
    /// A made-up glass from its index at the d line and its Abbe number.
    Model(f64, f64),
}

pub struct Entry {
    pub name: String,
    pub group: String,
    b: [f64; 6],
    pub lo: f64,
    pub hi: f64,
    pub nd: f64,
    pub vd: f64,
}

impl Entry {
    fn n(&self, um: f64) -> f64 {
        let l2 = um * um;
        let b = &self.b;
        (1.0 + b[0] * l2 / (l2 - b[1]) + b[2] * l2 / (l2 - b[3]) + b[4] * l2 / (l2 - b[5])).sqrt()
    }
}

pub fn catalogue() -> &'static Vec<Entry> {
    static CAT: OnceLock<Vec<Entry>> = OnceLock::new();
    CAT.get_or_init(|| {
        include_str!("../data/glass.csv")
            .lines()
            .filter(|l| !l.starts_with('#') && !l.is_empty())
            .map(|l| {
                let f: Vec<&str> = l.split(',').collect();
                let x = |i: usize| f[i].parse::<f64>().expect("catalogue number");
                let mut e = Entry {
                    name: f[0].into(),
                    group: f[1].into(),
                    b: [x(2), x(3), x(4), x(5), x(6), x(7)],
                    lo: x(8),
                    hi: x(9),
                    nd: 0.0,
                    vd: 0.0,
                };
                e.nd = e.n(LD);
                e.vd = (e.nd - 1.0) / (e.n(LF) - e.n(LC));
                e
            })
            .collect()
    })
}

impl Glass {
    pub fn parse(s: &str) -> Result<Glass, String> {
        if s.eq_ignore_ascii_case("air") {
            return Ok(Glass::Air);
        }
        if let Some((a, b)) = s.split_once('/') {
            if let (Ok(n), Ok(v)) = (a.parse::<f64>(), b.parse::<f64>()) {
                if !(1.2..=4.5).contains(&n) || !(10.0..=150.0).contains(&v) {
                    return Err(format!("model glass {s} is outside the range 1.2-4.5 / 10-150"));
                }
                return Ok(Glass::Model(n, v));
            }
        }
        let cat = catalogue();
        if let Some(i) = cat.iter().position(|e| e.name.eq_ignore_ascii_case(s)) {
            return Ok(Glass::Cat(i));
        }
        let up = s.to_uppercase();
        // "SK16" when only "N-SK16" exists, "BK7" for "N-BK7", and so on.
        let mut near: Vec<&str> = cat
            .iter()
            .filter(|e| up.len() > 1 && (e.name.contains(&up) || up.contains(e.name.as_str())))
            .map(|e| e.name.as_str())
            .collect();
        near.sort_by_key(|n| (!n.ends_with(&format!("-{up}")), !up.starts_with(n), n.len().abs_diff(up.len())));
        near.truncate(4);
        Err(if near.is_empty() {
            format!("unknown glass \"{s}\" (see `meniscus glass`; or write index/Abbe, like 1.62/60)")
        } else {
            format!("unknown glass \"{s}\"; did you mean {}?", near.join(", "))
        })
    }

    pub fn n(&self, um: f64) -> f64 {
        match self {
            Glass::Air => 1.0,
            Glass::Cat(i) => catalogue()[*i].n(um),
            Glass::Model(nd, vd) => {
                let b = (nd - 1.0) / vd / (1.0 / (LF * LF) - 1.0 / (LC * LC));
                nd + b * (1.0 / (um * um) - 1.0 / (LD * LD))
            }
        }
    }
    pub fn range(&self) -> (f64, f64) {
        match self {
            Glass::Cat(i) => (catalogue()[*i].lo, catalogue()[*i].hi),
            _ => (0.0, 1e9),
        }
    }
    pub fn nd_vd(&self) -> (f64, f64) {
        match self {
            Glass::Air => (1.0, 1e9),
            Glass::Cat(i) => (catalogue()[*i].nd, catalogue()[*i].vd),
            Glass::Model(n, v) => (*n, *v),
        }
    }
    pub fn name(&self) -> String {
        match self {
            Glass::Air => "air".into(),
            Glass::Cat(i) => catalogue()[*i].name.clone(),
            Glass::Model(n, v) => format!("{n}/{v}"),
        }
    }
    pub fn is_air(&self) -> bool { *self == Glass::Air }
}
