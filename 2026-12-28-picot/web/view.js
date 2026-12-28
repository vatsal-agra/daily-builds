// WebGL2 view: every stitch is a small V of yarn, drawn by instancing.

const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };

/** Two plump strands leaning out from the foot of the stitch. Per vertex: position, normal, distance along the strand. */
function stitchShape() {
  const V = [], F = [], SEG = 7, SIDE = 8;
  for (const s of [-1, 1]) {
    const start = V.length / 7, path = t => [s * (0.05 + 0.40 * t ** 0.8), -0.42 + 1.24 * t, 0.06 + 0.13 * Math.sin(Math.PI * t)];
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG, p = path(t), a = path(Math.max(0, t - 0.02)), b = path(Math.min(1, t + 0.02)), d = b.map((v, k) => v - a[k]), l = Math.hypot(...d), T = d.map(v => v / l);
      const r = 0.255 * Math.sqrt(Math.max(0.02, 1 - (2 * t - 1) ** 4)), side = [T[1], -T[0], 0], sl = Math.hypot(...side), S = side.map(v => v / sl), U = [S[1] * T[2] - S[2] * T[1], S[2] * T[0] - S[0] * T[2], S[0] * T[1] - S[1] * T[0]];
      const cap = i === 0 ? -0.8 : i === SEG ? 0.8 : 0;
      for (let k = 0; k < SIDE; k++) {
        const c = Math.cos(2 * Math.PI * k / SIDE), q = Math.sin(2 * Math.PI * k / SIDE), n = [0, 1, 2].map(j => S[j] * c + U[j] * q + T[j] * cap), nl = Math.hypot(...n);
        V.push(...[0, 1, 2].map(j => p[j] + r * (S[j] * c + U[j] * q)), ...n.map(v => v / nl), t + (k / SIDE) * 0.001 + k * 10 + (s > 0 ? 0 : 0));
      }
    }
    for (let i = 0; i < SEG; i++) for (let k = 0; k < SIDE; k++) { const a = start + i * SIDE + k, b = start + i * SIDE + (k + 1) % SIDE; F.push(a, a + SIDE, b, b, a + SIDE, b + SIDE); }
  }
  return { V: new Float32Array(V), F: new Uint16Array(F) };
}

