//! Lens files, the optimiser and the inventor.
use meniscus::analyse::*;
use meniscus::invent::{invent, Spec};
use meniscus::lens::Lens;
use meniscus::optimise::*;
use meniscus::trace::Model;

fn file(n: &str) -> Lens { Lens::parse(&std::fs::read_to_string(format!("designs/{n}.lens")).unwrap()).unwrap() }

#[test]
fn derivatives_match_finite_differences() {
    for (name, kind) in [("cooke", Kind::Real), ("cooke", Kind::Third), ("double-gauss", Kind::Real), ("double-gauss", Kind::Third), ("asphere", Kind::Real), ("asphere", Kind::Third), ("relay", Kind::Real), ("relay", Kind::Third)] {
        let mut l = file(name);
        if !["asphere", "relay"].contains(&name) { mark_all(&mut l, false); }
        if name == "asphere" { l.surfaces[0].a = [1e-4, -1e-6, 0.0, 0.0]; }
        let t = Task::new(&l, kind, &Opts::default()).unwrap();
        let x = t.start();
        let (r, j, _, jc) = t.jacobian(&x).unwrap();
        for k in 0..x.len() {
            let h = 1e-5;
            let step = |d: f64| { let mut y = x.clone(); y[k] += d; let (r, _, c, _) = t.jacobian(&y).unwrap(); (r, c) };
            let (a, b) = (step(h), step(-h));
            let big = j[k].iter().fold(1e-6f64, |a, b| a.max(b.abs()));
            for i in 0..r.len() {
                let d = (a.0[i] - b.0[i]) / (2.0 * h);
                assert!((d - j[k][i]).abs() < 1e-5 * big, "{name} {:?} residual {i}: {} against {d}", t.vars[k], j[k][i]);
            }
            assert!(((a.1 - b.1) / (2.0 * h) - jc[k]).abs() < 1e-5 * (1.0 + jc[k].abs()));
        }
    }
}

#[test]
fn optimising_improves_and_holds_the_focal_length() {
    for name in ["cooke", "double-gauss"] {
        let mut l = file(name);
        mark_all(&mut l, false);
        let f0 = Model::new(&l).unwrap().first.efl;
        let (b, r) = optimise(&l, &Opts { glasses: false, ..Default::default() }, &mut |_| {}).unwrap();
        let m = Model::new(&b).unwrap();
        assert!(r.after < 0.96 * r.before.unwrap(), "{name}: {r:?}");
        assert!((m.first.efl / f0 - 1.0).abs() < 1e-9);
        assert!(m.faults().is_empty() && r.breach < 1e-3 * f0, "{name} {:?} {}", m.faults(), r.breach);
        // Nothing nearby is better.
        let t = Task::new(&b, Kind::Real, &Opts::default()).unwrap();
        let x = t.start();
        let c = t.cost(&x).unwrap().0;
        let (_, again) = t.solve(&x, 60, |_| {}).unwrap();
        assert!(again > 0.99 * c, "{name}: {c} could still fall to {again}");
    }
}

#[test]
fn only_marked_numbers_change() {
    let mut l = file("cooke");
    l.surfaces[1].vary_c = true;
    l.surfaces[5].vary_t = true;
    let (b, _) = optimise(&l, &Opts::default(), &mut |_| {}).unwrap();
    for i in 0..6 {
        let same = |a: f64, b: f64| (a / b - 1.0).abs() < 1e-3;
        assert!(i == 1 || same(l.surfaces[i].c, b.surfaces[i].c), "curve {i}");
        assert!(i == 5 || same(l.surfaces[i].t, b.surfaces[i].t), "gap {i}");
        assert_eq!(l.surfaces[i].glass, b.surfaces[i].glass);
    }
}

#[test]
fn magnification_can_be_set() {
    let (b, r) = optimise(&file("relay"), &Opts { target: Some(-1.0), glasses: false, ..Default::default() }, &mut |_| {}).unwrap();
    assert!((Model::new(&b).unwrap().first.mag + 1.0).abs() < 1e-3);
    assert!(r.after < 0.02, "{}", r.after);
}

#[test]
fn the_inventor_finds_the_cooke_triplet() {
    let s = Spec { fno: 5.0, starts: 600, ..Default::default() };
    let v = invent(&s, &mut |_| {}).unwrap();
    assert_eq!(v[0].kin, "Cooke triplet");
    let book = overall(&Model::new(&file("cooke")).unwrap()).unwrap();
    assert!(v[0].rms < 0.7 * book, "{} against the textbook {book}", v[0].rms);
    for f in &v {
        let m = Model::new(&f.lens).unwrap();
        assert!((m.first.efl - 50.0).abs() < 1e-6 && m.faults().is_empty());
        // The text it prints is the lens it measured.
        let again = Model::new(&Lens::parse(&f.lens.write()).unwrap()).unwrap();
        assert!((overall(&again).unwrap() / f.rms - 1.0).abs() < 1e-3);
    }
    let w = invent(&s, &mut |_| {}).unwrap();
    assert!(v.iter().zip(&w).all(|(a, b)| a.lens == b.lens), "same seed, same answer");
}

