'use strict';
const K = globalThis.Kumiki, $ = (id) => document.getElementById(id), canvas = $('view'), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------------------------------------------------------------- small vector kit
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const times = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[4 * c + r] += a[4 * k + r] * b[4 * c + k]; return o; };
const look = (eye, at, up) => { const f = unit(sub(at, eye)), s = unit(cross(f, up)), u = cross(s, f); return new Float32Array([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, eye), -dot(u, eye), dot(f, eye), 1]); };
const onto = (m, p) => { const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; return [(m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w, (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w]; };

// ---------------------------------------------------------------- drawing
const gl = canvas.getContext('webgl2', { antialias: true });
if (!gl) { document.body.innerHTML = '<p style="padding:40px;font-size:18px;max-width:60ch">This page needs WebGL 2, which this browser does not offer or has switched off. The command line tool does everything except the 3-D view.</p>'; throw new Error('no WebGL 2'); }
const program = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, '#version 300 es\nprecision highp float;\n' + s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
const woodShader = program(`layout(location=0) in vec3 a; layout(location=1) in vec4 n; uniform mat4 cam, sun; uniform vec3 shift; out vec3 P, N, W; out float O; out vec4 L;
void main(){ P=a; W=a+shift; N=n.xyz; O=n.w; L=sun*vec4(W,1.); gl_Position=cam*vec4(W,1.); }`, `in vec3 P, N, W; in float O; in vec4 L; uniform vec3 colour, eye, light; uniform int grain; uniform float seed, glow; uniform highp sampler2DShadow depth; out vec4 o;
float h(vec3 p){ p=fract(p*.3183+vec3(.1,.17,.13)); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f); return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
void main(){
  vec3 q = grain==0 ? P : grain==1 ? P.yzx : P.zxy; vec3 nn=normalize(N), g = grain==0 ? nn : grain==1 ? nn.yzx : nn.zxy;
  q += seed*vec3(7.3,3.1,5.7);
  vec2 c = q.yz - (floor(q.yz/40.)*40.+vec2(17.+seed,-3.)); c += .35*vec2(noise(q*vec3(.22,.8,.8)), noise(q*vec3(.22,.8,.8)+9.));
  float ring = fract(length(c)*2.1 + .4*noise(q*vec3(.3,1.4,1.4))); ring = smoothstep(0.,.75,ring)*(1.-smoothstep(.86,1.,ring));
  float fibre = noise(q*vec3(1.6,34.,34.)), end = smoothstep(.6,.9,abs(g.x));
  vec3 wood = colour*(.80+.24*ring+.16*(fibre-.5)*(1.-end)); wood = mix(wood, wood*vec3(.80,.74,.70), end*.7);
  float sh=0.; vec3 l=L.xyz/L.w*.5+.5; for(int x=-1;x<2;x++) for(int y=-1;y<2;y++) sh+=texture(depth, vec3(l.xy+vec2(x,y)/1536., l.z-.0025)); sh/=9.;
  vec3 v=normalize(eye-W), r=normalize(light+v); float d=max(dot(nn,light),0.)*sh, s=pow(max(dot(nn,r),0.),38.)*sh*(.10+.14*ring);
  vec3 sky=mix(vec3(.30,.28,.30),vec3(.62,.68,.80),nn.z*.5+.5);
  vec3 col = wood*wood*(sky*O*.62+vec3(1.55,1.42,1.22)*d)+vec3(1.,.93,.8)*s + wood*wood*.16*pow(1.-max(dot(nn,v),0.),3.);
  col = mix(col, vec3(1.,.55,.28), glow*(.30+.5*pow(1.-max(dot(nn,v),0.),2.)));
  o=vec4(sqrt(col),1.); }`);
const shadowShader = program('layout(location=0) in vec3 a; uniform mat4 sun; uniform vec3 shift; void main(){ gl_Position=sun*vec4(a+shift,1.); }', 'void main(){}');
const backShader = program('out vec2 u; void main(){ u=vec2(gl_VertexID%2*2,gl_VertexID/2*2); gl_Position=vec4(u*2.-1.,.9999,1.); }', 'in vec2 u; uniform vec2 mid; uniform float aspect; out vec4 o; void main(){ float d=length((u-mid)*vec2(aspect,1.)); vec3 c=mix(vec3(.235,.345,.51),vec3(.085,.125,.20),smoothstep(0.,.95,d)); o=vec4(c+(fract(sin(dot(gl_FragCoord.xy,vec2(12.9,78.2)))*43758.5)-.5)/255.,1.); }');
const SM = 1536, shadow = gl.createTexture(), shadowBuffer = gl.createFramebuffer();
gl.bindTexture(gl.TEXTURE_2D, shadow); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SM, SM);
for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuffer); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

