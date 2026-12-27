let wasm, bytes;
async function boot() { wasm = (await WebAssembly.instantiate(bytes)).instance.exports; }
onmessage = async ({ data }) => {
  if (data.wasm) { bytes = data.wasm; await boot(); return; }
  if (!wasm) await boot();
  const { id, text, rgb } = data;
  try {
    const t = new TextEncoder().encode(text), n = rgb ? rgb.length : 0;
    const at = wasm.take(t.length + n);
    new Uint8Array(wasm.memory.buffer, at, t.length).set(t);
    if (n) new Uint8Array(wasm.memory.buffer, at + t.length, n).set(rgb);
    const p = wasm.run(t.length);
    const out = new Uint8Array(wasm.memory.buffer, p, wasm.size());
    const ok = out[0] === 1, body = out.slice(1);
    const raw = ok && text.startsWith('picture');
    postMessage({ id, ok, out: raw ? body : new TextDecoder().decode(body) }, raw ? [body.buffer] : []);
  } catch (e) {
    wasm = null; // A crash leaves its memory unusable: start afresh next time.
    postMessage({ id, ok: false, out: 'the engine stopped on this lens (' + e.message + ')' });
  }
};
