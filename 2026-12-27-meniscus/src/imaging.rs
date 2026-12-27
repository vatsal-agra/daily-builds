//! What a picture looks like through the lens: every pixel is spread along traced rays of three
//! colours. Shows blur, colour fringes, distortion and darkening. Diffraction is left out.
use crate::lens::Lens;
use crate::trace::{Model, Aim};
use std::f64::consts::PI;

/// Red, green and blue light, micrometres.
pub const RGB: [f64; 3] = [0.62, 0.54, 0.46];
const RAYS: usize = 40;
const SETS: usize = 4;

#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub w: usize,
    pub h: usize,
    /// Size of a pixel on the image plane, mm. None: the picture's corners reach the edge of the field.
    pub pitch: Option<f64>,
    /// Centre of the picture as a fraction of the image circle.
    pub at: [f64; 2],
}

struct Fan { ideal: f64, y: f64, light: f64, /* [colour][ray] radial, sideways, weight */ rays: [Vec<[f64; 3]>; 3] }

pub struct Scene { table: Vec<Fan>, top: f64 }

impl Scene {
    pub fn new(l: &Lens) -> Result<Scene, String> {
        let mut l = l.clone();
        for s in &l.surfaces {
            let (lo, hi) = s.glass.range();
            if RGB.iter().any(|w| *w < lo || *w > hi) { return Err(format!("{} has no data for visible light", s.glass.name())); }
        }
        // Keep the sharpest focus of the design's own colour: only the light changes, not the lens.
        let fixed = crate::trace::Sys::new(&l).s.last().unwrap().t;
        l.focus = false;
        l.surfaces.last_mut().unwrap().t = fixed;
        l.waves = RGB.iter().map(|w| (*w, 1.0)).collect();
        l.primary = 1;
        let m = Model::new(&l)?;
        let max = l.max_field().abs();
        if max == 0.0 { return Err("a picture needs a field: this lens is specified on its axis only".into()); }
        const N: usize = 32;
        let mut table: Vec<Fan> = vec![];
        for i in 0..=N {
            // A little beyond the edge, so that light can also come in from outside.
            let f = max * 1.04 * (i as f64 / N as f64).max(1e-4);
            let Ok(c) = m.aim(f, 1, 0.0, 0.0, None) else { break };
            let Ok(cr) = m.shoot(f, 1, c.xy) else { break };
            let id = m.ideal(f);
            let sign = id.signum();
            let mut rays: [Vec<[f64; 3]>; 3] = Default::default();
            let mut light = 0.0;
            for (w, out) in rays.iter_mut().enumerate() {
                let near: Aim = m.aim(f, w, 0.0, 0.0, Some((&c, [0.0, 0.0]))).unwrap_or(c);
                for k in 0..RAYS * SETS {
                    // Sunflower pattern: even over the disc for each set and for all together.
                    let (set, j) = (k % SETS, k / SETS);
                    let r = ((j as f64 + (set as f64 + 0.5) / SETS as f64) / RAYS as f64).sqrt();
                    let a = k as f64 * PI * (3.0 - 5f64.sqrt());
                    let hit = m.aim(f, w, r * a.cos(), r * a.sin(), Some((&near, [0.0, 0.0]))).and_then(|q| Ok((q, m.path(f, w, q.xy)?)));
                    let mut e = [0.0; 3];
                    if let Ok((q, (p, h))) = hit {
                        if m.clear(&h) {
                            let area = (q.inv[0][0] * q.inv[1][1] - q.inv[0][1] * q.inv[1][0]).abs();
                            e = [(p.p[1] - id) * sign, p.p[0], area];
                            if w == 1 { light += area / (RAYS * SETS) as f64 }
                        }
                    }
                    out.push(e);
                }
            }
            // Light from a patch of the object: beam area and slant.
            let cos = match l.object { None => f.to_radians().cos(), Some(d) => { let d = d + m.first.ep; (d / d.hypot(f)).powi(4) } };
            table.push(Fan { ideal: id.abs(), y: cr.p[1] * sign, light: light * cos, rays });
        }
        if table.len() < 3 { return Err("rays from the field do not reach the image".into()); }
        // Spread that light over the area it lands on.
        let obj = |i: usize| { let f = max * 1.04 * (i as f64 / N as f64).max(1e-4); if l.object.is_some() { f * f / 2.0 } else { 1.0 - f.to_radians().cos() } };
        let e: Vec<f64> = (0..table.len()).map(|i| {
            let (a, b) = (i.saturating_sub(1), (i + 1).min(table.len() - 1));
            table[i].light * (obj(b) - obj(a)) / ((table[b].y.powi(2) - table[a].y.powi(2)) / 2.0).abs()
        }).collect();
        for (t, v) in table.iter_mut().zip(&e) { t.light = v / e[0] }
        let top = m.ideal(max).abs();
        Ok(Scene { table, top })
    }

