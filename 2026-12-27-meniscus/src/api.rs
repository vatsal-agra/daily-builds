//! What the studio calls. One command line and one body in, JSON or pixels out.
use crate::analyse::*;
use crate::invent::{Search, Spec};
use crate::json::{list, num, object, text};
use crate::lens::Lens;
use crate::optimise::{mark_all, optimise, Opts};
use crate::tolerance::{batch, GRADES};
use crate::trace::Model;
use crate::{draw, imaging};
use std::cell::RefCell;

thread_local! { static SEARCH: RefCell<Option<Search>> = const { RefCell::new(None) }; }

fn arg<'a>(a: &[(&'a str, &'a str)], k: &str) -> Option<&'a str> { a.iter().find(|x| x.0 == k).map(|x| x.1) }
fn number(a: &[(&str, &str)], k: &str) -> Result<Option<f64>, String> {
    arg(a, k).map(|v| v.parse::<f64>().ok().filter(|x| x.is_finite()).ok_or(format!("{k} should be a number"))).transpose()
}
fn pairs(v: &[(f64, f64)], k: f64) -> String { list(v, |p| format!("[{},{}]", num(p.0), num(p.1 * k))) }

/// `cmd` is a word followed by key=value pairs. Lengths in the answers are mm, blurs micrometres.
pub fn call(cmd: &str, body: &str) -> Result<String, String> {
    let mut it = cmd.split_whitespace();
    let word = it.next().unwrap_or("");
    let a: Vec<(&str, &str)> = it.filter_map(|t| t.split_once('=')).collect();
    match word {
        "study" => study(&Lens::parse(body)?, number(&a, "n")?.unwrap_or(48.0).clamp(16.0, 96.0) as usize),
        "optimise" => {
            let mut l = Lens::parse(body)?;
            if arg(&a, "all") == Some("1") { mark_all(&mut l, true) }
            let o = Opts { target: number(&a, "target")?, glasses: arg(&a, "glass") != Some("0"), ..Default::default() };
            let (b, r) = optimise(&l, &o, &mut |_| {})?;
            Ok(object(&[("text", text(&b.write())), ("before", r.before.map_or("null".into(), |x| num(x * 1e3))), ("after", num(r.after * 1e3)), ("swaps", list(&r.swaps, |s| text(s)))]))
        }
        "invent" => {
            let d = Spec::default();
            let s = Spec {
                efl: number(&a, "efl")?.unwrap_or(d.efl), fno: number(&a, "f")?.unwrap_or(d.fno), field: number(&a, "field")?.unwrap_or(d.field),
                elements: number(&a, "elements")?.unwrap_or(3.0) as usize, starts: number(&a, "starts")?.unwrap_or(600.0) as usize, seed: number(&a, "seed")?.unwrap_or(1.0) as u64,
                back: number(&a, "back")?, length: number(&a, "length")?, ..d
            };
            let q = Search::new(s)?;
            SEARCH.with(|x| *x.borrow_mut() = Some(q));
            Ok("{}".into())
        }
        "step" => SEARCH.with(|x| {
            let mut x = x.borrow_mut();
            let q = x.as_mut().ok_or("no search is running")?;
            let (stage, part) = q.step(number(&a, "n")?.unwrap_or(1.0).max(1.0) as usize);
            let found = if stage < 4 { "null".into() } else {
                list(q.found()?, |f| {
                    let m = Model::new(&f.lens);
                    let (svg, len) = m.map(|m| (draw::layout(&m, 260.0).unwrap_or_default(), m.sys.track())).unwrap_or_default();
                    object(&[("text", text(&f.lens.write())), ("rms", num(f.rms * 1e3)), ("shape", text(&f.shape)), ("kin", text(f.kin)), ("length", num(len)), ("svg", text(&svg))])
                })
            };
            Ok(object(&[("stage", stage.to_string()), ("part", num(part)), ("found", found)]))
        }),
        "tolerance" => {
            let m = Model::new(&Lens::parse(body)?)?;
            let g = arg(&a, "grade").and_then(|n| GRADES.iter().find(|g| g.0 == n)).ok_or("unknown grade")?.1;
            let b = batch(&m, &g, number(&a, "count")?.unwrap_or(400.0) as usize, 1)?;
            Ok(object(&[("nominal", num(b.nominal * 1e3)), ("made", list(&b.made, |x| num(x * 1e3))), ("blame", list(&b.blame, |(n, v)| format!("[{},{}]", text(n), num(v * 1e3)))),
                ("grade", object(&[("radius", num(g.radius * 100.0)), ("thick", num(g.thick)), ("index", num(g.index)), ("decentre", num(g.decentre)), ("tilt", num(g.tilt))]))]))
        }
        "glasses" => Ok(list(crate::glass::catalogue(), |e| format!("[{},{},{}]", text(&e.name), num(e.nd), num(e.vd)))),
        _ => Err(format!("unknown command {word}")),
    }
}

