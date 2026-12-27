//! The ray engine and the aberration numbers, checked against closed forms and each other.
use meniscus::analyse::*;
use meniscus::lens::{Aperture, Lens};
use meniscus::trace::{Fail, Model};

fn file(n: &str) -> Lens { Lens::parse(&std::fs::read_to_string(format!("designs/{n}.lens")).unwrap()).unwrap() }
fn model(s: &str) -> Model { Model::new(&Lens::parse(s).unwrap()).unwrap() }
fn near(a: f64, b: f64, tol: f64, what: &str) { assert!((a - b).abs() <= tol, "{what}: {a} against {b}"); }

#[test]
fn lensmaker_formula() {
    let m = model("aperture 5\nwaves 587.5618\nstop 60 4 1.6/60\ns -90 focus");
    let (n, r1, r2, d) = (1.6f64, 60.0, -90.0, 4.0);
    let p = (n - 1.0) * (1.0 / r1 - 1.0 / r2 + (n - 1.0) * d / (n * r1 * r2));
    near(m.first.efl, 1.0 / p, 1e-10, "focal length");
    near(m.first.bfl, (1.0 - (n - 1.0) * d / (n * r1)) / p, 1e-10, "back focus");
}

#[test]
fn catalogue_values() {
    // Published nd and Vd.
    for (g, nd, vd) in [("N-BK7", 1.5168, 64.17), ("F2", 1.62004, 36.37), ("N-SF6", 1.80518, 25.36), ("N-SK16", 1.62041, 60.32), ("SILICA", 1.45846, 67.82), ("CAF2", 1.43385, 94.99)] {
        let (n, v) = meniscus::glass::Glass::parse(g).unwrap().nd_vd();
        near(n, nd, 2e-5, g);
        near(v, vd, 0.1, g);
    }
}

#[test]
fn perfect_surfaces_focus_to_a_point() {
    // Hyperbolic back face; and an ellipsoid (k = -1/n²) with a face centred on its focus.
    let m = Model::new(&file("perfect")).unwrap();
    assert!(spot_rms(&m, 0.0).unwrap() < 1e-9);
    assert!(Wave::new(&m, 0.0, 0).unwrap().rms(&m) < 1e-5);
    let f = 20.0 * 1.5 / 0.5;
    let m = model(&format!("aperture 20\nwaves 587.5618\nstop 20 10 1.5/60 k={}\ns {} focus", -1.0 / 2.25, f - 10.0));
    assert!(spot_rms(&m, 0.0).unwrap() < 1e-9);
}

#[test]
fn mtf_of_a_perfect_lens_is_the_closed_form() {
    let mut l = file("perfect");
    l.aperture = Aperture::FNumber(16.0);
    let m = Model::new(&l).unwrap();
    let q = mtf(&m, 0.0, 64).unwrap();
    for v in [3.0, 10.0, 25.0, 50.0, 80.0, 100.0, 120.0] {
        let p = perfect_mtf(v, 1.0 / 32.0, 0.58756);
        near(sample(&q.tan, q.step, v), p, 0.003, "tangential");
        near(sample(&q.sag, q.step, v), p, 0.003, "sagittal");
    }
}