    /// Position in the table for an ideal image height: index and share of the next entry.
    fn find(&self, r: f64) -> (usize, f64) {
        let n = self.table.len();
        let mut i = ((r / self.table[n - 1].ideal * (n - 1) as f64) as usize).min(n - 2);
        while i > 0 && self.table[i].ideal > r { i -= 1 }
        while i + 2 < n && self.table[i + 1].ideal < r { i += 1 }
        let (a, b) = (self.table[i].ideal, self.table[i + 1].ideal);
        (i, ((r - a) / (b - a)).clamp(0.0, 1.0))
    }

    /// Relative brightness at an image height.
    pub fn light(&self, r: f64) -> f64 { let (i, t) = self.find(r); self.table[i].light * (1.0 - t) + self.table[i + 1].light * t }

    /// RGB in, RGB out, 8 bits each.
    pub fn render(&self, src: &[u8], fr: &Frame) -> Result<Vec<u8>, String> {
        let (w, h) = (fr.w, fr.h);
        if w < 2 || h < 2 || w * h > 4_000_000 { return Err("the picture must have between 2x2 and 4 million pixels".into()); }
        if src.len() != w * h * 3 { return Err("picture data has the wrong length".into()); }
        let whole = 2.0 * self.top / ((w * w + h * h) as f64).sqrt();
        let pitch = fr.pitch.unwrap_or(whole);
        if !(pitch > 0.0 && pitch.is_finite()) { return Err("the pixel size must be positive".into()); }
        let mid = [fr.at[0] * self.top, fr.at[1] * self.top];
        let corner = (mid[0].abs() + pitch * w as f64 / 2.0).hypot(mid[1].abs() + pitch * h as f64 / 2.0);
        if corner > self.top * 1.001 { return Err(format!("that part of the picture reaches {:.2} mm from the axis but the image circle ends at {:.2} mm", corner, self.top)); }
        // Follow the middle of a close-up if distortion moves it.
        let r0 = mid[0].hypot(mid[1]);
        let drift = if fr.pitch.is_some() && r0 > 0.0 {
            let (i, t) = self.find(r0);
            let s = self.table[i].y * (1.0 - t) + self.table[i + 1].y * t - r0;
            [mid[0] / r0 * s, mid[1] / r0 * s]
        } else { [0.0, 0.0] };
        let lin: Vec<f32> = (0..256).map(|v| { let x = v as f32 / 255.0; if x <= 0.04045 { x / 12.92 } else { ((x + 0.055) / 1.055).powf(2.4) } }).collect();
        let pos = |x: i64, y: i64| [mid[0] + (x as f64 + 0.5 - w as f64 / 2.0) * pitch, mid[1] - (y as f64 + 0.5 - h as f64 / 2.0) * pitch];
        // How far light can travel into the frame from outside it.
        let reach = {
            let (i, _) = self.find(corner);
            let far = self.table[..=(i + 1)].iter().flat_map(|t| t.rays.iter().flatten().filter(|e| e[2] > 0.0).map(|e| e[0].abs().max(e[1].abs()))).fold(0.0, f64::max);
            ((far / pitch).ceil() as i64 + 1).min(w.max(h) as i64 / 2)
        };
        let mut sum = vec![0f32; w * h * 3];
        let mut tot = vec![0f32; w * h * 3];
        for y in -reach..h as i64 + reach {
            for x in -reach..w as i64 + reach {
                let p = pos(x, y);
                let r = p[0].hypot(p[1]);
                let (i, t) = self.find(r);
                let (cx, cy) = if r > 1e-12 { (p[0] / r, p[1] / r) } else { (0.0, 1.0) };
                let set = ((x & 1) + 2 * (y & 1)) as usize;
                let q = ((y.clamp(0, h as i64 - 1) as usize) * w + x.clamp(0, w as i64 - 1) as usize) * 3;
                let (a, b) = (&self.table[i], &self.table[i + 1]);
                for c in 0..3 {
                    let v = lin[src[q + c] as usize];
                    let (ra, rb) = (&a.rays[c], &b.rays[c]);
                    let mut k = set;
                    while k < RAYS * SETS {
                        let (e, g) = (&ra[k], &rb[k]);
                        k += SETS;
                        let wt = e[2] * (1.0 - t) + g[2] * t;
                        if wt <= 0.0 { continue; }
                        // Where only one neighbour lets this ray through, follow that one.
                        let t = if e[2] == 0.0 { 1.0 } else if g[2] == 0.0 { 0.0 } else { t };
                        let (dr, ds) = (e[0] + (g[0] - e[0]) * t, e[1] + (g[1] - e[1]) * t);
                        let fx = x as f64 + (cx * dr + cy * ds - drift[0]) / pitch;
                        let fy = y as f64 - (cy * dr - cx * ds - drift[1]) / pitch;
                        let (ix, iy) = (fx.floor(), fy.floor());
                        let (ux, uy) = ((fx - ix) as f32, (fy - iy) as f32);
                        let (ix, iy) = (ix as i64, iy as i64);
                        if ix < -1 || iy < -1 || ix >= w as i64 || iy >= h as i64 { continue; }
                        for (jx, jy, s) in [(0, 0, (1.0 - ux) * (1.0 - uy)), (1, 0, ux * (1.0 - uy)), (0, 1, (1.0 - ux) * uy), (1, 1, ux * uy)] {
                            let (px, py) = (ix + jx, iy + jy);
                            if px < 0 || py < 0 || px >= w as i64 || py >= h as i64 { continue; }
                            let o = (py as usize * w + px as usize) * 3 + c;
                            let s = s * wt as f32;
                            sum[o] += s * v;
                            tot[o] += s;
                        }
                    }
                }
            }
        }
        let mut out = vec![0u8; w * h * 3];
        for y in 0..h {
            for x in 0..w {
                let p = pos(x as i64, y as i64);
                let e = self.light(p[0].hypot(p[1])) as f32;
                for c in 0..3 {
                    let o = (y * w + x) * 3 + c;
                    let v = if tot[o] > 0.0 { (sum[o] / tot[o] * e).clamp(0.0, 1.0) } else { 0.0 };
                    let s = if v <= 0.0031308 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
                    out[o] = (s * 255.0 + 0.5) as u8;
                }
            }
        }
        Ok(out)
    }
}