fn study(l: &Lens, n: usize) -> Result<String, String> {
    let m = Model::new(l)?;
    let svg = draw::layout(&m, 1200.0)?;
    let f = &m.first;
    let u = f.marginal.u.last().unwrap().abs();
    let k = 500.0 / u;
    let mut base = None;
    let mut fields = vec![];
    for &x in &l.fields {
        let s = spot(&m, x, true)?;
        let q = mtf(&m, x, n)?;
        let b = *base.get_or_insert(q.area);
        let id = m.ideal(x);
        let size = |v: &[(f64, f64)]| list(v, |c| format!("{:.4}", c.0.hypot(c.1).min(1.0)));
        fields.push(object(&[
            ("f", num(x)), ("y", num(s.y)), ("rms", num(s.rms * 1e3)), ("radius", num(s.radius * 1e3)), ("centroid", num(s.centroid * 1e3)),
            ("wave", Wave::new(&m, x, l.primary).map(|w| num(w.rms(&m))).unwrap_or("null".into())),
            ("dist", num(if id != 0.0 { (s.y / id - 1.0) * 100.0 } else { 0.0 })), ("light", num(100.0 * q.area / b)),
            ("pts", list(&s.pts, |p| format!("[{},{:.3},{:.3}]", p.0, p.1 * 1e3, p.2 * 1e3))),
            ("fans", list(fans(&m, x, 24), |f| object(&[("tan", pairs(&f.tan, 1e3)), ("sag", pairs(&f.sag, 1e3))]))),
            ("step", num(q.step)), ("tan", size(&q.tan)), ("sag", size(&q.sag)), ("sound", q.sound.to_string()),
        ]));
    }
    Ok(object(&[
        ("name", text(&l.name)), ("svg", text(&svg)), ("near", l.object.is_some().to_string()),
        ("efl", num(f.efl)), ("mag", num(f.mag)), ("fno", num(0.5 / u)), ("epd", num(f.epd)), ("bfl", num(f.bfl)), ("track", num(m.sys.track())),
        ("back", num(m.sys.s.last().unwrap().t)), ("faults", list(m.faults(), |s| text(&s))),
        ("overall", num(overall(&m)? * 1e3)), ("shift", num(best_focus(&m))), ("airy", num(1.22 * l.waves[l.primary].0 / (2.0 * u))),
        ("cutoff", num(2.0 * u / (l.waves[l.primary].0 * 1e-3))), ("waves", list(&l.waves, |w| num(w.0 * 1e3))),
        ("seidel", list(seidel_of(&m), |s| list(s, |v| num(v * k)))), ("fields", format!("[{}]", fields.join(","))),
        ("curve", if l.max_field() == 0.0 { "[]".into() } else { list(field_curve(&m, 24), |p| format!("[{},{},{},{}]", num(p.f), num(p.tan), num(p.sag), num(p.dist * 100.0))) }),
    ]))
}

/// Picture through a lens. An empty source means the built-in card.
pub fn picture(cmd: &str, body: &str, rgb: &[u8]) -> Result<Vec<u8>, String> {
    let a: Vec<(&str, &str)> = cmd.split_whitespace().filter_map(|t| t.split_once('=')).collect();
    let get = |k: &str| number(&a, k)?.ok_or(format!("{k} is missing"));
    let (w, h) = (get("w")? as usize, get("h")? as usize);
    let card;
    let src = if rgb.is_empty() { card = imaging::card(w, h); &card } else { rgb };
    if arg(&a, "plain") == Some("1") { return Ok(src.to_vec()); }
    let s = imaging::Scene::new(&Lens::parse(body)?)?;
    s.render(src, &imaging::Frame { w, h, pitch: number(&a, "pixel")?.map(|p| p / 1e3), at: [number(&a, "x")?.unwrap_or(0.0), number(&a, "y")?.unwrap_or(0.0)] })
}

/// The WebAssembly face: a page writes "command \n body" (and pixels) into memory from `take`,
/// calls `run`, and reads `size` bytes at the returned address. The first byte is 1 for success.
#[cfg(target_arch = "wasm32")]
mod wasm {
    use std::cell::RefCell;
    thread_local! { static IO: RefCell<(Vec<u8>, Vec<u8>)> = const { RefCell::new((vec![], vec![])) }; }
    #[no_mangle]
    pub extern "C" fn take(n: usize) -> *mut u8 { IO.with(|x| { let x = &mut x.borrow_mut().0; x.clear(); x.resize(n, 0); x.as_mut_ptr() }) }
    #[no_mangle]
    pub extern "C" fn size() -> usize { IO.with(|x| x.borrow().1.len()) }
    #[no_mangle]
    pub extern "C" fn run(words: usize) -> *const u8 {
        let input = IO.with(|x| std::mem::take(&mut x.borrow_mut().0));
        let (t, rgb) = input.split_at(words.min(input.len()));
        let t = String::from_utf8_lossy(t);
        let (cmd, body) = t.split_once('\n').unwrap_or((&t, ""));
        let r = if cmd.starts_with("picture") { super::picture(cmd, body, rgb) } else { super::call(cmd, body).map(String::into_bytes) };
        let mut out = vec![r.is_ok() as u8];
        out.extend(match r { Ok(b) => b, Err(e) => e.into_bytes() });
        IO.with(|x| { x.borrow_mut().1 = out; x.borrow().1.as_ptr() })
    }
}