#[test]
fn seidel_sums_predict_real_rays_at_small_aperture_and_field() {
    for (name, tiny) in [("cooke", 0.08), ("double-gauss", 0.08), ("relay", 0.05), ("asphere", 0.05)] {
        let mut l = file(name);
        l.focus = true;
        for s in &mut l.surfaces { s.vary_t = false; }
        if name == "asphere" { l.surfaces[0].a[0] = 3e-4; l.surfaces[1].k = -2.0; }
        let d = Model::new(&l).unwrap().first.epd;
        l.aperture = Aperture::Epd(d * tiny);
        let top = l.max_field() * tiny;
        l.fields = vec![0.0, top];
        let m = Model::new(&l).unwrap();
        let s = seidel_of(&m).iter().fold([0.0; 7], |mut a, v| { for j in 0..7 { a[j] += v[j] } a });
        let u = *m.first.marginal.u.last().unwrap();
        let sign = m.first.marginal.h[l.stop].signum();
        let mut size = 0f64;
        let mut worst = 0f64;
        for (px, py) in [(0.0, 0.0), (0.0, 1.0), (0.0, -1.0), (1.0, 0.0), (0.5, 0.7), (0.7, -0.5)] {
            let a = m.aim(top, l.primary, px, py, None).unwrap();
            let r = m.shoot(top, l.primary, a.xy).unwrap();
            let (x, y) = (px * sign, py * sign);
            let rr = x * x + y * y;
            let wx = 0.5 * s[0] * rr * x + s[1] * x * y + 0.5 * (s[2] + s[3]) * x;
            let wy = 0.5 * s[0] * rr * y + 0.5 * s[1] * (x * x + 3.0 * y * y) + s[2] * y + 0.5 * (s[2] + s[3]) * y + 0.5 * s[4];
            let (ex, ey) = (r.p[0] - wx / u, r.p[1] - m.ideal(top) - wy / u);
            size = size.max(wx.hypot(wy) / u.abs());
            worst = worst.max(ex.hypot(ey));
        }
        assert!(worst < 0.03 * size, "{name}: third order misses real rays by {worst:e} of {size:e}");
    }
}

#[test]
fn colour_sums_match_paraxial_differences() {
    let mut l = file("cooke");
    l.waves = vec![(0.5865, 1.0), (0.5875, 1.0), (0.5885, 1.0)];
    l.focus = true;
    l.fields = vec![0.0, 20.0];
    let m = Model::new(&l).unwrap();
    let s = seidel_of(&m).iter().fold([0.0; 7], |mut a, v| { for j in 0..7 { a[j] += v[j] } a });
    let u = *m.first.marginal.u.last().unwrap();
    let land = |w: usize, h: f64, a: f64| { let p = m.sys.paraxial(w, h, a); p.h[5] + m.sys.s[5].t * p.u[6] };
    let axial = land(0, m.first.marginal.h[0], 0.0) - land(2, m.first.marginal.h[0], 0.0);
    let t = 20f64.to_radians().tan();
    let lateral = land(0, m.first.chief.h[0] * t, t) - land(2, m.first.chief.h[0] * t, t);
    near(axial, s[5] / u, 0.01 * axial.abs(), "axial colour");
    near(lateral, s[6] / u, 0.01 * lateral.abs() + 1e-8, "lateral colour");
}

#[test]
fn astigmatic_foci_follow_coddington() {
    let m = Model::new(&file("cooke")).unwrap();
    let w = m.lens.primary;
    let p = field_curve(&m, 4).pop().unwrap();
    // Coddington's equations along the real chief ray.
    let a = m.aim(p.f, w, 0.0, 0.0, None).unwrap();
    let (r, hits) = m.path(p.f, w, a.xy).unwrap();
    let n = m.count();
    let mut dir = m.sys.launch(m.first.ep, p.f, a.xy[0], a.xy[1]).d;
    let (mut vs, mut vt) = (0.0, 0.0); // vergences n/s, n/t arriving
    for i in 0..n {
        let s = &m.sys.s[i];
        let (n1, n2) = (m.sys.n[w][i], m.sys.n[w][i + 1]);
        let y = hits[i][1];
        let sin = y * s.c;
        let nn = [-sin, (1.0 - sin * sin).sqrt()];
        let ci = dir[1] * nn[0] + dir[2] * nn[1];
        let ct = (1.0 - (n1 / n2).powi(2) * (1.0 - ci * ci)).sqrt();
        let k = (n2 * ct - n1 * ci) * s.c;
        vs += k;
        vt = (vt * ci * ci + k) / (ct * ct);
        let g = ct - n1 / n2 * ci;
        dir = [0.0, n1 / n2 * dir[1] + g * nn[0], n1 / n2 * dir[2] + g * nn[1]];
        if i + 1 < n {
            let q = hits[i + 1];
            let len = (q[1] - y).hypot(q[2] + s.t - hits[i][2]);
            vs = 1.0 / (1.0 / vs - len / n2) * 1.0;
            vt = 1.0 / (1.0 / vt - len / n2) * 1.0;
        }
    }
    let to_image = (r.p[1] - hits[n - 1][1]).hypot(m.sys.s[n - 1].t - hits[n - 1][2]);
    near(p.sag, (1.0 / vs - to_image) * dir[2], 1e-7, "sagittal focus");
    near(p.tan, (1.0 / vt - to_image) * dir[2], 1e-7, "tangential focus");
}

