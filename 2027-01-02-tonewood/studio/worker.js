// Runs inside each worker: one request, one answer.
if (typeof document === 'undefined') {
  const T = Tonewood; let job = null, last = null;
  const plain = ({ take, ...a }) => ({ ...a, words: T.say(a) });
  const ops = {
    design: (notes, o, planks) => T.designInstrument(notes, o, planks),
    refine: (b, s, mat) => T.refineBar(b, s, mat),
    hearPlank: (wav, size, key) => { const h = T.hearPlank(wav, size, key); return { heard: h, cal: T.calibrate(size, h.picked.map((p) => p && p.f), key) }; },
    hearBar: (wav, bar, mat, ends) => { const h = T.hearBar(wav, bar, mat, 0.0005); return { heard: h, advice: plain(T.advise(bar, mat, h.picked.map((p) => p && p.f), { taken: ends ? T.endsAt(bar, ends) : undefined })) }; },
    practice: (plan, s, seed) => { const d = T.dice(seed), truth = T.strangeWood(s.material, d), { cal } = T.measureStrange(plan, s.material, truth, d), mat = T.material(s.material, cal), slopes = plan.holes.map((o) => o.slope); const bar = T.refineBar({ ...plan, near: undefined, ...T.makeBar(plan.note, s, mat, { b: plan.b, slopes, start: plan }) }, s, mat); job = { bar, mat, first: true, p: T.practice(bar, mat, truth, d) }; return { bar, cal }; },
    tap: () => { const { bar, mat, p } = job, t = p.tap(), h = T.hearBar({ samples: t.samples, rate: 44100 }, bar, mat, job.first ? Math.max(0, p.leave) : 0); job.first = false; last = T.advise(bar, mat, h.picked.map((q) => q && q.f), { taken: p.taken }); return { samples: Float32Array.from(t.samples), heard: h, advice: plain(last) }; },
    sand: () => { job.p.sand(last); return true; },
    files: (inst, mat) => T.zip(T.allFiles(inst, mat)),
    perform: (inst, mats, text, how) => { const r = T.perform(inst, mats, text, how); return { samples: Float32Array.from(r.samples), moved: r.moved }; },
  };
  onmessage = ({ data: { id, op, args } }) => { try { const value = ops[op](...args); postMessage({ id, value }, value && value.samples ? [value.samples.buffer] : []); } catch (e) { postMessage({ id, error: e.message }); } };
}
