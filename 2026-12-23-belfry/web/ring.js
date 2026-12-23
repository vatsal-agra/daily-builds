// The ringing chamber: schedules the band, animates the ropes and judges your blows.
import { SYMBOLS, rounds, formatRow } from '../src/row.js';
import { bellFrequencies, bellTone, blowTime } from '../src/bells.js';
import { StrikeJudge, advice } from '../src/striking.js';

const LEAD_IN = 4; // rows of rounds before the first change
const RATE = 22050;
const ORDINAL = (p) => ['lead', '2nds', '3rds', '4ths', '5ths', '6ths', '7ths', '8ths', '9ths', '10ths', '11ths', '12ths', '13ths', '14ths', '15ths', '16ths'][p];
const CALL_WORDS = { b: 'Bob!', s: 'Single!' };

export class RingView {
  constructor($) {
    this.$ = $;
    this.ctx = null; this.tones = new Map(); this.running = false; this.touch = null;
    $('r-go').onclick = () => (this.running ? this.stop() : this.start());
    $('r-speed').oninput = () => this.showSpeed();
    $('r-bell').onchange = () => { this.stop(); this.buildRopes(); this.draw(); this.hint(); };
    $('r-what').onchange = () => { this.stop(); this.draw(); };
    window.addEventListener('keydown', (e) => {
      if (!this.running || e.repeat || this.mine === null || e.target.matches?.('input[type=text], textarea')) return;
      if (e.code === 'Space' || e.code === 'KeyJ') { e.preventDefault(); this.pull(); }
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.stop(); });
  }

  get mine() { const v = this.$('r-bell').value; return v === '' ? null : +v; }
  get rowSeconds() { return +this.$('r-speed').value; }

  setMethod(m) {
    this.stop();
    this.method = m;
    const sel = this.$('r-bell'); const heavy = m.stage - 1;
    sel.replaceChildren(new Option('none, just listen', ''), ...rounds(m.stage).map((b) => new Option(b === 0 ? '1 (treble)' : b === heavy ? `${SYMBOLS[b]} (tenor)` : SYMBOLS[b], b)));
    sel.value = '0';
    this.$('r-speed').value = Math.min(4, Math.max(1.6, m.stage * 0.32));
    this.showSpeed();
    this.buildRopes();
    this.rows = null;
    this.$('r-score').hidden = true;
    this.hint();
  }

  setTouch(proof) {
    if (this.running) this.stop();
    this.touch = proof;
    this.$('r-what').options[1].disabled = !proof;
    if (!proof) this.$('r-what').value = 'course';
    this.draw();
  }

  showSpeed() { this.$('r-speed-out').textContent = `${this.rowSeconds.toFixed(1)} s`; if (this.running) this.stop(); }

  hint() {
    this.$('r-hint').textContent = this.mine === null
      ? 'The band rings and you listen. Choose a bell to take a rope yourself.'
      : `You have bell ${SYMBOLS[this.mine]}. Press the space bar, or tap your rope, each time it should sound. ${LEAD_IN} rows of rounds come first.`;
  }

  /** What will be rung, with the calls that go with it. */
  plan() {
    const rows = this.$('r-what').value === 'touch' && this.touch ? this.touch.rows : this.method.plainCourse();
    const calls = this.$('r-what').value === 'touch' && this.touch ? this.touch.calls : [];
    const r = rounds(this.method.stage);
    // rows[0] is rounds already, so it completes the lead-in; two more follow at the end.
    return {
      rows: [...Array.from({ length: LEAD_IN - 1 }, () => r), ...rows, ...(formatRow(rows.at(-1)) === formatRow(r) ? [r] : [])],
      calls: new Map(calls.map((c) => [c.row + LEAD_IN - 1, c.call])),
    };
  }