/// A test card: grid, spokes, line groups and colour patches.
pub fn card(w: usize, h: usize) -> Vec<u8> {
    let mut o = Vec::with_capacity(w * h * 3);
    let u = h as f64 / 12.0;
    for y in 0..h {
        for x in 0..w {
            let (px, py) = ((x as f64 + 0.5 - w as f64 / 2.0) / u, (y as f64 + 0.5 - h as f64 / 2.0) / u);
            let (fx, fy) = (px.rem_euclid(1.0), py.rem_euclid(1.0));
            let line = 0.5 / u;
            let mut c = [246u8, 244, 238];
            let inside = px.abs() < w as f64 / u / 2.0 - 0.3 && py.abs() < 5.7;
            if inside && (fx < 2.0 * line || fy < 2.0 * line) { c = [150, 160, 170] }
            let star = |cx: f64, cy: f64, r: f64| { let (a, b) = (px - cx, py - cy); let d = a.hypot(b); (d < r).then(|| ((b.atan2(a) * 18.0 / PI).rem_euclid(2.0) < 1.0) as usize) };
            let wide = w as f64 / u / 2.0;
            for (cx, cy, r) in [(0.0, 0.0, 2.6), (-wide + 2.0, -4.0, 1.6), (wide - 2.0, -4.0, 1.6), (-wide + 2.0, 4.0, 1.6), (wide - 2.0, 4.0, 1.6)] {
                if let Some(k) = star(cx, cy, r) { c = if k == 1 { [18, 22, 28] } else { [250, 250, 250] } }
            }
            for (i, col) in [[200u8, 45, 40], [40, 140, 70], [40, 80, 190], [235, 180, 30]].iter().enumerate() {
                let cx = -4.5 + 3.0 * i as f64;
                if (px - cx).abs() < 1.0 && (py - 4.6).abs() < 0.6 { c = *col }
                let n = [2.0, 3.0, 5.0, 8.0][i];
                if (px - cx).abs() < 1.0 && (py + 4.6).abs() < 0.6 { c = if ((px - cx) * n).rem_euclid(1.0) < 0.5 { [18, 22, 28] } else { [250, 250, 250] } }
            }
            o.extend(c);
        }
    }
    o
}