// Mesh of one piece, in the puzzle's own coordinates. Normals are shared at the rim, which
// reads as a planed edge.
function mesh(cells) {
  const { points, quads } = K.surface(cells, 0.018, [0.075]), lo = K.bounds(cells).lo, have = new Set(cells), normal = points.map(() => [0, 0, 0]), seen = points.map(() => 0), v = new Float32Array(points.length * 7), idx = new Uint32Array(quads.length * 6);
  quads.forEach((q, i) => { const bit = 1 << (2 * q.axis + (q.sign > 0 ? 1 : 0)); for (const c of q.corners) if (!(seen[c] & bit)) { seen[c] |= bit; normal[c][q.axis] += q.sign; } const [a, b, c, d] = q.corners; idx.set([a, b, c, a, c, d], 6 * i); });
  points.forEach((p, i) => {
    const w = add(p, lo), n = unit(normal[i]); let near = 0;
    // corners inside a notch are darker: count wood just off the surface
    const o = add(w, mul(n, 0.35)); for (let m = 0; m < 8; m++) { const q = o.map((c, a) => Math.floor(c + (m >> a & 1 ? 0.45 : -0.45))); if (q.every((c) => c >= 0) && have.has(K.pack(...q))) near++; }
    v.set([...w, ...n, 1 - 0.1 * Math.max(0, near - 1)], 7 * i);
  });
  const vao = gl.createVertexArray(), buf = gl.createBuffer(), ib = gl.createBuffer(); gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); gl.bindVertexArray(null);
  return { vao, n: idx.length, free() { gl.deleteVertexArray(vao); gl.deleteBuffer(buf); gl.deleteBuffer(ib); } };
}

// ---------------------------------------------------------------- the puzzle on the bench
// A state says where each piece is. `clusters` are pieces still together; `home` is where a
// cluster is drawn. States pile up in `past`, so every move can be stepped back.
const S = { puzzle: null, fit: null, answer: null, result: null, past: [], now: 0, meshes: [], shown: [], glow: [], pick: -1, playing: false, solutionFrom: -1, freed: false };
const view = { turn: -0.62, tilt: 0.5, zoom: 1, dist: 30, cam: null, eye: null };
const state = () => S.past[S.now];

function boxOf(pieces, at) { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const p of pieces) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], S.boxes[p].lo[a] + at[p][a]); hi[a] = Math.max(hi[a], S.boxes[p].hi[a] + 1 + at[p][a]); } return { lo, hi, mid: lo.map((v, a) => (v + hi[a]) / 2) }; }
// Free places in a ring round the middle.
function slot(taken) { const n = Math.max(3, S.fit.length - 1), k = [...Array(n + 1).keys()].find((i) => !taken.includes(i)), t = Math.PI * (0.25 + 2 * k / n) - 0.3; return { k, at: [Math.cos(t) * S.size * 1.75, Math.sin(t) * S.size * 1.75, 0] }; }
const places = (s) => s.at.map((d, p) => { const c = s.clusters.find((x) => x.pieces.includes(p)); return add(d, c.shift); });

function show(puzzle, fit, answer, result) {
  S.meshes.forEach((m) => m.free());
  Object.assign(S, { puzzle, fit, answer, result, meshes: fit.map(mesh), contacts: new K.Contacts(fit), boxes: fit.map(K.bounds), glow: fit.map(() => 0), pick: -1, playing: false, solutionFrom: -1, freed: false, tween: null, queue: [] });
  const all = K.bounds(fit.flat()); S.size = Math.max(...all.size);
  S.grain = fit.map((c) => { const z = K.bounds(c).size; return z.indexOf(Math.max(...z)); });
  const at = fit.map(() => [0, 0, 0]), pieces = fit.map((_, i) => i);
  S.past = [{ at, clusters: [{ pieces, shift: mul(boxOf(pieces, at).mid, -1), slot: -1 }], how: null }]; S.now = 0; S.shown = places(S.past[0]);
  view.zoom = 1; view.dist = goodDistance(); card(); refresh();
}

// The state after a move, and the moment before the freed pieces are put aside.
function after(s, m) {
  const c = s.clusters.find((x) => x.pieces.includes(m.pieces[0])), move = { ...m, group: c.pieces }, d = m.steps || K.clearance(S.boxes, s.at, move) + 1, at = s.at.map((p) => p.slice());
  for (const p of m.pieces) at[p][m.axis] += m.sign * d;
  const next = { at, clusters: s.clusters, how: { ...move }, via: null };
  if (!m.steps) split(next, c, m.pieces);
  return next;
}
function split(s, c, gone) {
  s.via = places(s);
  let a = gone, b = c.pieces.filter((p) => !gone.includes(p)); if (a.length > b.length) [a, b] = [b, a];
  const spot = slot(s.clusters.map((x) => x.slot)), home = c.slot < 0 ? [0, 0, 0] : add(boxOf(c.pieces, s.at).mid, c.shift), keep = c.slot < 0 ? home : add(boxOf(b, s.at).mid, c.shift);
  s.clusters = s.clusters.filter((x) => x !== c).concat([{ pieces: b, shift: sub(keep, boxOf(b, s.at).mid), slot: c.slot }, { pieces: a, shift: sub(spot.at, boxOf(a, s.at).mid), slot: spot.k }]);
}
const apart = (s) => s.clusters.every((c) => c.pieces.length === 1);

