// The room: a wall, the piece, and the light between them, in WebGL 2.
const V = { sub: (a, b) => a.map((v, i) => v - b[i]), dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit: (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); } };
function makeStage(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false }); if (!gl) return null;
  const HEAD = '#version 300 es\nprecision highp float;\n', LIGHT = 'vec3 show(vec3 c){c=max(c,0.);c=c/(1.+.18*c);return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}\n';
  const program = (vs, fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const o = gl.createShader(t); gl.shaderSource(o, HEAD + s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); } return { p, u }; };
  const wall = program('in vec2 q;uniform mat4 m;uniform vec3 O,ex,ey;uniform float size;out vec2 w;void main(){w=q*size;gl_Position=m*vec4(O+ex*w.x+ey*w.y,1.);}',
    LIGHT + `in vec2 w;uniform sampler2D lit;uniform vec2 at,half_;uniform vec3 sun;uniform float size,mm;out vec4 o;
    float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
    float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
    void main(){vec2 p=w/mm;float g=.9+.1*n(p*3.)+.06*n(p*17.)+.03*n(p*60.);vec2 t=(w-at)/half_*.5+.5;float v=0.;if(t.x>0.&&t.y>0.&&t.x<1.&&t.y<1.){v=texture(lit,t).r;v*=v;}
    float far=length(w)/size;vec3 room=vec3(.013,.015,.024)*(1.-.75*smoothstep(.05,1.,far));o=vec4(show(g*(room+sun*v*1.9)),1.);}`);
  const piece = program('in vec3 a;in vec3 n;uniform mat4 m;out vec3 P,N;void main(){P=a;N=n;gl_Position=m*vec4(a,1.);}',
    LIGHT + `in vec3 P,N;uniform vec3 eye,sun,dir;uniform float metal;out vec4 o;
    vec3 sky(vec3 d){float b=smoothstep(.55,.62,d.x*.5+d.y*.8)*smoothstep(.95,.85,d.x*.5+d.y*.8);return mix(vec3(.035,.04,.055),vec3(.20,.24,.32),smoothstep(-.6,1.,d.y))+b*vec3(.55,.6,.7);}
    void main(){vec3 n=normalize(vec3(N.xy*(N.z>.5?2.5:1.),N.z)),v=normalize(eye-P);if(dot(n,v)<0.)n=-n;float c=dot(n,v),f=.04+.96*pow(1.-c,5.);vec3 r=reflect(-v,n);vec3 s=sky(vec3(-r.x,r.y,r.z));float hot=pow(max(0.,dot(r,-dir)),120.);
    if(metal>.5){o=vec4(show(s*vec3(1.,.88,.68)*1.5+hot*sun*2.),1.);}else{vec3 t=refract(-v,n,.67);vec3 body=sky(vec3(-t.x,t.y*1.4+.25,t.z))*.8+vec3(.01,.03,.035);o=vec4(show(body*(1.-f)+s*f*2.+hot*sun),.34+.6*f+.5*min(1.,hot));}}`);
  const rays = program('in vec4 a;uniform mat4 m;out float k;void main(){k=a.w;gl_Position=m*vec4(a.xyz,1.);}', 'in float k;uniform vec3 sun;out vec4 o;void main(){o=vec4(sun*k,1.);}');
  const buf = (d, t = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); gl.bufferData(t, d, gl.DYNAMIC_DRAW); return b; };
  const quad = buf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])), body = buf(new Float32Array(6)), index = buf(new Uint32Array(3), gl.ELEMENT_ARRAY_BUFFER), lines = buf(new Float32Array(8)), tex = gl.createTexture(); let count = 0, lineCount = 0, scene = null, look = { az: 0.86, el: 0.26, zoom: 1 }, sun = [1, 0.78, 0.47], half = [1, 1], wallAt = null, size = 1;
  gl.bindTexture(gl.TEXTURE_2D, tex); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const attr = (p, n, size, stride, off) => { const l = gl.getAttribLocation(p.p, n); if (l < 0) return; gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off); };

  /** The solid, from heights on a grid. */
  function setPiece(h, nx, ny, S) {
    const k = Math.max(1, Math.round(Math.max(nx, ny) / 128)), mx = nx / k | 0, my = ny / k | 0, v = [], ix = [], sx = nx + 1, X = (i) => (i / nx - 0.5) * S.width, Y = (j) => (j / ny - 0.5) * S.height, z = (i, j) => S.base + h[j * sx + i];
    for (let b = 0; b <= my; b++) for (let a = 0; a <= mx; a++) { const i = Math.min(nx, a * k), j = Math.min(ny, b * k), i0 = Math.max(0, i - k), i1 = Math.min(nx, i + k), j0 = Math.max(0, j - k), j1 = Math.min(ny, j + k), p = (z(i1, j) - z(i0, j)) / (X(i1) - X(i0)), q = (z(i, j1) - z(i, j0)) / (Y(j1) - Y(j0)), l = Math.hypot(p, q, 1); v.push(X(i), Y(j), z(i, j), -p / l, -q / l, 1 / l); }
    for (let b = 0; b < my; b++) for (let a = 0; a < mx; a++) { const n = b * (mx + 1) + a; ix.push(n, n + 1, n + mx + 2, n, n + mx + 2, n + mx + 1); }
    const side = (pts, n) => { for (let i = 1; i < pts.length; i++) { const o = v.length / 6, [p, q] = [pts[i - 1], pts[i]]; v.push(p[0], p[1], 0, ...n, q[0], q[1], 0, ...n, q[0], q[1], q[2], ...n, p[0], p[1], p[2], ...n); ix.push(o, o + 1, o + 2, o, o + 2, o + 3); } }, row = (n, f) => Array.from({ length: n + 1 }, (_, a) => f(a));
    side(row(mx, (a) => { const i = Math.min(nx, a * k); return [X(i), Y(0), z(i, 0)]; }), [0, -1, 0]); side(row(mx, (a) => { const i = Math.min(nx, a * k); return [X(i), Y(ny), z(i, ny)]; }), [0, 1, 0]); side(row(my, (a) => { const j = Math.min(ny, a * k); return [X(0), Y(j), z(0, j)]; }), [-1, 0, 0]); side(row(my, (a) => { const j = Math.min(ny, a * k); return [X(nx), Y(j), z(nx, j)]; }), [1, 0, 0]);
    const o = v.length / 6, w = S.width / 2, e = S.height / 2; v.push(-w, -e, 0, 0, 0, -1, w, -e, 0, 0, 0, -1, w, e, 0, 0, 0, -1, -w, e, 0, 0, 0, -1); ix.push(o, o + 2, o + 1, o, o + 3, o + 2);
    gl.bindBuffer(gl.ARRAY_BUFFER, body); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(ix), gl.DYNAMIC_DRAW); count = ix.length;
  }
  /** Light on the wall (from shine), the scene it belongs to, and sample rays [x, y, z, X, Y]. */
  function setLight(S, lit, top, sample, fixedWall) {
    scene = S; wallAt = fixedWall; const d = new Uint8Array(lit.W * lit.H); for (let i = 0; i < d.length; i++) d[i] = Math.min(255, 255 * Math.sqrt(lit.seen[i] / top / 1.3));
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, lit.W, lit.H, 0, gl.RED, gl.UNSIGNED_BYTE, d); half = [lit.W / (lit.W - 1 - 2 * lit.pad) * S.picture[0] / 2, lit.H / (lit.H - 1 - 2 * lit.pad) * S.picture[1] / 2];
    const f = [], on = (X, Y) => [S.O[0] + X, S.O[1] + Y * S.up[1], S.O[2] + Y * S.up[2]], back = S.width * 0.9; for (const [x, y, z, X, Y] of sample) { const w = on(X, Y); f.push(x, y, z, 0.05, ...w, 0.018); const e = S.kind === 'mirror' ? [x, y, z] : [x, y, 0]; f.push(...e, 0.045, e[0] - S.axis[0] * back, e[1] - S.axis[1] * back, e[2] - S.axis[2] * back, 0); }
    lineCount = f.length / 4; gl.bindBuffer(gl.ARRAY_BUFFER, lines); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(f), gl.DYNAMIC_DRAW);
  }
  function draw() {
    const r = Math.min(2, devicePixelRatio || 1), W = Math.round(canvas.clientWidth * r), H = Math.round(canvas.clientHeight * r); if (!W || !H) return; if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    gl.viewport(0, 0, W, H); gl.clearColor(0.035, 0.04, 0.055, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); if (!scene || !count) return;
    const S = scene, O = wallAt || S.O, span = Math.hypot(O[0], O[1], O[2]), big = Math.max(...S.picture, S.width, S.height), aspect = W / H, mid = [O[0] * 0.5, O[1] * 0.5, O[2] * 0.5], ball = Math.hypot(span * 0.5, big * 0.6), dist = ball / Math.sin(0.36) * Math.max(1.06, 1.4 / aspect) * look.zoom, c = Math.cos(look.el);
    const eye = [mid[0] + dist * Math.sin(look.az) * c, mid[1] + dist * Math.sin(look.el), mid[2] - dist * Math.cos(look.az) * c], f = V.unit(V.sub(mid, eye)), s = V.unit(V.cross(f, [0, 1, 0])), u = V.cross(s, f), t = 1 / Math.tan(0.36), near = dist * 0.05, far = dist * 30;
    const A = [s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -V.dot(s, eye), -V.dot(u, eye), V.dot(f, eye), 1], Q = [t / aspect, 0, 0, 0, 0, t, 0, 0, aspect > 1 ? 0.2 : 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0], m = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) m[4 * i + j] += Q[4 * k + j] * A[4 * i + k];
    size = 6 * big + 2 * span; gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.useProgram(wall.p); gl.uniformMatrix4fv(wall.u.m, false, m); gl.uniform3fv(wall.u.O, O); gl.uniform3fv(wall.u.ex, [1, 0, 0]); gl.uniform3fv(wall.u.ey, S.up); gl.uniform1f(wall.u.size, size); gl.uniform1f(wall.u.mm, big / 6); gl.uniform2fv(wall.u.at, [0, V.dot(V.sub(S.O, O), S.up)]); gl.uniform2fv(wall.u.half_, half); gl.uniform3fv(wall.u.sun, sun); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad); attr(wall, 'q', 2, 0, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND); gl.depthMask(false); gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(rays.p); gl.uniformMatrix4fv(rays.u.m, false, m); gl.uniform3fv(rays.u.sun, sun); gl.bindBuffer(gl.ARRAY_BUFFER, lines); attr(rays, 'a', 4, 0, 0); gl.drawArrays(gl.LINES, 0, lineCount); gl.depthMask(true);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(piece.p); gl.uniformMatrix4fv(piece.u.m, false, m); gl.uniform3fv(piece.u.eye, eye); gl.uniform3fv(piece.u.sun, sun); gl.uniform3fv(piece.u.dir, S.axis); gl.uniform1f(piece.u.metal, S.kind === 'mirror' ? 1 : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, body); attr(piece, 'a', 3, 24, 0); attr(piece, 'n', 3, 24, 12); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index); gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
  }
  return { setPiece, setLight, draw, look };
}
