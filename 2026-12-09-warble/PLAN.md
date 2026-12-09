# Warble — PLAN

## Concept
Warble is a from-scratch **acoustic OFDM data modem**. It turns any file into a
WAV file of audible "warbling" (1.1–7.1 kHz) and turns a recording of that sound
back into the byte-exact file — even after the audio has been through echoes,
noise, a mismatched sound-card clock, volume changes and clipping. It is the
physical layer of Wi-Fi/DSL/DAB (OFDM + pilots + convolutional code + Viterbi)
rebuilt end-to-end for sound, plus a channel simulator and measurement tools so
every claim is checkable without a speaker or microphone.

## Why it's interesting
143 prior daily builds cover compilers, SAT, codecs, physics, GCs, crypto…
but never a **digital communications PHY**: synchronisation, channel estimation,
equalisation, soft-decision decoding. These are the parts where "works on a
clean signal" and "works on a real channel" are miles apart, which makes the
adversarial-review phase meaningful: the simulator lets us attack the modem with
exactly the impairments a real room produces.

## Architecture (Go 1.24, standard library only)
```
file bytes ─► frame (header+CRC32) ─► scramble ─► conv. encode K=7 ─► puncture
   ─► interleave ─► QAM map ─► OFDM symbols (pilots, IFFT, CP, Hermitian→real)
   ─► [preamble | 2×training | header syms | payload syms] ─► WAV
WAV ─► Schmidl–Cox detect ─► x-corr refine ─► FFT ─► channel estimate (training)
   ─► per-symbol pilot tracking (phase + timing drift, window re-alignment)
   ─► equalise ─► soft LLRs ─► deinterleave ─► depuncture ─► soft Viterbi
   ─► descramble ─► CRC check ─► file bytes
```
Packages: `dsp` (FFT, WAV I/O, resampler), `fec` (conv code, Viterbi,
puncturing, interleaver, scrambler, CRC), `ofdm` (parameters, modulator,
demodulator), `modem` (framing, TX/RX pipelines, multi-frame), `channel`
(impairment simulator), `report` (HTML), `cmd/warble` (CLI).

OFDM numerology: fs = 48 kHz, N = 1024 FFT (46.875 Hz spacing), CP = 256
samples (5.3 ms echo tolerance), carriers 24..151 (128 carriers: 16 pilots +
112 data). Symbol = 1280 samples = 26.7 ms.

## Features
### Required
1. **OFDM modem core** — real-valued passband OFDM with cyclic prefix,
   comb pilots, BPSK/QPSK/16-QAM mapping, from-scratch FFT and 16-bit PCM WAV
   reader/writer. `warble send` / `warble recv` round-trip a file byte-exact.
2. **Synchronisation** — Schmidl–Cox preamble detection plus matched-filter
   refinement; finds frames at arbitrary offsets inside long recordings with
   leading/trailing noise, at any volume, and finds *multiple* frames.
3. **Channel estimation & tracking** — least-squares channel estimate from two
   training symbols, per-symbol pilot-based tracking of common phase and timing
   drift (sample-clock offset), automatic FFT-window re-alignment; survives
   multipath echoes inside the CP and ±300 ppm clock mismatch.
4. **FEC + framing** — K=7 (171,133) convolutional code with puncturing to
   rates 1/2, 2/3, 3/4, soft-decision Viterbi with LLRs weighted by per-carrier
   SNR, per-symbol block interleaver, scrambler, protected header (magic,
   profile, length, filename, CRC), CRC-32 over payload. Five named profiles.
5. **Channel simulator** — `warble sim`: AWGN at a target SNR, multipath
   echo taps, sample-rate offset (windowed-sinc resampler), gain, clipping,
   leading/trailing silence, burst noise. Deterministic (seeded).

### Stretch
6. **BER/FER sweep + HTML report** — sweep SNR × profile, measure bit- and
   frame-error rates, emit a self-contained HTML report (constellations,
   channel magnitude response, per-carrier SNR, BER waterfall curves; light+dark).
7. **Link probe & adaptive profile** — `warble probe` measures per-carrier SNR
   from a received recording and recommends the fastest profile with margin;
   `send --profile auto --snr X` picks using the same model.
8. **Multi-frame transfer** — files larger than one frame are split into
   sequenced frames (each independently CRC-checked); receiver reassembles,
   reports missing frames, and writes partial output with a gap map.

## Done criteria
Byte-exact recovery at ≥ 10 dB SNR with 3-tap multipath + 200 ppm clock skew
using the robust profile; tests for every feature; `verify.sh` green.