const LIGHT = `
uniform vec3 eye; uniform float dark;
vec3 lit(vec3 base, vec3 n, vec3 p, float shine) {
  vec3 v = normalize(eye - p), k = normalize(vec3(-0.45, -0.6, 0.85));
  float key = max(dot(n, k), 0.0), sky = 0.5 + 0.5 * n.z, rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 c = base * (0.80 * key * vec3(1.0, 0.97, 0.92) + mix(vec3(0.30, 0.27, 0.27), vec3(0.50, 0.53, 0.58), sky));
  c += base * rim * 0.22 + shine * pow(max(dot(n, normalize(k + v)), 0.0), 60.0);
  return c;
}`;
const VS_STITCH = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 q; layout(location=2) in float tw;
layout(location=3) in vec3 foot; layout(location=4) in vec3 top; layout(location=5) in vec3 ax; layout(location=6) in vec3 nn; layout(location=7) in vec3 col; layout(location=8) in vec2 info;
uniform mat4 vp; uniform vec2 rounds; uniform vec2 hot; uniform float heat; out vec3 N; out vec3 P; out vec3 C; out float along; out float around;
void main() {
  if (info.y > rounds.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 up = top - foot; float w = length(ax);
  vec3 X = normalize(ax), Z = normalize(nn - X * dot(nn, X)), Y = up;
  P = (foot + top) * 0.5 + ax * p.x + Y * p.y + Z * (p.z - 0.12) * w;
  vec3 yn = normalize(Y); N = normalize(X * q.x + yn * q.y + Z * q.z);
  C = col;
  if (heat > 0.5) { float e = clamp(info.x / 6.0, 0.0, 1.0); C = mix(vec3(0.80, 0.86, 0.83), mix(vec3(0.93, 0.70, 0.28), vec3(0.78, 0.18, 0.14), smoothstep(0.4, 1.0, e)), smoothstep(0.08, 0.45, e)); }
  if (info.y >= hot.x && info.y <= hot.y) C = mix(C, vec3(1.0, 0.83, 0.22), 0.72);
  around = floor(tw / 10.0); along = tw - around * 10.0; gl_Position = vp * vec4(P, 1.0);
}`;
const FS_STITCH = `#version 300 es
precision highp float; in vec3 N; in vec3 P; in vec3 C; in float along; in float around; out vec4 o;${LIGHT}
void main() {
  float ply = sin((along * 3.2 + around / 8.0) * 12.566);           // two-ply twist
  vec3 n = normalize(N); float occ = 0.70 + 0.30 * smoothstep(0.0, 0.35, along);
  o = vec4(lit(C * (0.93 + 0.07 * ply) * occ, n, P, 0.02), 1.0);
}`;
const VS_MESH = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec3 c; layout(location=3) in float r;
uniform mat4 vp; uniform float inset; uniform vec2 rounds; out vec3 N; out vec3 P; out vec3 C; out float R;
void main() { P = p - n * inset; N = n; C = c; R = r; gl_Position = vp * vec4(P, 1.0); }`;
const FS_MESH = `#version 300 es
precision highp float; in vec3 N; in vec3 P; in vec3 C; in float R; uniform vec2 rounds; uniform float alpha; uniform float shine; out vec4 o;${LIGHT}
void main() { if (R > rounds.y + 0.001) discard; vec3 n = normalize(gl_FrontFacing ? N : -N); o = vec4(lit(C, n, P, shine) , 1.0) * alpha; }`;
const VS_FLOOR = `#version 300 es
layout(location=0) in vec2 p; uniform mat4 vp; uniform vec4 box; uniform float z; out vec2 uv;
void main() { uv = p; gl_Position = vp * vec4(mix(box.xy, box.zw, p), z, 1.0); }`;
const FS_FLOOR = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D tex; uniform float dark; out vec4 o; void main() { o = vec4(0.0, 0.0, 0.0, texture(tex, uv).r * (dark > 0.5 ? 0.55 : 0.30)); }`;

export class View {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('This browser has no WebGL 2, so the 3-D view is off. Patterns still work.');
    this.pS = this.program(VS_STITCH, FS_STITCH); this.pM = this.program(VS_MESH, FS_MESH); this.pF = this.program(VS_FLOOR, FS_FLOOR);
    const s = stitchShape(); this.tmpl = this.buffer(s.V); this.tmplI = this.buffer(s.F, gl.ELEMENT_ARRAY_BUFFER); this.tmplN = s.F.length;
    this.quad = this.buffer(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1])); this.tex = gl.createTexture();
    this.yaw = -0.55; this.pitch = 0.28; this.zoom = 1; this.mid = [0, 0, 0]; this.rad = 80; this.items = []; this.mode = 'yarn'; this.hot = null; this.only = null; this.upto = Infinity;
    this.controls(); new ResizeObserver(() => this.draw()).observe(canvas);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => location.reload());
  }
  program(v, f) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
    gl.linkProgram(p); const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    return { p, u };
  }
  buffer(data, target = this.gl.ARRAY_BUFFER) { const b = this.gl.createBuffer(); this.gl.bindVertexArray(null); this.gl.bindBuffer(target, b); this.gl.bufferData(target, data, this.gl.STATIC_DRAW); return b; }
  vao(setup) { const gl = this.gl, v = gl.createVertexArray(); gl.bindVertexArray(v); setup(gl); gl.bindVertexArray(null); return v; }
  attr(buf, loc, size, stride, off, div = 0) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, off * 4); gl.vertexAttribDivisor(loc, div); }
  mesh(pos, normal, color, ring, tris) {
    const b = [pos, normal, color, ring].map(d => this.buffer(d)), ib = this.buffer(tris, this.gl.ELEMENT_ARRAY_BUFFER);
    return { bufs: [...b, ib], n: tris.length, vao: this.vao(gl => { this.attr(b[0], 0, 3, 3, 0); this.attr(b[1], 1, 3, 3, 0); this.attr(b[2], 2, 3, 3, 0); this.attr(b[3], 3, 1, 1, 0); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); }) };
  }
  free() { const gl = this.gl; for (const it of this.items) { for (const m of [it.under, it.eye, it.target].filter(Boolean)) { gl.deleteVertexArray(m.vao); m.bufs.forEach(b => gl.deleteBuffer(b)); } if (it.vao) { gl.deleteVertexArray(it.vao); gl.deleteBuffer(it.ib); } } this.items = []; }

  setScene(scene, keepCamera) {
    this.free(); this.scene = scene;
    scene.pieces.forEach((p, pi) => {
      p.copies.forEach(c => {
        const ib = this.buffer(c.inst), S = 17;
        const vao = this.vao(gl => {
          this.attr(this.tmpl, 0, 3, 7, 0); this.attr(this.tmpl, 1, 3, 7, 3); this.attr(this.tmpl, 2, 1, 7, 6);
          for (let k = 0; k < 5; k++) this.attr(ib, 3 + k, 3, S, 3 * k, 1);
          this.attr(ib, 8, 2, S, 15, 1); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.tmplI);
        });
        this.items.push({ piece: pi, c, ib, vao, count: c.count, under: this.mesh(c.pos, c.normal, c.base.map(v => v * 0.62), c.ringOf, c.tris) });
      });
      if (p.target) {
        const { V, F } = p.target, N = new Float32Array(V.length);
        for (let i = 0; i < F.length; i += 3) { const [a, b, c] = [F[i] * 3, F[i + 1] * 3, F[i + 2] * 3], u = [0, 1, 2].map(k => V[b + k] - V[a + k]), v = [0, 1, 2].map(k => V[c + k] - V[a + k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; for (const q of [a, b, c]) for (let k = 0; k < 3; k++) N[q + k] += n[k]; }
        for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; for (let k = 0; k < 3; k++) N[i + k] /= l; }
        const h = [1, 3, 5].map(k => parseInt(p.hex.slice(k, k + 2), 16) / 255), C = new Float32Array(V.length); for (let i = 0; i < C.length; i++) C[i] = h[i % 3];
        const one = (V, N, F) => this.items.push({ piece: pi, target: this.mesh(V, N, C, new Float32Array(V.length / 3), F), pos: V });
        one(V, N, F);
        if (p.copies.length > 1) one(V.map((v, i) => (i % 3 ? v : -v)), N.map((v, i) => (i % 3 ? v : -v)), F.map((_, i) => F[i - i % 3 + [0, 2, 1][i % 3]]));
      }
    });
    for (const e of scene.eyes) {
      const V = [], N = [], F = [], A = 14, B = 9, T = e.n;
      for (let i = 0; i <= B; i++) for (let k = 0; k < A; k++) { const a = Math.PI * i / B, b = 2 * Math.PI * k / A, n = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)]; V.push(...n.map((v, j) => e.at[j] + T[j] * (0.9 + e.r * 0.15) + v * e.r)); N.push(...n); }
      for (let i = 0; i < B; i++) for (let k = 0; k < A; k++) { const a = i * A + k, b = i * A + (k + 1) % A; F.push(a, a + A, b, b, a + A, b + A); }
      this.items.push({ piece: e.piece, round: e.round, eye: this.mesh(new Float32Array(V), new Float32Array(N), new Float32Array(V.length).fill(0.03), new Float32Array(V.length / 3), new Uint32Array(F)) });
    }
    this.frame(!keepCamera);
  }
  shown(it) { return this.only === null || it.piece === this.only; }
  frame(reset) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let any = false;
    for (const it of this.items) if (it.c && this.shown(it)) { any = true; const P = it.c.pos; for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < lo[k]) lo[k] = P[i]; if (P[i] > hi[k]) hi[k] = P[i]; } }
    if (!any) { this.mid = [0, 0, 0]; this.rad = 80; this.draw(); return; }
    this.mid = lo.map((v, k) => (v + hi[k]) / 2); this.rad = Math.max(12, Math.hypot(...hi.map((v, k) => v - lo[k])) / 2) + 3; this.lo = lo; this.hi = hi;
    if (reset) this.zoom = 1;
    this.shadow(); this.draw();
  }
  shadow() { // soft contact shadow: how much yarn hangs over each bit of floor, blurred
    const n = 64, gl = this.gl, g = new Float32Array(n * n), m = this.rad * 0.55, { lo, hi } = this;
    this.box = [lo[0] - m, lo[1] - m, hi[0] + m, hi[1] + m]; this.floor = lo[2] - 2;
    for (const it of this.items) if (it.c && this.shown(it)) for (let i = 0; i < it.c.pos.length; i += 3) { const P = it.c.pos, x = Math.floor((P[i] - this.box[0]) / (this.box[2] - this.box[0]) * n), y = Math.floor((P[i + 1] - this.box[1]) / (this.box[3] - this.box[1]) * n), w = Math.exp(-(P[i + 2] - lo[2]) / (0.35 * this.rad)); g[y * n + x] = Math.max(g[y * n + x], w); }
    let a = g;
    for (let pass = 0; pass < 5; pass++) { const b = new Float32Array(n * n); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += a[Math.min(n - 1, Math.max(0, y + j)) * n + Math.min(n - 1, Math.max(0, x + i))]; b[y * n + x] = s / 9; } a = b; }
    const top = a.reduce((m, v) => Math.max(m, v), 1e-6), px = Uint8Array.from(a, (v, i) => { const x = i % n, y = (i / n) | 0; return x === 0 || y === 0 || x === n - 1 || y === n - 1 ? 0 : 255 * Math.min(1, v / top); });
    gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, n, n, 0, gl.RED, gl.UNSIGNED_BYTE, px);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  }
  camera() {
    const { canvas } = this, asp = canvas.width / Math.max(1, canvas.height), fov = 0.5, d = this.rad / Math.sin(fov / 2) / Math.min(1, asp) * 0.98 / this.zoom;
    const cp = Math.cos(this.pitch), f = [Math.sin(this.yaw) * cp, -Math.cos(this.yaw) * cp, Math.sin(this.pitch)], eye = this.mid.map((v, k) => v + f[k] * d);
    const r = [Math.cos(this.yaw), Math.sin(this.yaw), 0], u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]], dt = a => -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2]);
    const V = new Float32Array([r[0], u[0], f[0], 0, r[1], u[1], f[1], 0, r[2], u[2], f[2], 0, dt(r), dt(u), dt(f), 1]);
    const near = Math.max(1, d - this.rad * 2.5), far = d + this.rad * 3, t = 1 / Math.tan(fov / 2);
    return { eye, vp: mul(new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]), V) };
  }
  draw() { if (!this.queued) { this.queued = true; requestAnimationFrame(() => { this.queued = false; this.render(); }); } }
  render() {
    if (this.lost) return;
    const { gl, canvas } = this, k = Math.min(2, devicePixelRatio || 1), W = Math.max(1, Math.round(canvas.clientWidth * k)), H = Math.max(1, Math.round(canvas.clientHeight * k));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
    if (!this.items.length || !this.box) return;
    const { eye, vp } = this.camera(), dark = document.documentElement.dataset.dark === '1' ? 1 : 0;
    const use = ({ p, u }) => { gl.useProgram(p); gl.uniformMatrix4fv(u.vp, false, vp); if (u.eye) gl.uniform3fv(u.eye, eye); if (u.dark) gl.uniform1f(u.dark, dark); return u; };
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    let u = use(this.pF); if (eye[2] > this.floor) { gl.uniform4fv(u.box, this.box); gl.uniform1f(u.z, this.floor); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.bindVertexArray(this.quadV ??= this.vao(() => this.attr(this.quad, 0, 2, 2, 0))); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    gl.depthMask(true); gl.disable(gl.BLEND);
    const lim = it => (this.only === null ? 1e9 : it.piece === this.only ? this.upto : -1), solid = this.mode === 'shape' && this.items.some(i => i.target);
    const hot = it => (this.hot && this.hot.piece === it.piece ? [this.hot.from, this.hot.to] : [-5, -5]);
    u = use(this.pM); gl.uniform1f(u.alpha, 1);
    for (const it of this.items) {
      if (!this.shown(it)) continue;
      const m = solid ? it.target || it.eye : it.under || it.eye; if (!m || (it.eye && it.round > lim(it))) continue;
      gl.uniform1f(u.shine, it.eye ? 0.9 : 0.0); gl.uniform1f(u.inset, it.under && !solid ? 0.6 : 0); gl.uniform2f(u.rounds, 0, it.eye || solid ? 1e9 : lim(it)); gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0);
    }
    if (!solid) {
      u = use(this.pS); gl.uniform1f(u.heat, this.mode === 'off' ? 1 : 0);
      for (const it of this.items) if (it.vao && this.shown(it)) { gl.uniform2f(u.rounds, 0, lim(it)); gl.uniform2f(u.hot, ...hot(it)); gl.bindVertexArray(it.vao); gl.drawElementsInstanced(gl.TRIANGLES, this.tmplN, gl.UNSIGNED_SHORT, 0, it.count); }
    }
    gl.bindVertexArray(null);
  }
  pick(x, y) { // nearest stitch facing the viewer within a few pixels
    const b = this.canvas.getBoundingClientRect(), { vp, eye } = this.camera(), px = x - b.left, py = y - b.top; let best = null, bd = 18 * 18, bz = 1e9;
    for (const it of this.items) {
      if (!it.c || !this.shown(it)) continue; const I = it.c.inst, lim = this.only === null ? 1e9 : this.upto;
      for (let i = 0, o = 0; i < it.count; i++, o += 17) {
        if (I[o + 16] > lim) continue;
        const p = [0, 1, 2].map(k => (I[o + k] + I[o + 3 + k]) / 2); if (I[o + 9] * (eye[0] - p[0]) + I[o + 10] * (eye[1] - p[1]) + I[o + 11] * (eye[2] - p[2]) <= 0) continue;
        const c = [0, 1, 3].map(k => vp[k] * p[0] + vp[4 + k] * p[1] + vp[8 + k] * p[2] + vp[12 + k]), dx = (c[0] / c[2] * 0.5 + 0.5) * b.width - px, dy = (0.5 - c[1] / c[2] * 0.5) * b.height - py, d = dx * dx + dy * dy;
        if (d < 18 * 18 && (c[2] < bz - 6 || (c[2] < bz + 6 && d < bd))) { bd = d; bz = c[2]; best = { piece: it.piece, round: I[o + 16], stitch: it.c.stitch[i], off: I[o + 15] }; }
      }
    }
    return best;
  }
  controls() {
    const c = this.canvas, pts = new Map(); let pinch = 0;
    c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); this.moved = 0; });
    c.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId); if (!p) { this.onhover?.(e); return; }
      const dx = e.clientX - p[0], dy = e.clientY - p[1]; pts.set(e.pointerId, [e.clientX, e.clientY]); this.moved += Math.abs(dx) + Math.abs(dy);
      if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) this.zoomBy(d / pinch); pinch = d; return; }
      this.turn(-dx * 0.009, dy * 0.009);
    });
    for (const t of ['pointerup', 'pointercancel']) c.addEventListener(t, e => { if (pts.has(e.pointerId) && this.moved < 5 && t === 'pointerup') this.onclick?.(e); pts.delete(e.pointerId); pinch = 0; });
    c.addEventListener('pointerleave', () => this.onleave?.());
    c.addEventListener('wheel', e => { e.preventDefault(); this.zoomBy(Math.exp(-e.deltaY * 0.0012)); }, { passive: false });
    c.addEventListener('keydown', e => { const k = { ArrowLeft: [0.15, 0], ArrowRight: [-0.15, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[e.key]; if (k) { e.preventDefault(); this.turn(...k); } else if (e.key === '+' || e.key === '=') this.zoomBy(1.15); else if (e.key === '-') this.zoomBy(1 / 1.15); });
  }
  turn(a, b) { this.yaw += a; this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + b)); this.draw(); }
  zoomBy(f) { this.zoom = Math.max(0.4, Math.min(8, this.zoom * f)); this.draw(); }
}