// ---- movement on screen
function go(to, ms) {
  // rapid presses jump the queue rather than pile up
  const s = state(), forward = to === S.now + 1; S.now = to; const t = state(), end = places(t); S.queue = [];
  if (forward && t.via) S.queue.push([t.via, ms], [end, ms * 0.8]); else if (!forward && s.via && to === S.past.indexOf(s) - 1) S.queue.push([s.via, ms * 0.6], [end, ms * 0.8]); else S.queue.push([end, ms]);
  S.tween = null; if (still) { S.shown = end; S.queue = []; }
  refresh();
}
function push(next, ms, merge) { S.past.length = S.now + 1; if (S.solutionFrom > S.now) S.solutionFrom = -1; if (merge) { S.past.pop(); S.now--; } S.past.push(next); go(S.now + 1, ms); }

function animate(dt) {
  if (!S.tween && S.queue && S.queue.length) { const [to, ms] = S.queue.shift(); S.tween = { from: S.shown.map((p) => p.slice()), to, t: 0, ms: Math.max(1, ms) }; }
  if (S.tween) { const w = S.tween; w.t = Math.min(1, w.t + dt / w.ms); const e = w.ms < 130 ? w.t : w.t * w.t * (3 - 2 * w.t); S.shown = w.from.map((p, i) => p.map((v, a) => v + (w.to[i][a] - v) * e)); if (w.t >= 1) S.tween = null; } else if (S.playing && !S.queue.length) { if (S.now + 1 < S.past.length) { S.wait = (S.wait || 0) + dt; if (S.wait > 260) { S.wait = 0; go(S.now + 1, 520); } } else { S.playing = false; refresh(); } }
  S.glow = S.glow.map((g) => Math.max(0, g - dt / 900));
  const d = goodDistance(); view.dist += (d - view.dist) * (still ? 1 : 1 - Math.exp(-dt / 220));
}
function area() { const w = canvas.clientWidth, h = canvas.clientHeight; if (innerWidth <= 900) return { x: 0, y: 0, w, h }; return { x: 304, y: 0, w: Math.max(200, w - 304 - 272), h: h - 110 }; }
function goodDistance() { if (!S.fit) return 30; const r = S.past[S.now].clusters.length > 1 ? S.size * 2.35 : S.size * 1.12, a = area(), f = Math.min(a.w, a.h) / canvas.clientHeight; return r / Math.max(0.15, f) / 0.3 * view.zoom; }

let last = 0, dirty = true;
function frame(t) {
  const dt = Math.min(60, t - last); last = t; animate(dt);
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; dirty = true; }
  const key = [view.turn, view.tilt, view.dist, S.shown.join(), S.glow.join(), S.pick].join('|');
  if (S.fit && W && H && (dirty || key !== frame.key)) { frame.key = key; dirty = false; draw(W, H); }
  requestAnimationFrame(frame);
}
function camera() {
  const w = canvas.clientWidth, h = canvas.clientHeight, a = area(), ct = Math.cos(view.tilt), eye = mul([Math.sin(view.turn) * ct * -1, -Math.cos(view.turn) * ct, Math.sin(view.tilt)], view.dist), f = 1 / 0.3, near = Math.max(0.5, view.dist * 0.2), far = view.dist * 3;
  const cx = (a.x + a.w / 2) / w * 2 - 1, cy = 1 - (a.y + a.h / 2) / h * 2;
  view.cam = times(new Float32Array([f * h / w, 0, 0, 0, 0, f, 0, 0, -cx, -cy, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]), look(eye, [0, 0, 0], [0, 0, 1])); view.eye = eye; view.mid = [(cx + 1) / 2, (cy + 1) / 2];
}
const LIGHT = unit([-0.42, -0.5, 0.95]);
function draw(W, H) {
  camera();
  const r = S.size * 2.8, lm = look(mul(LIGHT, r * 2), [0, 0, 0], [0, 1, 0]), sun = times(new Float32Array([1 / r, 0, 0, 0, 0, 1 / r, 0, 0, 0, 0, -1 / (r * 1.6), 0, 0, 0, -1.25, 1]), lm);
  gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuffer); gl.viewport(0, 0, SM, SM); gl.clear(gl.DEPTH_BUFFER_BIT); gl.useProgram(shadowShader.p); gl.uniformMatrix4fv(shadowShader.u.sun, false, sun);
  const each = (u) => S.meshes.forEach((m, i) => { if (S.pick >= 0 && S.pick !== i) return; gl.uniform3fv(u.shift, S.shown[i]); if (u.colour) { gl.uniform3fv(u.colour, rgb(K.wood(i))); gl.uniform1i(u.grain, S.grain[i]); gl.uniform1f(u.seed, (i * 0.618) % 1 * 3); gl.uniform1f(u.glow, S.glow[i]); } gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0); });
  each(shadowShader.u);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT);
  gl.useProgram(backShader.p); gl.uniform2fv(backShader.u.mid, view.mid); gl.uniform1f(backShader.u.aspect, W / H); gl.bindVertexArray(null); gl.disable(gl.CULL_FACE); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.enable(gl.CULL_FACE);
  gl.useProgram(woodShader.p); const u = woodShader.u; gl.uniformMatrix4fv(u.cam, false, view.cam); gl.uniformMatrix4fv(u.sun, false, sun); gl.uniform3fv(u.eye, view.eye); gl.uniform3fv(u.light, LIGHT); gl.bindTexture(gl.TEXTURE_2D, shadow); gl.uniform1i(u.depth, 0); each(u);
}

