//! Tolerances, pictures, the page's interface and the command line.
use meniscus::imaging::*;
use meniscus::invent::{invent, Search, Spec};
use meniscus::lens::Lens;
use meniscus::tolerance::*;
use meniscus::trace::{unrotate, Model, Pert, Sys};
use std::process::Command;

fn file(n: &str) -> Lens { Lens::parse(&std::fs::read_to_string(format!("designs/{n}.lens")).unwrap()).unwrap() }
fn shoot(m: &Model, s: &Sys<f64>, f: f64, x: f64, y: f64) -> [f64; 3] { s.trace(0, s.launch(m.first.ep, f, x, y), s.s.len(), |_, _| {}).unwrap().p }

#[test]
fn moving_everything_sideways_moves_the_image() {
    let m = Model::new(&file("cooke")).unwrap();
    let mut s = m.sys.clone();
    for q in &mut s.s { q.pert = Some(Pert { shift: [0.3, -0.2, 0.0], tilt: [0.0; 2] }) }
    let (a, b) = (shoot(&m, &m.sys, 14.0, 1.0, 2.0), shoot(&m, &s, 14.0, 1.3, 1.8));
    assert!((b[0] - a[0] - 0.3).abs() < 1e-12 && (b[1] - a[1] + 0.2).abs() < 1e-12);
}

#[test]
fn turning_a_sphere_about_its_centre_changes_nothing() {
    let m = Model::new(&file("cooke")).unwrap();
    for i in 0..6 {
        let r = 1.0 / m.sys.s[i].c;
        let tilt = [0.02, -0.013];
        let v = unrotate([0.0, 0.0, r], tilt);
        let mut s = m.sys.clone();
        s.s[i].pert = Some(Pert { shift: [-v[0], -v[1], r - v[2]], tilt });
        let (a, b) = (shoot(&m, &m.sys, 14.0, 1.0, 2.0), shoot(&m, &s, 14.0, 1.0, 2.0));
        assert!((a[0] - b[0]).hypot(a[1] - b[1]) < 1e-10, "surface {}", i + 1);
    }
}

#[test]
fn a_tilted_plate_shifts_a_beam_by_the_textbook_amount() {
    // A plate behind a weak lens, turned as one element.
    let m = Model::new(&Lens::parse("aperture 5\nwaves 587.5618\nstop 1000 2 1.5/60\ns inf 10\ns inf 8 1.5/60\ns inf 50").unwrap()).unwrap();
    let g = Grade { radius: 0.0, thick: 0.0, index: 0.0, decentre: 0.0, tilt: 600.0 };
    let a = 10f64.to_radians();
    let s = disturbed(&m, &g, &[(Part::TiltX(1), 1.0)]);
    let (p, q) = (shoot(&m, &m.sys, 0.0, 0.0, 0.0), shoot(&m, &s, 0.0, 0.0, 0.0));
    let want = 8.0 * a.sin() * (1.0 - a.cos() / (2.25 - a.sin().powi(2)).sqrt());
    assert!(((q[0] - p[0]).hypot(q[1] - p[1]) - want).abs() < 1e-9 && (q[1] - p[1]).abs() > 0.999 * want, "{q:?} {want}");
}

#[test]
fn tolerances_behave() {
    let m = Model::new(&file("cooke")).unwrap();
    let run = |g: usize| batch(&m, &GRADES[g].1, 300, 1).unwrap();
    let (c, p, h) = (run(0), run(1), run(2));
    assert!(c.quantile(0.9) > p.quantile(0.9) && p.quantile(0.9) > h.quantile(0.9));
    // Without errors it is the designed lens, refocused.
    let none = batch(&m, &Grade { radius: 0.0, thick: 0.0, index: 0.0, decentre: 0.0, tilt: 0.0 }, 5, 1).unwrap();
    assert!(none.made.iter().all(|x| (x - none.nominal).abs() < 1e-12));
    let mut l = m.lens.clone();
    l.surfaces[5].t += meniscus::analyse::best_focus(&m);
    let best = meniscus::analyse::overall(&Model::new(&l).unwrap()).unwrap();
    assert!((none.nominal / best - 1.0).abs() < 0.01, "{} {best}", none.nominal);
    assert_eq!(run(1).made, p.made);
    assert!(batch(&m, &GRADES[0].1, 0, 1).is_err());
}