/// Read a binary PPM (P6).
pub fn read_ppm(b: &[u8]) -> Result<(usize, usize, Vec<u8>), String> {
    let mut i = 0;
    let mut tok = || -> Option<String> {
        loop {
            while i < b.len() && b[i].is_ascii_whitespace() { i += 1 }
            if i < b.len() && b[i] == b'#' { while i < b.len() && b[i] != b'\n' { i += 1 } } else { break }
        }
        let s = i;
        while i < b.len() && !b[i].is_ascii_whitespace() && i - s < 12 { i += 1 }
        (i > s).then(|| String::from_utf8_lossy(&b[s..i]).into())
    };
    if tok().as_deref() != Some("P6") { return Err("not a binary PPM picture (P6)".into()); }
    let mut n = || tok().and_then(|t| t.parse::<usize>().ok()).ok_or("the PPM header is damaged");
    let (w, h, max) = (n()?, n()?, n()?);
    if max != 255 { return Err("only 8-bit PPM pictures are read".into()); }
    let need = w.checked_mul(h).and_then(|a| a.checked_mul(3)).ok_or("the picture is too large")?;
    let d = b.get(i + 1..).filter(|d| d.len() >= need).ok_or("the PPM file is cut short")?;
    Ok((w, h, d[..need].to_vec()))
}

/// Write a PNG without compression.
pub fn png(w: usize, h: usize, rgb: &[u8]) -> Vec<u8> {
    let mut table = [0u32; 256];
    for (n, t) in table.iter_mut().enumerate() {
        let mut c = n as u32;
        for _ in 0..8 { c = if c & 1 == 1 { 0xedb88320 ^ (c >> 1) } else { c >> 1 } }
        *t = c;
    }
    let mut raw = Vec::with_capacity((w * 3 + 1) * h);
    for y in 0..h { raw.push(0); raw.extend(&rgb[y * w * 3..(y + 1) * w * 3]); }
    let mut z = vec![0x78, 0x01];
    let n = raw.chunks(65535).count();
    for (i, c) in raw.chunks(65535).enumerate() {
        z.push((i + 1 == n) as u8);
        z.extend((c.len() as u16).to_le_bytes());
        z.extend((!(c.len() as u16)).to_le_bytes());
        z.extend(c);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for v in &raw { a = (a + *v as u32) % 65521; b = (b + a) % 65521; }
    z.extend(((b << 16) | a).to_be_bytes());
    let mut o = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut chunk = |k: &[u8], d: &[u8]| {
        o.extend((d.len() as u32).to_be_bytes());
        let c = k.iter().chain(d).fold(!0u32, |c, v| table[((c ^ *v as u32) & 255) as usize] ^ (c >> 8));
        o.extend(k); o.extend(d); o.extend((!c).to_be_bytes());
    };
    let mut head = vec![];
    head.extend((w as u32).to_be_bytes()); head.extend((h as u32).to_be_bytes()); head.extend([8, 2, 0, 0, 0]);
    chunk(b"IHDR", &head);
    chunk(b"IDAT", &z);
    chunk(b"IEND", &[]);
    o
}