  async start() {
    const { $ } = this;
    const token = this.token = {};
    try {
      this.ctx ??= new AudioContext();
      await this.ctx.resume();
    } catch (e) { $('r-hint').textContent = `This browser will not play sound (${e.message}).`; return; }
    if (token !== this.token) return;
    const n = this.method.stage;
    const { rows, calls } = this.plan();
    Object.assign(this, { rows, calls, n, gap: this.rowSeconds / (n + 0.5) });
    this.buffers = bellFrequencies(n).map((f) => this.tone(f));
    this.t0 = this.ctx.currentTime + 0.8;
    this.sources = []; this.next = 0; this.strikes = rounds(n).map(() => []); this.rung = rounds(n).map(() => 0);
    this.judge = null;
    if (this.mine !== null) {
      this.judge = new StrikeJudge(rows.map((row, r) => ({ row: r, place: row.indexOf(this.mine), time: this.when(r, row.indexOf(this.mine)) })), this.gap, n);
    }
    this.running = true;
    $('r-go').textContent = 'Stand';
    $('r-score').hidden = this.judge === null;
    $('r-go').blur();
    this.timer = setInterval(() => this.schedule(), 40);
    this.schedule();
    const frame = () => { if (!this.running || token !== this.token) return; this.draw(); requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
  }

  stop() {
    this.token = null;
    if (!this.running) return;
    this.running = false;
    clearInterval(this.timer);
    const now = this.ctx.currentTime;
    for (const s of this.sources) if (s.at > now) s.node.stop();
    this.$('r-go').textContent = 'Look to!';
    this.$('r-call').textContent = '';
    this.updateScore(now);
    this.hint();
    this.draw();
  }

  tone(f) {
    if (!this.tones.has(f)) {
      const data = bellTone(f, RATE, 3);
      const b = this.ctx.createBuffer(1, data.length, RATE);
      b.copyToChannel(data, 0);
      this.tones.set(f, b);
    }
    return this.tones.get(f);
  }

  play(bell, at) {
    if (!this.master) {
      this.master = this.ctx.createGain(); this.master.gain.value = 0.3;
      const limit = this.ctx.createDynamicsCompressor();
      this.master.connect(limit).connect(this.ctx.destination);
    }
    const node = this.ctx.createBufferSource();
    node.buffer = this.buffers[bell];
    node.connect(this.master);
    node.start(Math.max(at, this.ctx.currentTime));
    this.sources.push({ node, at });
    if (this.sources.length > 200) this.sources.splice(0, 100);
  }

  when(row, place) { return this.t0 + blowTime(row, place, this.n, this.gap); }

  schedule() {
    const now = this.ctx.currentTime; const total = this.rows.length * this.n;
    while (this.next < total) {
      const r = Math.floor(this.next / this.n); const p = this.next % this.n;
      const at = this.when(r, p);
      if (at > now + 0.25) break;
      const bell = this.rows[r][p];
      if (bell !== this.mine) { this.play(bell, at); this.strikes[bell].push(at); }
      this.next += 1;
    }
    if (now > this.when(this.rows.length - 1, this.n - 1) + 1.5) this.stop();
  }

  /** You pulled your rope. */
  pull() {
    if (!this.running) return;
    const now = this.ctx.currentTime;
    this.play(this.mine, now);
    this.strikes[this.mine].push(now);
    // What you react to reached your ears a little after it was scheduled.
    this.judge.press(now - (this.ctx.outputLatency || 0));
    this.updateScore(now);
  }

  updateScore(now) {
    if (!this.judge) return;
    const s = this.judge.summary(now);
    this.$('s-score').textContent = s.score === null ? '-' : `${s.score}%`;
    this.$('s-advice').textContent = advice(s, this.gap);
    this.plot();
  }

  // ---------- drawing ----------
  buildRopes() {
    const svg = this.$('ropes'); const n = this.method.stage; const W = n * 60;
    svg.setAttribute('viewBox', `0 0 ${W} 380`);
    const stripes = Array.from({ length: 9 }, (_, i) => `<rect class="${['s1', 'wool', 's2'][i % 3]}" x="-7" y="${i * 9}" width="14" height="9"${i === 0 || i === 8 ? ' rx="4"' : ''}/>`).join('');
    svg.innerHTML = rounds(n).map((b) => {
      const me = b === this.mine;
      return `<g class="${me ? 'mine ring-me' : ''}" data-bell="${b}" transform="translate(${b * 60 + 30} 0)">
        <rect class="halo" x="-27" y="0" width="54" height="380"/><ellipse class="hole" cx="0" cy="6" rx="9" ry="3"/>
        <line class="cord" x1="0" y1="6" x2="0" y2="335"/><g class="sally" transform="translate(0 190)">${stripes}</g><text x="0" y="366">${SYMBOLS[b]}</text></g>`;
    }).join('');
    this.sallies = [...svg.querySelectorAll('.sally')];
    const mine = svg.querySelector('.ring-me');
    if (mine) mine.addEventListener('pointerdown', (e) => { e.preventDefault(); this.pull(); });
  }

  draw() {
    if (!this.method || this.$('view-ring').hidden) return;
    const now = this.running ? this.ctx.currentTime : null;
    this.sallies.forEach((s, b) => {
      // The sally goes up through the ceiling at handstroke and comes back at backstroke.
      let y = 190;
      if (now !== null) {
        const past = this.strikes[b];
        while (past.length > 1 && past[1] <= now) { past.shift(); this.rung[b] += 1; } // keep only the latest blow
        const heard = past.length && past[0] <= now;
        const k = this.rung[b] + (heard ? 1 : 0); const since = heard ? Math.min(1, (now - past[0]) / (this.rowSeconds * 0.55)) : 1;
        const e = since * since * (3 - 2 * since);
        const up = k % 2 === 1; // an odd number of blows so far: the last was a handstroke
        y = 190 - 150 * (k ? (up ? e : 1 - e) : 0);
      }
      s.setAttribute('transform', `translate(0 ${y.toFixed(1)})`);
    });
    this.drawRows(now);
    if (now !== null) {
      const r = this.rowAt(now);
      const call = [r, r + 1].map((x) => this.calls.get(x)).find(Boolean);
      const text = call ? (CALL_WORDS[call] ?? `${call}!`) : '';
      if (this.$('r-call').textContent !== text) this.$('r-call').textContent = text;
      if (this.mine !== null && r !== this.hintRow) {
        this.hintRow = r;
        const nxt = this.rows[Math.min(r + 1, this.rows.length - 1)]; const p = nxt.indexOf(this.mine);
        this.$('r-hint').textContent = p === 0 ? 'Next row: you lead.' : `Next row: ${ORDINAL(p)} place, following bell ${SYMBOLS[nxt[p - 1]]}.`;
        this.updateScore(now);
      }
    }
  }

  /** Row being rung at a moment, clamped to the plan. */
  rowAt(now) {
    const pull = this.gap * (2 * this.n + 1); const t = now - this.t0;
    if (t < 0) return 0;
    const whole = Math.floor(t / pull); const rest = t - whole * pull;
    return Math.min(this.rows.length - 1, whole * 2 + (rest >= this.gap * this.n ? 1 : 0));
  }

  canvas(id) {
    const c = this.$(id); const w = c.clientWidth; const h = c.clientHeight; const k = devicePixelRatio || 1;
    if (c.width !== Math.round(w * k) || c.height !== Math.round(h * k)) { c.width = Math.round(w * k); c.height = Math.round(h * k); }
    const g = c.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, w, h);
    const css = getComputedStyle(c);
    return { g, w, h, colour: (v) => css.getPropertyValue(v).trim() };
  }