#[test]
fn pictures_keep_what_they_should() {
    let s = Scene::new(&file("cooke")).unwrap();
    let (w, h) = (90, 60);
    // An even grey stays even at the centre and darkens outwards as the brightness curve says.
    let out = s.render(&vec![200; w * h * 3], &Frame { w, h, pitch: None, at: [0.0; 2] }).unwrap();
    let px = |x: usize, y: usize| out[(y * w + x) * 3 + 1];
    assert!(px(45, 30).abs_diff(200) <= 1);
    let lin = |v: u8| ((v as f64 / 255.0 + 0.055) / 1.055).powf(2.4);
    assert!((lin(px(0, 0)) / lin(px(45, 30)) - s.light(18.0)).abs() < 0.02);
    let m = Model::new(&file("cooke")).unwrap();
    let q = |f| meniscus::analyse::mtf(&m, f, 64).unwrap().area;
    assert!((s.light(m.ideal(14.0)) - q(14.0) / q(0.0)).abs() < 0.01, "two ways to the same brightness");
    // One bright dot spreads as far as the spot diagram says.
    let mut dot = vec![0u8; w * h * 3];
    for c in 0..3 { dot[(30 * w + 45) * 3 + c] = 255 }
    let pitch = 0.004;
    let at = 0.5;
    let out = s.render(&dot, &Frame { w, h, pitch: Some(pitch), at: [0.0, at] }).unwrap();
    let (mut t, mut sx, mut sy, mut ss) = (0.0, 0.0, 0.0, 0.0);
    for y in 0..h { for x in 0..w {
        let v = out[(y * w + x) * 3 + 1] as f64 / 255.0;
        let v = if v < 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
        t += v; sx += v * x as f64; sy += v * y as f64; ss += v * (x * x + y * y) as f64;
    } }
    let rms = (ss / t - (sx / t).powi(2) - (sy / t).powi(2)).sqrt() * pitch;
    let mut g = file("cooke");
    g.waves = vec![(RGB[1], 1.0)];
    g.primary = 0;
    let want = meniscus::analyse::spot_rms(&Model::new(&g).unwrap(), (at * m.ideal(20.0) / 50.0f64).atan().to_degrees()).unwrap();
    // Splitting light between neighbouring pixels adds a little.
    assert!(rms > 0.9 * want && rms < 1.2 * want + pitch / 2.0, "{rms} {want}");
    assert!(s.render(&dot, &Frame { w, h, pitch: Some(1.0), at: [0.0; 2] }).unwrap_err().contains("image circle"));
    assert!(s.render(&dot[1..], &Frame { w, h, pitch: None, at: [0.0; 2] }).is_err());
    assert!(Scene::new(&file("perfect")).is_err());
}

#[test]
fn ppm_reader_is_careful() {
    assert_eq!(read_ppm(b"P6\n# note\n2 1\n255\nabcdef").unwrap(), (2, 1, b"abcdef".to_vec()));
    for bad in [&b""[..], b"P5 1 1 255 a", b"P6 2 2 255\nabc", b"P6 99999999999 99999999999 255\n", b"P6 1 1 65535\nabcdef", b"P6 x"] { assert!(read_ppm(bad).is_err()); }
}

#[test]
fn stepping_gives_the_same_designs_as_running() {
    let s = Spec { fno: 8.0, elements: 2, field: 8.0, starts: 120, keep: 3, ..Default::default() };
    let a = invent(&s, &mut |_| {}).unwrap();
    let mut q = Search::new(s).unwrap();
    while q.step(7).0 < 4 {}
    let b = q.found().unwrap();
    assert!(a.len() == b.len() && a.iter().zip(&b).all(|(x, y)| x.lens == y.lens));
}

#[test]
fn command_line() {
    let run = |a: &[&str]| { let o = Command::new(env!("CARGO_BIN_EXE_meniscus")).args(a).output().unwrap(); (o.status.success(), String::from_utf8_lossy(&o.stdout).to_string(), String::from_utf8_lossy(&o.stderr).to_string()) };
    let dir = std::env::temp_dir().join(format!("meniscus-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let at = |n: &str| dir.join(n).to_str().unwrap().to_string();
    let c = "designs/cooke.lens";
    let good: Vec<(Vec<String>, &str)> = [
        ("help", "invent"), ("info designs/cooke.lens", "focal length     50.0000"), ("analyse designs/cooke.lens --freq 20,40", "40 c/mm"), ("draw designs/cooke.lens", "<svg"),
        ("tolerance designs/cooke.lens --count 50 --grade high --limit 20", "100% stay below 20.00"), ("glass F2", "36.4"), ("glass", "N-BK7"), ("rays designs/cooke.lens", "\"opl\""),
        ("invent --elements 1 --f 11 --field 20 --starts 40", "landscape lens"),
    ].iter().map(|(a, b)| (a.split(' ').map(String::from).collect(), *b)).collect();
    for (a, want) in good {
        let r = run(&a.iter().map(|s| s.as_str()).collect::<Vec<_>>());
        assert!(r.0 && r.1.contains(want), "{a:?} gave {r:?}");
    }
    let (o, p) = (at("o.lens"), at("p.png"));
    assert!(run(&["optimise", c, "--all", "--keep-glass", "-o", &o]).0 && run(&["info", &o]).1.contains("can be built: yes"));
    assert!(run(&["picture", c, "-o", &p, "--pixel", "5", "--at", "0.5,0.2"]).0);
    let png = std::fs::read(&p).unwrap();
    assert!(png.starts_with(b"\x89PNG") && png.len() > 720 * 480 * 3);
    for (a, want) in [
        (vec!["bogus"], "unknown command"), (vec!["info"], "which lens"), (vec!["info", "none.lens"], "none.lens"), (vec!["info", c, "--efl", "3"], "unknown option"),
        (vec!["optimise", c], "nothing to change"), (vec!["optimise", c, "--mag", "2"], "--mag is for near"), (vec!["optimise", c, "--all", "--efl", "x"], "needs a number"),
        (vec!["invent", "--f", "0.2"], "between 1 and 64"), (vec!["picture", c], "add -o"), (vec!["picture", c, "-o", &p, "--at", "1,1"], "--pixel"), (vec!["tolerance", c, "--grade", "poor"], "commercial"), (vec!["draw", c, "-o"], "needs a value"),
    ] {
        let r = run(&a);
        assert!(!r.0 && r.2.contains(want) && !r.2.contains("panicked"), "{a:?} gave {r:?}");
    }
    std::fs::remove_dir_all(&dir).unwrap();
}