// ---------------------------------------------------------------- pulling pieces by hand
const toScreen = (p) => { const [x, y] = onto(view.cam, p); return [(x + 1) / 2 * canvas.clientWidth, (1 - y) / 2 * canvas.clientHeight]; };
// Which cube is under the pointer?
function under(x, y) {
  if (!S.fit || !view.cam) return null;
  const w = canvas.clientWidth, h = canvas.clientHeight, a = area(), f = unit(mul(view.eye, -1)), s = unit(cross(f, [0, 0, 1])), u = cross(s, f), sx = (x - (a.x + a.w / 2)) / h * 2 * 0.3, sy = -(y - (a.y + a.h / 2)) / h * 2 * 0.3, d = add(f, add(mul(s, sx), mul(u, sy))); let best = null, near = Infinity;
  S.fit.forEach((cells, p) => {
    if (S.pick >= 0 && S.pick !== p) return;
    for (const k of cells) { const c = add(K.unpack(k), S.shown[p]); let t0 = 0, t1 = Infinity; for (let i = 0; i < 3 && t0 <= t1; i++) { let lo = (c[i] - view.eye[i]) / d[i], hi = (c[i] + 1 - view.eye[i]) / d[i]; if (lo > hi) [lo, hi] = [hi, lo]; t0 = Math.max(t0, lo); t1 = Math.min(t1, hi); } if (t0 <= t1 && t0 < near) { near = t0; best = { p, at: add(view.eye, mul(d, t0)) }; } }
  });
  return best;
}
// One step of a piece. It pushes along whatever is in its way. If that is everything, it is stuck.
// With `eager`, a piece whose way out is open all along leaves by itself.
function step(p, axis, sign, merge, eager) {
  const s = state(), c = s.clusters.find((x) => x.pieces.includes(p)); if (c.pieces.length === 1) return 'alone';
  const gap = (i, j) => { const [a, b] = sign > 0 ? [i, j] : [j, i]; return S.contacts.get(a, b, ...sub(s.at[b], s.at[a]))[axis]; }, set = [p];
  for (const i of set) for (const j of c.pieces) if (!set.includes(j) && gap(i, j) === 0) set.push(j);
  if (set.length === c.pieces.length) { const by = c.pieces.filter((j) => j !== p && gap(p, j) === 0); return { by: by.length ? by : c.pieces.filter((j) => j !== p) }; }
  const next = { at: s.at.map((q) => q.slice()), clusters: s.clusters, via: null, how: { pieces: set, axis, sign, steps: 1, group: c.pieces, hand: true } }; for (const i of set) next.at[i][axis] += sign;
  const rest = c.pieces.filter((j) => !set.includes(j));
  if (eager && set.every((i) => rest.every((j) => gap(i, j) === K.FAR))) { const d = K.clearance(S.boxes, s.at, next.how) + 1; for (const i of set) next.at[i][axis] += sign * (d - 1); }
  const a = boxOf(set, next.at), b = boxOf(rest, next.at), clear = [0, 1, 2].some((i) => a.lo[i] >= b.hi[i] || b.lo[i] >= a.hi[i]);
  if (clear) { split(next, c, set); next.how.steps = 0; } else if (merge) next.how.steps = s.how.steps + 1;
  push(next, clear ? 260 : 90, merge);
  return clear ? 'out' : 'moved';
}
const drag = { on: null };
const touches = new Map();
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true }); touches.set(e.pointerId, [e.offsetX, e.offsetY]);
  if (touches.size === 2) { const [a, b] = [...touches.values()]; drag.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: view.zoom }; drag.on = null; return; }
  const hit = e.button === 0 && !e.shiftKey ? under(e.offsetX, e.offsetY) : null; S.playing = false;
  drag.on = hit ? { p: hit.p, x: e.offsetX, y: e.offsetY, at: hit.at, axis: -1, steps: 0, blocked: '' } : { p: -1, x: e.offsetX, y: e.offsetY };
  if (hit) S.glow[hit.p] = 0.45; canvas.classList.add('drag'); refresh();
});
canvas.addEventListener('pointermove', (e) => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, [e.offsetX, e.offsetY]);
  if (drag.pinch && touches.size === 2) { const [a, b] = [...touches.values()]; view.zoom = Math.max(0.35, Math.min(2.5, drag.pinch.zoom * drag.pinch.d / Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])))); return; }
  const d = drag.on; if (!d) { if (e.pointerType === 'mouse') canvas.classList.toggle('over', !!under(e.offsetX, e.offsetY)); return; }
  if (d.p < 0) { view.turn += (e.offsetX - d.x) * 0.008; view.tilt = Math.max(-1.35, Math.min(1.35, view.tilt + (e.offsetY - d.y) * 0.008)); d.x = e.offsetX; d.y = e.offsetY; return; }
  for (let n = 0; n < 12; n++) {
    const dx = e.offsetX - d.x, dy = e.offsetY - d.y, len = Math.hypot(dx, dy); if (len < 9) return;
    const o = toScreen(d.at), way = [0, 1, 2].map((a) => { const q = d.at.slice(); q[a] += 1; const t = toScreen(q); return [t[0] - o[0], t[1] - o[1]]; });
    let best = d.axis, score = 0; way.forEach(([x, y], a) => { const l = Math.hypot(x, y), c = Math.abs(dx * x + dy * y) / (l * len) * Math.min(1, l / 12); if (c > score + (a === d.axis ? -0.12 : 0)) { score = c; best = a; } });
    const [x, y] = way[best], along = (dx * x + dy * y) / (x * x + y * y); if (Math.abs(along) < 0.55) return;
    const sign = along > 0 ? 1 : -1, id = best + ',' + sign; if (d.blocked === id) return;
    const s = state(), same = d.steps > 0 && s.how && s.how.hand && s.how.steps > 0 && s.how.axis === best && s.how.sign === sign && s.how.pieces.includes(d.p);
    const was = s.how && s.how.pieces.join(), r = step(d.p, best, sign, false, same);
    if (r === 'alone') { say('That piece is already out. Use Back to put it in again.'); d.blocked = id; return; }
    if (r.by) { d.blocked = id; for (const j of r.by) S.glow[j] = 1; say(`Piece ${label(d.p)} is held there by ${K.list(r.by.map(label))}.`); return; }
    // steps that carry on in one line are one move
    if (same && r === 'moved' && state().how.pieces.join() === was) { const t = S.past.pop(), p = S.past.pop(); t.how.steps = p.how.steps + 1; S.past.push(t); S.now--; }
    if (same && r === 'out' && state().how.pieces.join() === was) { const t = S.past.pop(); S.past.pop(); S.past.push(t); S.now--; refresh(true); }
    d.steps++; d.axis = best; d.blocked = ''; d.x += x * sign; d.y += y * sign; d.at[best] += sign; S.playing = false;
    if (r === 'out') { drag.on = null; canvas.classList.remove('drag'); freed(); refresh(true); return; }
    refresh(true); say(K.moveText(state().how, labels()));
  }
});
const lift = (e) => { touches.delete(e.pointerId); if (touches.size < 2) drag.pinch = null; if (!touches.size) { drag.on = null; canvas.classList.remove('drag'); } };
canvas.addEventListener('pointerup', lift); canvas.addEventListener('pointercancel', lift);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); view.zoom = Math.max(0.35, Math.min(2.5, view.zoom * Math.exp(e.deltaY * 0.0012))); }, { passive: false });
canvas.addEventListener('keydown', (e) => { const k = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[e.key]; if (k) { view.turn += k[0]; view.tilt = Math.max(-1.35, Math.min(1.35, view.tilt + k[1])); e.preventDefault(); } });

