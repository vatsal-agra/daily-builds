use meniscus::analyse::*;
use meniscus::glass::{catalogue, Glass};
use meniscus::invent::{invent, Spec};
use meniscus::imaging::{card, png, read_ppm, Frame, Scene};
use meniscus::tolerance::{batch, GRADES};
use meniscus::lens::{sig, Lens};
use meniscus::optimise::{mark_all, optimise, Opts};
use meniscus::trace::Model;
use meniscus::{draw, json};
use std::io::{Read, Write};
use std::process::ExitCode;

const HELP: &str = "\
meniscus - a lens-design laboratory

  meniscus info FILE                 focal length, pupils, sizes, anything that cannot be built
  meniscus analyse FILE [--freq 10,30,50]
                                     aberrations by surface, spots, wavefront, MTF, distortion
  meniscus draw FILE -o out.svg      cross-section with rays
  meniscus optimise FILE [-o out.lens] [--all] [--efl MM | --mag M] [--hops N] [--keep-glass]
                                     improve what is marked with ~ (--all frees everything)
  meniscus invent [--efl 50] [--f 4] [--field 20] [--elements 3] [--starts 1500] [--seed 1]
                  [--back MM] [--length MM] [--no-cement] [--keep 5] [-o DIR]
                                     design a lens from a specification alone
  meniscus tolerance FILE [--grade commercial|precision|high] [--count 1000] [--limit UM]
                                     simulate making the lens with workshop errors
  meniscus picture FILE -o out.png [--in photo.ppm] [--pixel UM [--at X,Y]]
                                     a picture, or a test card, as this lens would show it;
                                     --pixel looks closely at one place, -1..1 across the field
  meniscus glass [NAME]              the catalogue, or one glass and its nearest neighbours
  meniscus rays FILE                 a set of traced rays as JSON, for checking elsewhere

FILE may be - for standard input. The lens format is described in the README.
";

struct Args { pos: Vec<String>, opt: Vec<(String, Option<String>)> }

/// Options that take no value.
const FLAGS: [&str; 3] = ["all", "keep-glass", "no-cement"];

impl Args {
    fn parse(known: &[&str]) -> Result<Args, String> {
        let mut a = Args { pos: vec![], opt: vec![] };
        let mut it = std::env::args().skip(2);
        while let Some(s) = it.next() {
            if let Some(k) = s.strip_prefix("--").or((s == "-o").then_some("o")) {
                let (k, v) = match k.split_once('=') { Some((k, v)) => (k, Some(v.to_string())), None => (k, None) };
                if !known.contains(&k) { return Err(format!("unknown option {s} here")); }
                let v = if FLAGS.contains(&k) { None } else { Some(v.or_else(|| it.next()).ok_or(format!("{s} needs a value"))?) };
                a.opt.push((k.into(), v));
            } else {
                a.pos.push(s);
            }
        }
        Ok(a)
    }
    fn has(&self, k: &str) -> bool { self.opt.iter().any(|o| o.0 == k) }
    fn text(&self, k: &str) -> Option<&str> { self.opt.iter().rev().find(|o| o.0 == k).and_then(|o| o.1.as_deref()) }
    fn num(&self, k: &str) -> Result<Option<f64>, String> {
        self.text(k).map(|v| v.parse::<f64>().ok().filter(|x| x.is_finite()).ok_or(format!("--{k} needs a number, got \"{v}\""))).transpose()
    }
    fn count(&self, k: &str) -> Result<Option<usize>, String> {
        self.text(k).map(|v| v.parse::<usize>().map_err(|_| format!("--{k} needs a whole number, got \"{v}\""))).transpose()
    }
    fn lens(&self) -> Result<Lens, String> {
        match &self.pos[..] {
            [f] => {
                let mut s = String::new();
                if f == "-" { std::io::stdin().read_to_string(&mut s).map_err(|e| e.to_string())?; }
                else { s = std::fs::read_to_string(f).map_err(|e| format!("{f}: {e}"))?; }
                Lens::parse(&s).map_err(|e| format!("{f}: {e}"))
            }
            [] => Err("which lens file?".into()),
            _ => Err("one lens file at a time".into()),
        }
    }
}

