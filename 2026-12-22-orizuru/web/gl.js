// Minimal WebGL view of a FoldSim: two-sided paper, crease lines, orbit camera.
const VS = `attribute vec3 p; attribute vec3 n; uniform mat4 m; uniform float bias; varying vec3 vn;
void main(){ vn = n; gl_Position = m * vec4(p, 1.0); gl_Position.z -= bias * gl_Position.w; }`;
const FS = `precision mediump float; varying vec3 vn; uniform vec3 front; uniform vec3 back; uniform float line; uniform vec3 eye;
void main(){
  if (line > 0.5) { gl_FragColor = vec4(front, 1.0); return; }
  vec3 n = normalize(vn); float s = dot(n, eye) >= 0.0 ? 1.0 : -1.0;
  float d = max(dot(n * s, normalize(eye + vec3(0.35, 0.5, 0.25))), 0.0);
  gl_FragColor = vec4((s > 0.0 ? front : back) * (0.52 + 0.5 * d), 1.0);
}`;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

export class PaperView {
  constructor(canvas) {
    this.c = canvas;
    const gl = this.gl = canvas.getContext('webgl', { antialias: true, alpha: true });
    if (!gl) throw new Error('This browser cannot show the 3-D view (WebGL is off).');
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const pr = this.pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error('The 3-D view could not start.');
    this.loc = (n) => gl.getUniformLocation(pr, n);
    this.buf = gl.createBuffer();
    this.yaw = -0.5; this.pitch = 0.95; this.zoom = 1;
    const active = new Map();
    canvas.addEventListener('pointerdown', (e) => { active.set(e.pointerId, [e.clientX, e.clientY]); canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      const a = active.get(e.pointerId);
      if (!a) return;
      if (active.size === 1) {
        this.yaw -= (e.clientX - a[0]) * 0.009;
        this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch + (e.clientY - a[1]) * 0.009));
      } else {
        const o = [...active].find(([id]) => id !== e.pointerId)[1];
        const was = Math.hypot(a[0] - o[0], a[1] - o[1]), now = Math.hypot(e.clientX - o[0], e.clientY - o[1]);
        if (was > 0) this.zoomBy(now / was);
      }
      active.set(e.pointerId, [e.clientX, e.clientY]);
    });
    for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, (e) => active.delete(e.pointerId));
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomBy(Math.exp(-e.deltaY * 0.0012)); }, { passive: false });
  }

  zoomBy(k) { this.zoom = Math.max(0.5, Math.min(6, this.zoom * k)); }

  draw(sim, cp, colours, layers) {
    const { gl, c } = this, dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
    const p = sim.p, mid = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      let lo = Infinity, hi = -Infinity;
      for (let i = k; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); }
      mid[k] = (lo + hi) / 2;
    }
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp1 = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // Eye direction; right and up complete the frame. z is up off the table.
    const eye = [sy * cp1, -cy * cp1, sp], right = [cy, sy, 0];
    const up = [eye[1] * right[2] - eye[2] * right[1], eye[2] * right[0] - eye[0] * right[2], eye[0] * right[1] - eye[1] * right[0]];
    let far = 0;
    for (let i = 0; i < p.length; i += 3) far = Math.max(far, Math.hypot(p[i] - mid[0], p[i + 1] - mid[1], p[i + 2] - mid[2]));
    const fit = 0.92 / Math.max(far, 0.2);
    this.fit = this.fit ? this.fit + (fit - this.fit) * 0.06 : fit; // ease, so the zoom never jumps
    const S = this.fit * this.zoom, ax = S * Math.min(1, h / w), ay = S * Math.min(1, w / h);
    const dot = (a) => a[0] * mid[0] + a[1] * mid[1] + a[2] * mid[2];
    const row = (a, k) => [a[0] * k, a[1] * k, a[2] * k, -dot(a) * k];
    const R = [row(right, ax), row(up, ay), row(eye, -0.95 / (far * 1.01)), [0, 0, 0, 1]];
    const m = new Float32Array(16);
    for (let r = 0; r < 4; r++) for (let q = 0; q < 4; q++) m[q * 4 + r] = R[r][q];

    // The physics ignores collisions, so over the last stretch settle each
    // panel (or, where layers interlock, each piece) onto the solver's height.
    const raw = Math.max(0, Math.min(1, (sim.amount - 0.8) / 0.2)), t1 = raw * raw * (3 - 2 * raw);
    const at = (i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    const settle = (q, height) => [q[0], q[1], q[2] * (1 - t1) + t1 * (mid[2] + layers.thick * (height - 0.5))];
    const data = [], lines = [];
    const panel = (a, b, d) => {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n) || 1;
      for (const x of [a, b, d]) data.push(...x, n[0] / l, n[1] / l, n[2] / l);
    };
    const rule = (a, b) => lines.push(...a, 0, 0, 1, ...b, 0, 0, 1);
    if (t1 > 0 && !layers.heights) {
      for (const c of layers.pieces) {
        const T = c.tri.map(at);
        const q = c.corners.map((w) => settle([0, 1, 2].map((k) => w[0] * T[0][k] + w[1] * T[1][k] + w[2] * T[2][k]), c.height));
        for (const t of c.tris) panel(q[t[0]], q[t[1]], q[t[2]]);
        c.edges.forEach((e, k) => { if (e) rule(q[k], q[(k + 1) % q.length]); });
      }
    } else {
      const lift = (i, f) => (t1 > 0 ? settle(at(i), layers.heights[f]) : at(i));
      sim.tris.forEach((t, k) => panel(...t.map((i) => lift(i, sim.triFace[k]))));
      cp.E.forEach(([a, b], k) => { for (const f of cp.edgeFaces[k]) if (f >= 0) rule(lift(a, f), lift(b, f)); });
    }
    const tri = data.length / 6, ends = lines.length / 6;
    const all = new Float32Array(data.length + lines.length);
    all.set(data); all.set(lines, data.length);
    gl.useProgram(this.pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, all, gl.DYNAMIC_DRAW);
    ['p', 'n'].forEach((name, i) => {
      const a = gl.getAttribLocation(this.pr, name);
      gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 24, i * 12);
    });
    gl.uniformMatrix4fv(this.loc('m'), false, m);
    gl.uniform3fv(this.loc('eye'), eye);
    gl.uniform3fv(this.loc('front'), rgb(colours.front)); gl.uniform3fv(this.loc('back'), rgb(colours.back));
    gl.uniform1f(this.loc('line'), 0); gl.uniform1f(this.loc('bias'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, tri);
    gl.uniform3fv(this.loc('front'), rgb(colours.ink)); gl.uniform1f(this.loc('line'), 1); gl.uniform1f(this.loc('bias'), 0.002);
    gl.drawArrays(gl.LINES, tri, ends);
  }
}