function freed() {
  if (S.freed) { say(apart(state()) ? 'All apart. Step back to put it together.' : 'Out it comes.'); return; }
  const first = S.past.findIndex((s) => s.how && !s.how.steps), helped = S.solutionFrom >= 0 || S.hinted, level = S.answer.levels[0]; S.freed = true;
  say(helped ? 'The first piece is out.' : `The first piece is out in ${K.plural(first, 'move')}. ${first <= level ? 'It cannot be done in fewer.' : `It can be done in ${level}.`}`);
}

// ---------------------------------------------------------------- words and buttons
const label = (p) => S.puzzle.pieces[p].label, labels = () => S.puzzle.pieces.map((p) => p.label);
function say(t) { $('say').textContent = t; }
function refresh(quiet) {
  const s = state(), n = S.past.length - 1; if (!s) return;
  $('scrub').max = Math.max(1, n); $('scrub').value = S.now; $('scrub').disabled = !n; $('back').disabled = $('reset').disabled = S.now === 0; $('next').disabled = S.now >= n;
  const done = apart(s); $('hint').disabled = done; $('play').textContent = S.playing ? 'Pause' : S.solutionFrom >= 0 && S.now < n ? 'Play' : 'Show solution'; $('play').disabled = done;
  if (!quiet) { const h = s.how; say(S.fit.length < 2 ? 'One piece: nothing to take apart.' : done ? 'All apart. Step back to put it together.' : h ? `${S.now}. ${K.moveText(h, labels())}` : 'Drag a piece to slide it. Drag the background to look around.'); }
  document.querySelectorAll('#pieces button').forEach((b, i) => { const c = s.clusters.find((x) => x.pieces.includes(i)); b.classList.toggle('out-now', c.pieces.length === 1 && S.fit.length > 1); b.setAttribute('aria-pressed', S.pick === i); });
}
// The rest of the solution, from wherever the pieces are now.
function plan() {
  let s = state(); const out = [];
  for (const c of s.clusters) { if (c.pieces.length < 2) continue; const r = K.takeApart(c.pieces.map((p) => S.fit[p]), { start: c.pieces.flatMap((p) => s.at[p]), maxStates: 150000 }); if (r.status !== 'apart') return null; for (const m of r.moves) out.push({ ...m, pieces: m.pieces.map((i) => c.pieces[i]), group: m.group.map((i) => c.pieces[i]) }); }
  return out;
}
$('hint').onclick = () => { S.playing = false; const m = plan(); if (!m) { say('This position is too tangled to search. Step back a little.'); return; } S.hinted = true; for (const p of m[0].pieces) S.glow[p] = 1.4; const left = m.findIndex((x) => !x.steps) + 1; refresh(); say(`${K.moveText(m[0], labels())} ${left > 1 ? `Then ${K.plural(left - 1, 'more move')} until something comes out.` : ''}`); };
$('play').onclick = () => {
  if (S.playing) { S.playing = false; refresh(); return; }
  if (!(S.solutionFrom >= 0 && S.now < S.past.length - 1)) { const m = plan(); if (!m) { say('This position is too tangled to search. Step back a little.'); return; } S.past.length = S.now + 1; S.solutionFrom = S.now; for (const x of m) S.past.push(after(S.past.at(-1), x)); }
  S.playing = true; S.wait = 200; refresh();
};
$('back').onclick = () => { S.playing = false; if (S.now) go(S.now - 1, 380); };
$('next').onclick = () => { S.playing = false; if (S.now < S.past.length - 1) go(S.now + 1, 380); };
$('scrub').oninput = () => { S.playing = false; const to = +$('scrub').value; if (to < S.past.length && to !== S.now) go(to, 220); };
$('reset').onclick = () => { S.playing = false; go(0, 420); S.past.length = 1; S.solutionFrom = -1; S.freed = S.hinted = false; refresh(); };

