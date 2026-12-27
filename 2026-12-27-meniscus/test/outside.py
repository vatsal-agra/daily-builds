"""Check Meniscus against two unrelated optics programs.

    pip install optiland rayoptics
    python3 test/outside.py [file.lens ...]

Every ray that `meniscus rays` prints is traced again by both, starting from the same point
and direction and using the same refractive indices. For one-colour lenses, spot sizes and MTF are
also worked out from Optiland's rays by a direct sum of wavelets.
"""
import json, os, re, subprocess, sys, warnings
import numpy as np
warnings.filterwarnings("ignore")
HERE = os.path.dirname(os.path.abspath(__file__))
EXE = os.path.join(HERE, "..", "target", "release", "meniscus")
from optiland.optic import Optic
from optiland.materials import IdealMaterial
from optiland.rays import RealRays
from rayoptics.raytr import raytrace

def optiland(d, w):
    """The lens for one wavelength, with our index."""
    o = Optic()
    o.surfaces.add(index=0, radius=np.inf, thickness=np.inf)
    for i, s in enumerate(d["surfaces"]):
        kw = {}
        if any(s["a"]):
            kw = dict(surface_type="even_asphere", coefficients=[0.0] + s["a"])
        o.surfaces.add(index=i + 1, radius=1 / s["c"] if s["c"] else np.inf, conic=s["k"], thickness=s["t"],
                       material=IdealMaterial(n=s["n"][w]), is_stop=i == d["stop"], **kw)
    o.surfaces.add(index=len(d["surfaces"]) + 1)
    o.set_aperture("EPD", d["epd"])
    o.fields.set_type("angle")
    for f in d["fields"]:
        o.fields.add(y=f)
    o.wavelengths.add(value=d["waves"][w], is_primary=True)
    return o

def rayoptics_path(d, w):
    """Surfaces in the form RayOptics' low-level tracer takes."""
    from rayoptics.elem.profiles import Conic, EvenPolynomial
    from rayoptics.elem.surface import Surface
    path, z = [], 0.0
    ident = np.eye(3)
    before = Surface()
    path.append([before, None, (ident, np.zeros(3)), 1.0, 1.0])
    for s in d["surfaces"]:
        p = EvenPolynomial(c=s["c"], cc=s["k"], coefs=[0.0] + s["a"]) if any(s["a"]) else Conic(c=s["c"], cc=s["k"])
        f = Surface(profile=p); f.interact_mode = "transmit"
        path.append([f, None, (ident, np.array([0, 0, s["t"]])), s["n"][w], 1.0])
    path.append([Surface(), None, None, 1.0, 1.0])
    return path

def check(f):
    d = json.loads(subprocess.run([EXE, "rays", f], capture_output=True, text=True, check=True).stdout)
    pos = {"optiland": 0.0, "rayoptics": 0.0}; opl = dict(pos)
    for w, lam in enumerate(d["waves"]):
        o = optiland(d, w)
        path = rayoptics_path(d, w)
        for r in d["rays"]:
            if abs(r["wave"] - lam) > 1e-9: continue
            # Start 20 mm before the first surface, on the same line.
            p, v = np.array(r["start"]), np.array(r["dir"])
            back = (p[2] + 20.0) / v[2]
            q = p - v * back
            rays = RealRays(q[0], q[1], q[2], v[0], v[1], v[2], 1.0, lam)
            o.surfaces.surfaces  # built
            for s in o.surfaces.surfaces[1:]:
                s.trace(rays)
            got = np.array([rays.x[0], rays.y[0]])
            pos["optiland"] = max(pos["optiland"], np.abs(got - r["end"][:2]).max())
            opl["optiland"] = max(opl["optiland"], abs(float(rays.opd[0]) - back - r["opl"]))
            # First interface is a dummy plane at z = -20.
            path[0][2] = (np.eye(3), np.array([0, 0, 20.0]))
            res = raytrace.trace_raw(iter(path), np.array([q[0], q[1], 0.0]), v, lam)
            end = res[0][-1][0]
            total = sum(seg[2] * n for seg, n in zip(res[0][:-1], [1.0] + [s["n"][w] for s in d["surfaces"]]))
            pos["rayoptics"] = max(pos["rayoptics"], np.abs(end[:2] - r["end"][:2]).max())
            opl["rayoptics"] = max(opl["rayoptics"], abs(total - back - r["opl"]))
    print(f"{d['name']}: {len(d['rays'])} rays")
    for k in pos:
        print(f"  {k:10} worst position difference {pos[k]:.1e} mm, optical path {opl[k]:.1e} mm")
    ok = all(v < 1e-7 for v in list(pos.values()) + list(opl.values()))
    w = d["primary"]
    o = optiland(d, w)
    ours = [subprocess.run([EXE] + a, capture_output=True, text=True).stdout for a in (["info", f], ["analyse", f, "--freq", "20,40,80"])]
    if len(d["waves"]) == 1:
        ok &= waves(o, d, ours)
    return ok