#[test]
fn brightness_agrees_with_counting_light() {
    // Light in: beam area times solid angle. Light out: spread over a ring of the image.
    let mut l = file("cooke");
    l.waves = vec![(0.55, 1.0)];
    l.primary = 0;
    let m = Model::new(&l).unwrap();
    let area = |f: f64| {
        let c = m.aim(f, 0, 0.0, 0.0, None).unwrap();
        let mut a = 0.0;
        for (x, y, w) in half_pupil(6, 10) {
            let i = m.aim(f, 0, x, y, Some((&c, [0.0, 0.0]))).unwrap().inv;
            a += w * (i[0][0] * i[1][1] - i[0][1] * i[1][0]).abs();
        }
        a * f.to_radians().cos()
    };
    let e = |f: f64| {
        let h = 1e-3;
        let y = |f| chief_y(&m, f).unwrap();
        area(f) * f.to_radians().sin() * (2.0 * h as f64).to_radians() / (y(f) * (y(f + h) - y(f - h)))
    };
    let ours = mtf(&m, 20.0, 128).unwrap().area / mtf(&m, 0.0, 128).unwrap().area;
    near(ours, e(20.0) / e(0.05), 0.004, "relative brightness");
}

#[test]
fn aimed_rays_cross_the_stop_where_asked() {
    for n in ["cooke", "double-gauss", "relay", "asphere"] {
        let l = file(n);
        let m = Model::new(&l).unwrap();
        for &f in &l.fields { for (x, y) in [(0.0, 0.0), (0.3, -0.9), (0.0, 1.0), (-0.7, 0.7)] {
            let a = m.aim(f, 0, x, y, None).unwrap();
            let (_, h) = m.path(f, 0, a.xy).unwrap();
            near(h[l.stop][0], x * m.first.stop_semi, 1e-8, n);
            near(h[l.stop][1], y * m.first.stop_semi, 1e-8, n);
        } }
    }
}

#[test]
fn failures_are_named() {
    let m = model("aperture 5\nstop 10 3 N-BK7\ns -10 5");
    assert_eq!(m.shoot(0.0, 0, [0.0, 11.0]).unwrap_err(), Fail::Miss(0));
    let m = model("aperture 5\nstop inf 6 N-SF6\ns -7 5");
    assert_eq!(m.shoot(0.0, 0, [0.0, 5.0]).unwrap_err(), Fail::Tir(1));
}

#[test]
fn best_focus_is_a_minimum() {
    let m = Model::new(&file("double-gauss")).unwrap();
    let d = best_focus(&m);
    let at = |x: f64| { let mut l = m.lens.clone(); l.surfaces.last_mut().unwrap().t += x; overall(&Model::new(&l).unwrap()).unwrap() };
    assert!(d.abs() > 0.05 && at(d) < at(0.0) && at(d) < at(d + 0.01) && at(d) < at(d - 0.01));
}

#[test]
fn vignetting_only_removes_light() {
    let open = Model::new(&file("cooke")).unwrap();
    let mut l = file("cooke");
    l.surfaces[0].semi = Some(6.5);
    l.surfaces[5].semi = Some(5.5);
    let cut = Model::new(&l).unwrap();
    for f in [0.0, 14.0, 20.0] {
        let (a, b) = (spot(&open, f, false).unwrap(), spot(&cut, f, false).unwrap());
        assert!(a.open > 0.9999);
        let (p, q) = (mtf(&open, f, 64).unwrap().area, mtf(&cut, f, 64).unwrap().area);
        if f == 0.0 { near(b.open, 1.0, 1e-9, "axis"); near(p, q, 1e-9, "axis"); } else { assert!(b.open < 0.9 && q < 0.9 * p); near(b.open, q / p, 0.04, "two counts of the light lost"); }
    }
}