function card() {
  const p = S.puzzle, r = S.result, a = S.answer; $('name').textContent = p.name; let t = `${K.plural(S.fit.length, 'piece')}`;
  if (r) t += r.real === 1 && r.complete && !r.unknown ? ', one solution' : `, ${r.complete ? '' : 'at least '}${K.plural(r.real, 'solution')}`;
  if (a.levels.length) t += `\n${a.levels[0] > 1 ? `First piece out on move ${a.levels[0]}` : 'A piece comes straight out'}, ${K.plural(a.moves.length, 'move')} in all`;
  if (r && r.stuck) t += `\n${K.plural(r.stuck, 'more way')} to fit on paper, impossible in wood`;
  $('facts').textContent = t;
  const sols = r ? r.solutions : []; $('which-row').hidden = sols.length < 2; $('which').innerHTML = sols.map((s, i) => `<option value="${i}">${i + 1}: moves ${s.answer.levels.join('.')}</option>`).join(''); $('which').value = Math.max(0, sols.findIndex((s) => s.fit === S.fit));
    $('pieces').innerHTML = p.pieces.map((q, i) => `<li><button aria-pressed="false" title="Show only this piece"><i style="background:${K.wood(i)}"></i>${esc(q.label)}</button></li>`).join('');
  document.querySelectorAll('#pieces button').forEach((b, i) => { b.onclick = () => { S.pick = S.pick === i ? -1 : i; editor(); refresh(true); say(S.pick < 0 ? 'All pieces are shown.' : `Piece ${label(S.pick)} alone. Choose it again to see the rest.`); }; }); editor();
}
$('which').onchange = () => { const s = S.result.solutions[$('which').value]; show(S.puzzle, s.fit, s.answer, S.result); };

