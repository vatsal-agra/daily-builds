// 16-bit PCM mono WAV encode / decode (RIFF), no dependencies.

/** Encode Float32 samples in [-1, 1] into a WAV file (Uint8Array). */
export function encodeWav(samples, sampleRate = 16000) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, Math.round(x < 0 ? x * 32768 : x * 32767), true);
  }
  return new Uint8Array(buf);
}

/**
 * Decode a PCM WAV (8/16/24/32-bit int or 32-bit float, any channel count → mixed to mono).
 * Returns {samples: Float32Array, sampleRate}. Throws a descriptive Error on bad input.
 */
export function decodeWav(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.length < 12) throw new Error('not a WAV file (too short)');
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file (missing RIFF/WAVE header)');
  let off = 12, fmt = null, data = null;
  while (off + 8 <= u8.length) {
    const id = tag(off), size = v.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > u8.length) throw new Error('corrupt fmt chunk');
      fmt = { format: v.getUint16(body, true), channels: v.getUint16(body + 2, true), rate: v.getUint32(body + 4, true), bits: v.getUint16(body + 14, true) };
      if (fmt.format === 0xfffe && size >= 26) fmt.format = v.getUint16(body + 24, true);
    } else if (id === 'data') {
      data = { off: body, size: Math.min(size, u8.length - body) };
    }
    off = body + size + (size & 1);
  }
  if (!fmt) throw new Error('WAV has no fmt chunk');
  if (!data) throw new Error('WAV has no data chunk');
  const { format, channels, bits, rate } = fmt;
  if (channels < 1) throw new Error('WAV has zero channels');
  if (!(format === 1 && [8, 16, 24, 32].includes(bits)) && !(format === 3 && bits === 32)) {
    throw new Error(`unsupported WAV encoding (format ${format}, ${bits}-bit)`);
  }
  const bps = bits / 8;
  const frames = Math.floor(data.size / (bps * channels));
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let acc = 0;
    for (let c = 0; c < channels; c++) {
      const o = data.off + (i * channels + c) * bps;
      let x;
      if (format === 3) x = v.getFloat32(o, true);
      else if (bits === 8) x = (u8[o] - 128) / 128;
      else if (bits === 16) x = v.getInt16(o, true) / 32768;
      else if (bits === 24) { let t = u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16); if (t & 0x800000) t -= 0x1000000; x = t / 8388608; }
      else x = v.getInt32(o, true) / 2147483648;
      acc += x;
    }
    out[i] = acc / channels;
  }
  return { samples: out, sampleRate: rate };
}