  drawRows(now) {
    const { g, w, h, colour } = this.canvas('r-rows');
    if (!w) return;
    const rows = now === null ? this.plan().rows : this.rows;
    const n = this.method.stage; const dy = 26; const dx = Math.min(26, (w - 40) / Math.max(1, n - 1));
    const x0 = (w - dx * (n - 1)) / 2;
    let pos = 0;
    if (now !== null) { const r = this.rowAt(now); pos = r + Math.min(1, Math.max(0, (now - this.when(r, 0)) / (this.gap * n))); }
    const top = now === null ? 24 : h * 0.4 - pos * dy;
    const first = Math.max(0, Math.floor(-top / dy) - 1); const last = Math.min(rows.length - 1, Math.ceil((h - top) / dy) + 1);
    if (now !== null) { g.fillStyle = colour('--blue-soft'); g.fillRect(0, h * 0.4 - dy, w, dy); }
    g.font = `15px ${colour('--mono')}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const line = (b, c, width) => {
      g.strokeStyle = colour(c); g.lineWidth = width; g.lineJoin = 'round'; g.beginPath();
      for (let r = first; r <= last; r++) { const x = x0 + rows[r].indexOf(b) * dx; const y = top + r * dy; if (r === first) g.moveTo(x, y); else g.lineTo(x, y); }
      g.stroke();
    };
    if (this.mine !== 0) line(0, '--red', 1.5);
    if (this.mine !== null) line(this.mine, '--blue', 3.5);
    for (let r = first; r <= last; r++) {
      rows[r].forEach((b, p) => {
        const x = x0 + p * dx; const y = top + r * dy;
        if (b === this.mine) { g.fillStyle = colour('--blue'); g.beginPath(); g.arc(x, y, Math.min(11, dx / 2 + 1), 0, 7); g.fill(); g.fillStyle = colour('--on-blue'); } else g.fillStyle = b === 0 ? colour('--red') : colour('--ink');
        g.fillText(SYMBOLS[b], x, y + 1);
      });
    }
  }

  plot() {
    const { g, w, h, colour } = this.canvas('s-plot');
    const mid = h / 2; const hits = this.judge.expected.filter((e) => e.error !== null).slice(-Math.floor((w - 44) / 9));
    g.fillStyle = colour('--green-soft'); g.fillRect(0, mid - 12, w, 24);
    g.fillStyle = colour('--ink-soft'); g.font = '11px system-ui'; g.fillText('early', 2, 10); g.fillText('late', 2, h - 3);
    hits.forEach((e, i) => {
      const y = mid + Math.max(-1, Math.min(1, e.error / this.gap)) * (mid - 6);
      g.fillStyle = Math.abs(e.error) < this.gap * 0.3 ? colour('--green') : colour('--red');
      g.beginPath(); g.arc(44 + i * 9, y, 3.2, 0, 7); g.fill();
    });
  }
}