#[test]
fn the_inventor_respects_limits() {
    let s = Spec { elements: 2, fno: 8.0, field: 10.0, back: Some(35.0), length: Some(52.0), starts: 300, ..Default::default() };
    for f in invent(&s, &mut |_| {}).unwrap() {
        let m = Model::new(&f.lens).unwrap();
        assert!(m.sys.s.last().unwrap().t > 34.9 && m.sys.track() < 52.1, "{} {}", m.sys.s.last().unwrap().t, m.sys.track());
    }
    assert!(invent(&Spec { fno: 0.5, ..s.clone() }, &mut |_| {}).is_err());
    assert!(invent(&Spec { elements: 1, fno: 1.0, field: 40.0, starts: 50, ..s }, &mut |_| {}).is_err());
}

#[test]
fn files_survive_a_round_trip() {
    let mut g = Rng::new(7);
    for n in 0..500 {
        let mut s = format!("name lens {n}\naperture {}\nfield 0 {}\nwaves 500:0.5 {}* 640\nlimits air=0.2 back=3\n",
            if n % 2 == 0 { format!("f/{}", g.range(1.0, 20.0)) } else { g.range(1.0, 20.0).to_string() }, g.range(0.0, 40.0), g.range(501.0, 600.0));
        let k = 1 + g.below(5);
        let stop = g.below(2 * k);
        for i in 0..2 * k {
            let v = |g: &mut Rng| if g.next() < 0.5 { "~" } else { "" };
            let r = if g.next() < 0.1 { "inf".to_string() } else { (g.normal() * 10f64.powf(g.range(-2.0, 4.0))).to_string() };
            let t = if i == 2 * k - 1 && g.next() < 0.5 { "focus".into() } else { g.range(0.001, 90.0).to_string() };
            s += &format!("{} {r}{} {t}{} {}", if i == stop { "stop" } else { "s" }, v(&mut g), v(&mut g), if i % 2 == 0 { "N-SK16" } else { "air" });
            if g.next() < 0.3 { s += &format!(" k={}{} a4={:e} a10={:e}~ semi=5.5", g.normal(), v(&mut g), g.normal() * 1e-5, g.normal() * 1e-12) }
            s += "\n";
        }
        let a = Lens::parse(&s).unwrap_or_else(|e| panic!("{e}\n{s}"));
        let w = a.write();
        let b = Lens::parse(&w).unwrap_or_else(|e| panic!("{e}\n{w}"));
        assert_eq!(b.write(), w);
        for (p, q) in a.surfaces.iter().zip(&b.surfaces) {
            assert!((p.c - q.c).abs() <= 1e-7 * p.c.abs() && (p.t - q.t).abs() <= 1e-7 * p.t && (p.a[3] - q.a[3]).abs() <= 1e-7 * p.a[3].abs());
            assert_eq!((&p.glass, p.vary_c, p.vary_t, p.vary_k, p.semi), (&q.glass, q.vary_c, q.vary_t, q.vary_k, q.semi));
        }
    }
}

#[test]
fn mistakes_are_explained() {
    for (text, want) in [
        ("", "no surfaces"), ("aperture 5\ns 10 3 N-BK7\ns -10 5", "no stop"), ("stop 10 3 N-BK7\ns -10 5", "no aperture"),
        ("aperture 5\nstop 10 3 N-BK7", "open into air"), ("aperture 5\nstop 10 3 BK7\ns 1 1", "line 2: unknown glass \"BK7\"; did you mean N-BK7"),
        ("aperture 5\nstop 0 3", "radius cannot be 0"), ("aperture 5\nstop 10 abc", "should be a number"), ("aperture 5\nstop 10 -3 N-BK7\ns 9 5", "must be positive"),
        ("aperture 5\nstop 10 3 N-BK7\nstop 9 5", "already a stop"), ("aperture 5\nstop 10 focus N-BK7\ns 9 5", "last thickness"),
        ("aperture 5\nwaves 0.55", "nanometres"), ("aperture 5\nwaves 300\nstop 10 3 PMMA\ns 9 5", "no data at 300"), ("aperture f/0.2", "faster"),
        ("aperture 5\nfield 85\nstop 10 3 N-BK7\ns 9 5", "below 80"), ("hello", "unknown word"), ("aperture 5\nstop 10 3 N-BK7 q=4", "unknown option"), ("aperture nan", "not a number"),
    ] {
        let e = Lens::parse(text).unwrap_err();
        assert!(e.contains(want), "{text:?} gave {e:?}, wanted {want:?}");
    }
}

#[test]
fn the_reader_never_panics() {
    let mut g = Rng::new(3);
    let bits = ["s", "stop", "10", "-5", "inf", "~", "N-BK7", "focus", "aperture", "f/4", "\n", "\n", " ", " ", " ", "k=", "1e999", "waves", "550*", ":", "field", "=", "object", "a4=1", "é", "#", "0", "1.5/60", "limits", "back=3", "name"];
    for _ in 0..20000 {
        let s: String = (0..g.below(40)).map(|_| bits[g.below(bits.len())]).collect();
        if let Ok(l) = Lens::parse(&s) { if let Ok(m) = Model::new(&l) { let _ = (m.faults(), overall(&m), meniscus::draw::layout(&m, 500.0)); } }
    }
}