def beam(o, d, field, n):
    """A square grid of parallel rays through Optiland, with the ones the stop lets through."""
    a = np.radians(field)
    g = (np.arange(n) - (n - 1) / 2) * (1.6 * d["epd"] / n)
    X, Y = np.meshgrid(g, g)
    v = np.array([0, np.sin(a), np.cos(a)]); b = (d["ep"] + 20) / v[2]
    X, Y = X.ravel(), Y.ravel()
    r = RealRays(X, Y - v[1] * b, np.full_like(X, -20.0), 0 * X, 0 * X + v[1], 0 * X + v[2], 1 + 0 * X, d["waves"][d["primary"]])
    # Optical path to a plane square to the beam, so that all rays start in step.
    opl = Y * v[1]
    for j, s in enumerate(o.surfaces.surfaces[1:]):
        s.trace(r)
        if j == d["stop"]: h = np.hypot(r.x, r.y)
    return r, opl + r.opd, h

def waves(o, d, ours):
    """Spot and MTF for one-colour lenses, worked out here from Optiland's rays.

    The image of a point is a plain sum of spherical wavelets from a sphere around the image,
    each as strong as the light that reaches its patch. Slow, but nothing is approximated."""
    lam = d["waves"][d["primary"]] * 1e-3
    rs = float(re.search(r"([\d.]+) mm across", ours[0]).group(1)) / 2
    rows = [l for l in ours[1].splitlines() if re.match(r"\s+-?[\d.]+°\s", l)][:len(d["fields"])]
    good = True
    for f, row in zip(d["fields"], rows):
        c = row.replace("°", " ").replace("%", " ").split()
        r, _, h = beam(o, d, f, 401)
        k = h <= rs
        x0, y0 = r.x[k], r.y[k]
        his = 1e3 * np.sqrt(np.mean(r.x[k] ** 2 + (r.y[k] - r.y[k].mean()) ** 2))
        n = 161
        r, opl, h = beam(o, d, f, n)
        i = np.argmin(h)
        C = np.array([0.0, r.y[i], 0.0]); R = 30.0
        D = np.stack([r.L, r.M, r.N], 1); P = np.stack([r.x, r.y, 0 * r.x], 1) - C
        ed = (P * D).sum(1); t = ed + np.sqrt(R * R - (P * P).sum(1) + ed * ed)
        Q = P - D * t[:, None]; phase = opl - t
        G = Q.reshape(n, n, 3); step = 1.6 * d["epd"] / n
        patch = np.linalg.norm(np.cross(np.gradient(G, axis=0), np.gradient(G, axis=1)), axis=2).ravel()
        cell = np.clip(0.5 + (rs - h) / (np.gradient(h.reshape(n, n), axis=0).ravel() ** 2 + np.gradient(h.reshape(n, n), axis=1).ravel() ** 2) ** 0.5, 0, 1)
        ok = np.isfinite(phase) & (cell > 0)
        amp = np.sqrt(patch[ok]) * cell[ok]        # sqrt(light/patch) * patch
        q = Q[ok]; ph = phase[ok] - phase[ok].mean()
        m = 160; half = max(0.05, 1.7 * float(c[3]) * 1e-3); s = (np.arange(m) - m / 2) * (2 * half / m)
        U = np.zeros((m, m), complex)
        for a, y in enumerate(s):
            dist = np.sqrt((q[:, 0][None] - s[:, None]) ** 2 + (q[:, 1] - y)[None] ** 2 + q[:, 2][None] ** 2)
            U[a] = (amp * np.exp(2j * np.pi / lam * (ph + dist - R)) / dist).sum(1)
        psf = abs(U) ** 2; psf /= psf.sum()
        a = [float(x) for p in c[7:] for x in p.strip("?").split("/")]
        b = [abs((psf.sum(ax) * np.exp(2j * np.pi * v * s)).sum()) for v in (20, 40, 80) for ax in (1, 0)]
        how = "wave sum"
        turn = np.nanmax(np.hypot(P[ok, 0], P[ok, 1]) * np.sqrt(patch[ok])) / R / lam
        if turn > 0.4:
            # Too crooked a wave for this grid. Blur is then so far above the diffraction
            # limit that counting rays alone gives the answer.
            how = "rays only"
            b = [abs(np.exp(2j * np.pi * v * q).mean()) for v in (20, 40, 80) for q in (y0, x0)]
        worst = max(abs(x - y) for x, y in zip(a, b))
        print(f"  field {f:>4}: spot {float(c[2]):.2f} here, {his:.2f} outside; MTF ({how}) differs by at most {worst:.3f}", " ".join(f"{x:.2f}/{y:.2f}" for x, y in zip(a, b)))
        good &= abs(float(c[2]) - his) < 0.02 + 0.01 * his and worst < 0.02
    return good

files = [a for a in sys.argv[1:] if not a.startswith("--")]
if not files:
    files = [os.path.join(HERE, "..", "designs", f) for f in sorted(os.listdir(os.path.join(HERE, "..", "designs"))) if f.endswith(".lens")]
    # One-colour copies, for the slower spot and MTF comparison.
    import tempfile
    tmp = tempfile.mkdtemp()
    for n in ("cooke", "double-gauss"):
        t = re.sub(r"(?m)^waves.*$", "waves 550*", open(os.path.join(HERE, "..", "designs", n + ".lens")).read())
        files.append(os.path.join(tmp, n + "-one-colour.lens")); open(files[-1], "w").write(t)
from concurrent.futures import ProcessPoolExecutor
with ProcessPoolExecutor(3) as pool:
    bad = [f for f, ok in zip(files, pool.map(check, files)) if not ok]
print("all agree" if not bad else f"DISAGREE: {bad}")
sys.exit(bool(bad))