fn save(path: &str, s: &[u8]) -> Result<(), String> { std::fs::write(path, s).map_err(|e| format!("{path}: {e}")) }

fn main() -> ExitCode {
    let cmd = std::env::args().nth(1).unwrap_or("help".into());
    let mut out = String::new();
    let r = run(&cmd, &mut out);
    // A closed pipe (`| head`) is not an error.
    let _ = std::io::stdout().write_all(out.as_bytes());
    match r {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => { eprintln!("meniscus: {e}"); ExitCode::FAILURE }
    }
}

macro_rules! say { ($o:expr, $($t:tt)*) => { { $o.push_str(&format!($($t)*)); $o.push('\n'); } } }

fn unit(l: &Lens) -> &'static str { if l.object.is_some() { "mm" } else { "°" } }

fn run(cmd: &str, o: &mut String) -> Result<(), String> {
    match cmd {
        "help" | "-h" | "--help" => o.push_str(HELP),
        "info" => {
            let l = Args::parse(&[])?.lens()?;
            let m = Model::new(&l)?;
            let f = &m.first;
            say!(o, "{}", l.name);
            say!(o, "  focal length     {:.4} mm", f.efl);
            if l.object.is_some() { say!(o, "  magnification    {:.5}", f.mag); }
            say!(o, "  f-number         f/{:.3}", 0.5 / f.marginal.u.last().unwrap().abs());
            say!(o, "  entrance pupil   {:.4} mm wide, {:.4} mm from the first surface", f.epd, f.ep);
            say!(o, "  paraxial focus   {:.4} mm behind the last surface (image plane at {:.4})", f.bfl, m.sys.s.last().unwrap().t);
            say!(o, "  length           {:.4} mm from first surface to image", m.sys.track());
            say!(o, "  stop             surface {}, {:.4} mm across", l.stop + 1, 2.0 * f.stop_semi);
            if let Ok(s) = m.semis() {
                say!(o, "  clear diameters  {}", s.iter().map(|x| format!("{:.2}", 2.0 * x)).collect::<Vec<_>>().join("  "));
            }
            let bad = m.faults();
            if bad.is_empty() { say!(o, "  can be built: yes"); }
            for b in bad { say!(o, "  PROBLEM: {b}"); }
        }
        "analyse" | "analyze" => {
            let a = Args::parse(&["freq"])?;
            let l = a.lens()?;
            let freq: Vec<f64> = a.text("freq").unwrap_or("10,30,50").split(',')
                .map(|s| s.parse::<f64>().ok().filter(|x| *x > 0.0).ok_or(format!("--freq: \"{s}\" is not a positive number"))).collect::<Result<_, _>>()?;
            let m = Model::new(&l)?;
            for b in m.faults() { say!(o, "PROBLEM: {b}"); }
            say!(o, "Third-order aberrations, blur or displacement at the image in micrometres");
            say!(o, "  surface {}", SEIDEL_NAMES.map(|n| format!("{n:>10}")).join(""));
            let k = 500.0 / m.first.marginal.u.last().unwrap().abs();
            let s = seidel_of(&m);
            let row = |v: &[f64; 7]| v.map(|x| format!("{:>10.1}", if (x * k).abs() < 0.05 { 0.0 } else { x * k })).join("");
            for (i, v) in s.iter().enumerate() { say!(o, "  {:>4}{}   {}", i + 1, if i == l.stop { " s " } else { "   " }, row(v)); }
            let sum = s.iter().fold([0.0; 7], |mut a, v| { for j in 0..7 { a[j] += v[j] } a });
            say!(o, "  total     {}", row(&sum));
            let na = m.first.marginal.u.last().unwrap().abs();
            say!(o, "\nBy field (spots in micrometres; a perfect lens would blur to {:.1})", 1.22 * l.waves[l.primary].0 / (2.0 * na));
            let h: String = freq.iter().map(|f| format!("{:>14}", format!("{} c/mm t/s", f))).collect();
            say!(o, "  {:>8} {:>9} {:>8} {:>8} {:>9} {:>7} {:>6}{h}", "field", "height", "spot rms", "largest", "wave rms", "dist %", "light");
            let mut base = None;
            for &f in &l.fields {
                let s = match spot(&m, f, false) { Ok(s) => s, Err(e) => { say!(o, "  {f:>7}{} {e}", unit(&l)); continue } };
                let wv = Wave::new(&m, f, l.primary).map(|w| w.rms(&m)).unwrap_or(f64::NAN);
                let q = mtf(&m, f, 64)?;
                let b = *base.get_or_insert(q.area);
                let id = m.ideal(f);
                let c: String = freq.iter().map(|&v| format!("{:>14}", format!("{:.2}/{:.2}{}", sample(&q.tan, q.step, v), sample(&q.sag, q.step, v), if q.sound { "" } else { "?" }))).collect();
                say!(o, "  {:>7}{} {:>9.4} {:>8.2} {:>8.2} {:>9.3} {:>7.3} {:>5.0}%{c}", f, unit(&l), s.y, s.rms * 1e3, s.radius * 1e3, wv,
                    if id != 0.0 { (s.y / id - 1.0) * 100.0 } else { 0.0 }, 100.0 * q.area / b);
            }
            say!(o, "\nOverall rms spot {:.2} um. Moving the image plane by {:+.4} mm would give the smallest spots.", overall(&m)? * 1e3, best_focus(&m));
            say!(o, "\nFocus along the field (mm from the image plane)\n  {:>8} {:>12} {:>12}", "field", "tangential", "sagittal");
            if l.max_field() != 0.0 { for p in field_curve(&m, 5) { say!(o, "  {:>7.2}{} {:>12.4} {:>12.4}", p.f, unit(&l), p.tan, p.sag); } }
        }
        "draw" => {
            let a = Args::parse(&["o"])?;
            let s = draw::layout(&Model::new(&a.lens()?)?, 1000.0)?;
            match a.text("o") { Some(p) => { save(p, s.as_bytes())?; say!(o, "wrote {p}") } None => o.push_str(&s) }
        }
        "optimise" | "optimize" => {
            let a = Args::parse(&["o", "all", "efl", "mag", "hops", "keep-glass", "seed"])?;
            let mut l = a.lens()?;
            if a.has("all") { mark_all(&mut l, true) }
            let opts = Opts { target: if l.object.is_some() { a.num("mag")? } else { a.num("efl")? }, glasses: !a.has("keep-glass"), hops: a.count("hops")?.unwrap_or(0), seed: a.count("seed")?.unwrap_or(1) as u64, ..Default::default() };
            if l.object.is_some() && a.has("efl") { return Err("--efl is for distant objects; with a near one use --mag (negative turns the image over)".into()); }
            if l.object.is_none() && a.has("mag") { return Err("--mag is for near objects; use --efl here".into()); }
            let (b, r) = optimise(&l, &opts, &mut |_| {})?;
            let m = Model::new(&b)?;
            let was = r.before.map_or("could not be traced".into(), |b| format!("{:.2} um", b * 1e3));
            eprintln!("{} variables. RMS spot over all fields: {was} -> {:.2} um. Focal length {:.4} mm.", r.vars, r.after * 1e3, m.first.efl);
            for s in &r.swaps { eprintln!("  glass {s}"); }
            if r.before.is_some_and(|b| r.after > 0.999 * b) { eprintln!("  Nothing better was found. The focal length is held, so it takes several marked values to gain anything."); }
            for f in m.faults() { eprintln!("  PROBLEM: {f}"); }
            if r.breach > 1e-3 * m.first.efl.abs() { eprintln!("  PROBLEM: a limit on thickness or length is still broken by {:.3} mm", r.breach); }
            match a.text("o") { Some(p) => { save(p, b.write().as_bytes())?; say!(o, "wrote {p}") } None => o.push_str(&b.write()) }
        }
        "invent" => {
            let a = Args::parse(&["efl", "f", "field", "elements", "starts", "seed", "back", "length", "no-cement", "keep", "o"])?;
            if !a.pos.is_empty() { return Err(format!("invent takes options only, not \"{}\"", a.pos[0])); }
            let d = Spec::default();
            let s = Spec {
                efl: a.num("efl")?.unwrap_or(d.efl), fno: a.num("f")?.unwrap_or(d.fno), field: a.num("field")?.unwrap_or(d.field),
                elements: a.count("elements")?.unwrap_or(d.elements), starts: a.count("starts")?.unwrap_or(d.starts), keep: a.count("keep")?.unwrap_or(d.keep),
                seed: a.count("seed")?.unwrap_or(1) as u64, back: a.num("back")?, length: a.num("length")?, cement: !a.has("no-cement"), ..d
            };
            let v = invent(&s, &mut |m| eprintln!("  {m}"))?;
            say!(o, "{} mm f/{}, half field {}°, {} element{}", s.efl, s.fno, s.field, s.elements, if s.elements == 1 { "" } else { "s" });
            say!(o, "      rms spot  length  shape (| is the stop)");
            for (i, f) in v.iter().enumerate() {
                let m = Model::new(&f.lens)?;
                say!(o, "  {:>2}. {:>6.2} um {:>6.1}  {:<16} {}", i + 1, f.rms * 1e3, m.sys.track(), f.shape, f.kin);
            }
            match a.text("o") {
                Some(dir) => {
                    std::fs::create_dir_all(dir).map_err(|e| format!("{dir}: {e}"))?;
                    for (i, f) in v.iter().enumerate() { save(&format!("{dir}/{}.lens", i + 1), f.lens.write().as_bytes())?; }
                    say!(o, "wrote {} lens files to {dir}/", v.len());
                }
                None => say!(o, "\nThe best one:\n\n{}", v[0].lens.write()),
            }
        }
        "tolerance" => {
            let a = Args::parse(&["grade", "count", "seed", "limit"])?;
            let l = a.lens()?;
            let m = Model::new(&l)?;
            let name = a.text("grade").unwrap_or("precision");
            let g = GRADES.iter().find(|g| g.0 == name).ok_or(format!("--grade should be commercial, precision or high, not \"{name}\""))?.1;
            let b = batch(&m, &g, a.count("count")?.unwrap_or(1000), a.count("seed")?.unwrap_or(1) as u64)?;
            let limit = a.num("limit")?.map_or(1.5 * b.nominal, |x| x / 1e3);
            say!(o, "{} at {name} grade: radius {}%, thickness {} mm, index {}, decentre {} mm, tilt {}'", l.name, g.radius * 100.0, g.thick, g.index, g.decentre, g.tilt);
            say!(o, "RMS spot over the field, refocused: {:.2} um as designed", b.nominal * 1e3);
            for q in [50, 80, 90, 98] { say!(o, "  {q}% of {} simulated lenses are better than {:.2} um", b.made.len(), b.quantile(q as f64 / 100.0) * 1e3); }
            say!(o, "  {:.0}% stay below {:.2} um", b.yield_at(limit) * 100.0, limit * 1e3);
            say!(o, "Most sensitive (added blur with that one error at its limit)");
            for (n, v) in b.blame.iter().take(8) { say!(o, "  {:>7.2} um  {n}", v * 1e3); }
        }
        "picture" => {
            let a = Args::parse(&["in", "o", "pixel", "at"])?;
            let l = a.lens()?;
            let out = a.text("o").ok_or("where to? add -o out.png")?;
            let (w, h, src) = match a.text("in") {
                Some(p) => read_ppm(&std::fs::read(p).map_err(|e| format!("{p}: {e}"))?).map_err(|e| format!("{p}: {e}"))?,
                None => (720, 480, card(720, 480)),
            };
            let at = match a.text("at") {
                None => [0.0, 0.0],
                Some(t) => { let v: Vec<f64> = t.split(',').filter_map(|x| x.parse().ok()).collect(); if v.len() != 2 { return Err("--at needs two numbers, like 0.5,0.3".into()); } [v[0], v[1]] }
            };
            if a.has("at") && !a.has("pixel") { return Err("--at chooses where to look closely, so it also needs --pixel".into()); }
            let s = Scene::new(&l)?;
            let r = s.render(&src, &Frame { w, h, pitch: a.num("pixel")?.map(|x| x / 1e3), at })?;
            save(out, &png(w, h, &r))?;
            say!(o, "wrote {out}");
        }
        "glass" => {
            let a = Args::parse(&[])?;
            let row = |e: &meniscus::glass::Entry| format!("  {:<10} nd {:.5}  Vd {:>5.2}  {:<8} {:.0}-{:.0} nm", e.name, e.nd, e.vd, e.group, e.lo * 1e3, e.hi * 1e3);
            match a.pos.first() {
                None => for e in catalogue() { say!(o, "{}", row(e)); },
                Some(n) => {
                    let g = Glass::parse(n)?;
                    if g.is_air() { return Err("air is taken to have index 1 at every wavelength".into()); }
                    if let Glass::Cat(i) = g { say!(o, "{}", row(&catalogue()[i])); }
                    say!(o, "nearest in index and dispersion:");
                    for g in meniscus::optimise::neighbours(&g, &[(0.55, 1.0)], 8) { if let Glass::Cat(i) = g { say!(o, "{}", row(&catalogue()[i])); } }
                }
            }
        }
        "rays" => {
            let l = Args::parse(&[])?.lens()?;
            let m = Model::new(&l)?;
            let mut rays = vec![];
            for &f in &l.fields { for w in 0..l.waves.len() { for (px, py) in [(0.0, 0.0), (0.0, 1.0), (0.0, -1.0), (1.0, 0.0), (0.6, 0.6), (-0.3, 0.8)] {
                if let Ok((a, r)) = m.aim(f, w, px, py, None).and_then(|a| Ok((a, m.shoot(f, w, a.xy)?))) {
                    let s = m.sys.launch(m.first.ep, f, a.xy[0], a.xy[1]);
                    rays.push(json::object(&[("wave", json::num(l.waves[w].0)), ("start", json::list(s.p, json::exact)), ("dir", json::list(s.d, json::exact)),
                        ("end", json::list(r.p, json::exact)), ("enddir", json::list(r.d, json::exact)), ("opl", json::exact(r.opl - s.opl))]));
                }
            } } }
            let surf = json::list(l.surfaces.iter().enumerate(), |(i, s)| json::object(&[("c", json::exact(s.c)), ("k", json::exact(s.k)), ("a", json::list(s.a, json::exact)),
                ("t", json::exact(m.sys.s[i].t)), ("glass", json::text(&s.glass.name())), ("n", json::list(0..l.waves.len(), |w| json::exact(m.sys.n[w][i + 1])))]));
            say!(o, "{}", json::object(&[("name", json::text(&l.name)), ("efl", json::exact(m.first.efl)), ("ep", json::exact(m.first.ep)), ("epd", json::exact(m.first.epd)),
                ("stop", l.stop.to_string()), ("primary", l.primary.to_string()), ("fields", json::list(&l.fields, |f| sig(*f, 12))),
                ("waves", json::list(&l.waves, |w| json::exact(w.0))), ("surfaces", surf), ("rays", format!("[{}]", rays.join(",")))]));
        }
        _ => return Err(format!("unknown command \"{cmd}\"; try `meniscus help`")),
    }
    Ok(())
}