// Cutting a burr stick by hand: twelve cells and a number.
function editor() {
  const box = $('editor'), i = S.pick, ok = i >= 0 && S.puzzle.frame && S.puzzle.frame.kind === 'burr'; box.hidden = !ok; if (!ok) return;
  const n = K.numberFromStick(S.puzzle.pieces[i].cells); let v = n - 1;
  const paint = () => {
    const c = (b) => `<button class="cell" data-b="${b}" aria-pressed="${!(v >> b & 1)}" aria-label="cell ${b + 1}, ${v >> b & 1 ? 'cut away' : 'wood'}"></button>`, end = '<span class="solid"></span>', row = (a) => `<div class="row">${end}${a}${end}</div>`;
    box.style.setProperty('--c', K.wood(i)); box.innerHTML = `<p>Click cells to cut or fill. Upper half, then lower half.</p>${row([4, 5, 6, 7].map(c).join(''))}${row([0, 1, 2, 3].map(c).join(''))}<div class="gap"></div>${row(end + [10, 11].map(c).join('') + end)}${row(end + [8, 9].map(c).join('') + end)}<label>Piece number <input id="number" inputmode="numeric" value="${v + 1}"></label><button id="recut" class="main">Solve with this piece</button><p id="edit-out" class="out" role="status"></p>`;
    box.querySelectorAll('.cell').forEach((b) => { b.onclick = () => { v ^= 1 << +b.dataset.b; paint(); box.querySelector(`[data-b="${b.dataset.b}"]`).focus(); }; });
    $('number').onchange = () => { const x = Number($('number').value); if (Number.isInteger(x) && x >= 1 && x <= 4096) { v = x - 1; paint(); } else { $('edit-out').textContent = 'Piece numbers run from 1 to 4096.'; $('edit-out').classList.add('bad'); } };
    $('recut').onclick = () => {
      const cells = K.stickFromNumber(v + 1, S.puzzle.frame.length); if (!K.connected(cells)) { $('edit-out').textContent = 'That cuts the stick into loose parts.'; $('edit-out').classList.add('bad'); return; }
      const pieces = S.puzzle.pieces.map((q, j) => (j === i ? { label: /^\d+(#\d+)?$/.test(q.label) ? unique(String(K.numberFromStick(cells)), j) : q.label, cells } : q)); solve({ ...S.puzzle, name: S.puzzle.name.replace(/( \(changed\))?$/, ' (changed)'), pieces }, 'edit-out');
    };
  };
  const unique = (l, j) => { let k = 1, t = l; while (S.puzzle.pieces.some((q, m) => m !== j && q.label === t)) t = `${l}#${++k}`; return t; };
  paint();
}

// ---------------------------------------------------------------- long jobs run in a worker
let worker = null, src = null;
function work(job, on, fail) {
  stop();
  if (!src) src = URL.createObjectURL(new Blob([document.scripts[0].textContent, `
const K = globalThis.Kumiki; onmessage = ({ data: d }) => { try { if (d.kind === 'solve') postMessage({ done: K.solvePuzzle(d.puzzle, { limit: 5000, nodeLimit: 6e5 }) }); else if (d.kind === 'carve') { const c = K.carve(d.cells, d.count, { seed: d.seed, seconds: 12 }); postMessage({ done: c }); } else if (d.kind === 'stl') postMessage({ done: K.voxelise(K.readSTL(d.bytes), d.size) }); else {
  const v = new K.Inventor(d.three ? K.threeFrame() : K.sixFrame(), d), t = Date.now(); let told = 0; while (true) { const b = v.run(40), s = (Date.now() - t) / 1000; if (b) postMessage({ best: b, s, solved: v.solved }); else if (s - told > 0.5) { told = s; postMessage({ s, solved: v.solved }); } } } } catch (e) { postMessage({ error: e.message }); } };`], { type: 'text/javascript' }));
  const w = worker = new Worker(src); w.onmessage = ({ data }) => { if (w !== worker) return; if (data.error) { stop(); fail(data.error); } else { if (data.done) stop(); on(data); } }; w.onerror = (e) => { if (w === worker) { stop(); fail(e.message || 'the search crashed'); } }; w.postMessage(job);
}
function stop() { if (worker) { worker.terminate(); worker = null; } if ($('invent').dataset.on) { delete $('invent').dataset.on; $('invent').textContent = 'Start searching'; } $('solve').disabled = $('carve').disabled = false; const r = $('recut'); if (r) r.disabled = false; }
const tell = (id, t, bad) => { const o = $(id); if (!o) return; o.textContent = t; o.classList.toggle('bad', !!bad); };
const mark = (name) => document.querySelectorAll('#shelf button').forEach((b) => b.setAttribute('aria-current', b.dataset.name === name));

function solve(puzzle, out, then) {
  tell(out, 'Working…');
  work({ kind: 'solve', puzzle }, ({ done: r }) => {
    if (!r.fits) tell(out, r.complete ? `No fit: ${r.why}.` : 'No fit found in the time allowed; there may be one.', true);
    else if (!r.real) tell(out, `${K.plural(r.fits, 'way')} to fill the shape on paper, but none can be put together.`, true);
    else { mark(''); show(puzzle, r.solutions[0].fit, r.solutions[0].answer, r); $('text').value = K.printPuzzle(puzzle); tell(out, 'It is on the bench.'); if (then) then(); }
  }, (e) => tell(out, e, true));
  $('solve').disabled = true; const r = $('recut'); if (r) r.disabled = true;
}
$('solve').onclick = () => { let p; try { p = K.parsePuzzle($('text').value); } catch (e) { tell('write-out', e.message.replace(/^./, (c) => c.toUpperCase()), true); return; } solve(p, 'write-out'); };

$('invent').onclick = () => {
  if ($('invent').dataset.on) { stop(); tell('invent-out', S.found ? `Stopped. Level ${S.found.level} is on the bench.` : 'Stopped before anything was found.'); return; }
  S.found = null; tell('invent-out', 'Searching…');
  const line = (d) => tell('invent-out', `${Math.round(d.s)} s, ${K.plural(d.solved, 'design')} taken apart\n${S.found ? `Best so far: level ${S.found.level}` : 'Nothing that opens yet'}`);
  work({ kind: 'invent', three: $('kind').value === 'three', sawable: $('saw').checked, unique: $('unique').checked, seed: Math.floor(Math.random() * 1e9) }, (d) => { if (d.best) { const b = S.found = d.best; mark(''); show(b.puzzle, b.fit, b.answer, { real: b.solutions, complete: true, unknown: 0, stuck: b.looksRight - b.solutions, solutions: [] }); $('text').value = K.printPuzzle(b.puzzle); } line(d); }, (e) => tell('invent-out', e, true));
  $('invent').dataset.on = '1'; $('invent').textContent = 'Stop';
};

$('shape').innerHTML = [...Object.keys(K.SHAPES), 'letter', 'model'].map((s) => `<option value="${s}">${s === 'model' ? 'STL model…' : s === 'letter' ? 'Letter or digit…' : s[0].toUpperCase() + s.slice(1)}</option>`).join('');
const shapeRow = () => { const v = $('shape').value; $('letter-row').hidden = v !== 'letter'; $('size-row').hidden = v === 'letter'; $('file-row').hidden = v !== 'model'; if (K.SHAPES[v]) $('size').value = K.SHAPES[v].size; else if (v === 'model') $('size').value = 12; sizes(); };
const sizes = () => { $('size-out').textContent = $('size').value; $('count-out').textContent = $('count').value; };
$('shape').onchange = shapeRow; $('size').oninput = $('count').oninput = sizes; $('shape').value = 'heart'; shapeRow();
$('carve').onclick = async () => {
  const kind = $('shape').value, count = +$('count').value, size = +$('size').value, seed = Math.floor(Math.random() * 1e9);
  const cut = (cells, name) => {
    const lost = cells.lost ? ` The model has loose parts: ${K.plural(cells.lost, 'cell')} left out.` : '';
    tell('carve-out', 'Cutting…');
    work({ kind: 'carve', cells, count, seed }, ({ done: c }) => { const p = { name: `${name} in ${c.pieces.length} pieces`, goal: { required: cells, optional: [] }, frame: null, pieces: c.pieces.map((x, i) => ({ label: String.fromCharCode(65 + i), cells: x })) }; mark(''); show(p, c.pieces, c.answer, null); $('text').value = K.printPuzzle(p); tell('carve-out', `${K.plural(cells.length, 'cell')}. Find the key: it is the only piece that moves.${lost}`); }, (e) => tell('carve-out', e.replace(/^./, (x) => x.toUpperCase()), true)); $('carve').disabled = true;
  };
  try {
    if (kind === 'model') { const f = $('file').files[0]; if (!f) throw new Error('Choose an STL file first.'); const bytes = new Uint8Array(await f.arrayBuffer()); tell('carve-out', 'Reading the model…'); work({ kind: 'stl', bytes, size }, ({ done }) => cut(done, f.name.replace(/\.stl$/i, '')), (e) => tell('carve-out', e.replace(/^./, (x) => x.toUpperCase()), true)); $('carve').disabled = true; } else if (kind === 'letter') cut(K.letter($('letter').value || ' '), $('letter').value.toUpperCase()); else cut(K.shape(kind, size), kind[0].toUpperCase() + kind.slice(1));
  } catch (e) { tell('carve-out', e.message, true); }
};

const tab = (n) => { document.querySelectorAll('nav button').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === n)); document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== n; }); };
document.querySelectorAll('nav button').forEach((b) => { b.onclick = () => tab(b.dataset.tab); });
const file = (name, data, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, slug = () => S.puzzle.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'puzzle';
$('stl').onclick = () => file(slug() + '.stl', K.plateSTL(S.puzzle.pieces.map((p) => p.cells)), 'model/stl');
$('book').onclick = () => file(slug() + '-booklet.html', K.booklet(S.puzzle, S), 'text/html');
$('save').onclick = () => file(slug() + '.txt', K.printPuzzle(S.puzzle), 'text/plain');

// ---------------------------------------------------------------- the shelf
function open(text) { const p = K.parsePuzzle(text), r = K.solvePuzzle(p, { limit: 600, nodeLimit: 2e5 }); stop(); show(p, r.solutions[0].fit, r.solutions[0].answer, r); $('text').value = text; mark(p.name); }
K.SHELF.forEach(({ text, note, fit }) => {
  const p = K.parsePuzzle(text), li = document.createElement('li'), b = document.createElement('button'); b.dataset.name = p.name;
  b.innerHTML = K.picture(fit.map((c, i) => ({ points: c.map(K.unpack), colour: K.wood(i) })), { unit: 5, width: 52, label: '' }) + `<span><b>${esc(p.name)}</b><span>${esc(note)}</span></span>`;
  b.onclick = () => open(text); li.append(b); $('shelf').append(li);
});
open(K.SHELF[0].text);
addEventListener('resize', () => { dirty = true; });
globalThis.studio = { S, view, step, open, under, toScreen, state, draw: () => { dirty = true; }, busy: () => !!(S.tween || S.queue.length || S.playing) };
requestAnimationFrame(frame);
