# Warble — an acoustic OFDM data modem

Warble turns any file into a WAV of audible warbling (1.1–7.1 kHz). It turns a
recording of that sound back into the **byte-exact** file. The audio can go
through room echoes, background noise, a whistle or mains hum, a sound card
whose clock runs a few hundred ppm off, volume swings, clipping, bursts of
noise and a 44.1 kHz resample, and still decode.

It's the physical layer of Wi-Fi, DSL and digital radio, rebuilt from
scratch for sound in Go (standard library only, ~4,000 lines + ~1,200 lines
of tests):
OFDM with pilots and a cyclic prefix, Schmidl–Cox and matched-filter
synchronisation, LMMSE channel estimation, clock-drift tracking, a K=7
convolutional code with puncturing and a soft-decision Viterbi decoder.
Around that it adds a channel simulator and the instruments to prove each
claim without owning a speaker.

```
$ warble send photo.jpg tx.wav
photo.jpg: 20000 bytes → tx.wav (3 frame(s), profile robust, 40.0 s, 4002 bit/s net)
$ warble sim tx.wav rx.wav -snr 11 -room hall -ppm -180 -tone 2600:-3 -hum-db 10 -bursts 4 -rate 44100
$ warble recv -v rx.wav
  #0 @1.36s "photo.jpg" frame 1/3 robust 8000 B sync 0.59 SNR 5.7 dB ... raw BER 5.25e-02 drift 133.7 smp bursts 2 jammed 3 ok
  ...
photo.jpg: 20000 bytes → ./photo.jpg (complete, profile robust)
```

## How to run

Requires Go ≥ 1.22. Nothing else.

```bash
go build -o warble ./cmd/warble

./warble send  [-profile robust|auto] [-frame-size N] <file|-> out.wav
./warble recv  [-v] [-o dir] [-stdout] [-partial] [-json] [-report r.html] in.wav
./warble sim   in.wav out.wav [-snr dB] [-room none|room|hall|harsh] [-echo ms:gain,...]
               [-ppm N] [-gain G] [-clip L] [-tone hz:dB,...] [-hum-db D] [-dc X]
               [-bursts N -burst-ms M -burst-db D] [-wobble-db D] [-rate R] [-lead s] [-tail s]
./warble probe -gen probe.wav        # play this through your link and record it, then:
./warble probe recording.wav         # SNR, echoes, interference → recommended profile
./warble sweep [-snr 0:24:1] [-trials 10] [-room room] [-ppm 100] -o sweep.html
./warble profiles

./verify.sh                          # the full gate: vet, race tests, CLI demo, calibration sweep
```

Real-world use: `warble send` a file, play `tx.wav` from a laptop speaker,
record it on a phone (any rate ≥ 16 kHz, mono or stereo, 8/16/24/32-bit or
float WAV), and `warble recv` the recording. Start with `probe` to choose a
profile.

Sample outputs live in [`samples/`](samples/): a link report
(constellations, channel response, per-carrier SNR with the jammed carriers
marked) and a full calibration sweep.

## Features

**Required (all shipped)**
1. **OFDM modem core.** Real-valued passband OFDM: 48 kHz, 1024-point FFT
   (46.9 Hz spacing), 5.3 ms cyclic prefix, 128 carriers (112 data + 16
   pilots), BPSK / QPSK / Gray 16-QAM. From-scratch FFT, WAV codec and
   windowed-sinc resampler.
2. **Synchronisation.** Two independent detectors are merged. Schmidl–Cox
   half-symbol autocorrelation is robust to frequency-selective channels. A
   full-length FFT normalised cross-correlation is robust to steady tones,
   which saturate or cancel S&C. Timing fits the cyclic-prefix window to the
   estimated power-delay profile, so a weak direct path ahead of a strong
   echo isn't cut off. Polarity-agnostic. Finds any number of frames
   anywhere in a recording.
3. **Channel estimation & tracking.**
   * LMMSE frequency-domain smoothing with a delay-window prior.
   * A three-way consistency check (preamble / T1 / T2) that rejects a
     burst-hit training symbol.
   * Header-aided re-estimation: after the CRC passes, the 9 header symbols
     become extra training.
   * An α-β pilot loop tracking common phase, gain and clock drift, with
     automatic FFT-window re-alignment (tested to ±1000 ppm).
   * Narrowband-interference detection that turns jammed carriers into
     erasures.
   * Pilot-residual burst detection that de-weights corrupted symbols.
4. **FEC + framing.** K=7 (171,133) convolutional code punctured to 1/2,
   2/3 or 3/4, decoded by soft-decision Viterbi with LLRs weighted by
   per-carrier SNR. Whole-codeword interleaver, scrambler, a CRC-protected
   header (name, sizes, sequence, profile) and CRC-32 payloads. A corrupted
   payload is never delivered.
5. **Channel simulator.** Seeded and deterministic. AWGN at a true
   *in-band* SNR, multipath (fractional delays), clock skew, gain or
   inversion, clipping, noise bursts, tones, hum, DC offset, amplitude
   wobble, silence padding and output resampling.

**Stretch (all shipped)**

6. **Measured performance sweep + HTML report.** Real transmissions, not
   formulas. FER and post-FEC BER waterfall curves per profile, with a data
   table, light/dark themes and hover tooltips. `recv -report` renders
   per-frame constellations, channel |H|, per-carrier SNR and the resolved
   multipath delays.
7. **Link probe & adaptive profile.** `probe -gen` writes a standard probe
   signal. `probe` measures the worst-frame SNR, resolves echo delays and
   strengths (it recovers the "hall" preset's 0.7 / 1.9 / 3.3 ms taps to
   within 0.01 ms and 0.5 dB), counts jammed carriers, warns when an echo
   exceeds the CP, and recommends the fastest profile with margin.
   `send -profile auto -snr X` uses the same rule.
8. **Multi-frame transfer.** Files are split into sequenced, independently
   CRC-checked frames, and several transfers in one recording are told
   apart. `recv -partial` writes an incomplete file zero-filled, plus a
   `.gaps` map of the exact missing byte ranges.

**Profiles** (thresholds *measured* by `verify.sh`: error-free at and above,
room multipath, 100 ppm, 1 KiB frames):

| profile  | modulation | code | net bit/s | needs |
|----------|------------|------|-----------|-------|
| ultra    | BPSK       | 1/2  | 2 100     | 3 dB  |
| robust   | QPSK       | 1/2  | 4 200     | 6 dB  |
| standard | QPSK       | 2/3  | 5 600     | 9 dB  |
| fast     | 16-QAM     | 1/2  | 8 400     | 11 dB |
| turbo    | 16-QAM     | 3/4  | 12 600    | 17 dB |

Receiver quality on AWGN at 10 dB: pre-FEC BER 1.0e-3 against a theoretical
optimum of 7.8e-4 (1.3×).

## Verification

`./verify.sh` builds, runs `go vet` and `gofmt`, and runs 40 test functions
under the race detector. They cover:
* FFT against a naive DFT
* the WAV formats
* the resampler
* Viterbi error correction
* Gray mapping and LLR signs
* the band-limiting of a symbol
* LMMSE gain
* the in-band SNR calibration
* one test per plan feature
* one per review finding
* 16 hostile-channel attacks
* CLI end-to-end and error paths
* HTML escaping

It then pushes 20 kB through a hostile simulated room via the real CLI and
checks the output byte-for-byte, runs the probe, and runs a calibration
sweep that fails if any profile misses its advertised threshold by more than
1 dB.

## Why this, today

143 earlier daily builds covered compilers, SAT solvers, codecs, physics,
garbage collectors and crypto, but never a **digital-communications
physical layer**. It's the field where "works on a clean signal" and "works
on a real channel" are furthest apart. That made the adversarial review
real work instead of a formality: the simulator let me attack my own modem
with exactly what a room does to sound. Seven of the 23 findings were frame
losses on impairments a cheap laptop speaker produces (a whistle at the
wrong frequency, a strong reflection, a click on the training symbol), and
two of my own design choices failed under measurement. See
[REVIEW.md](REVIEW.md).

## Where a human could take this next

* **Real acoustic trials.** Play `probe.wav` across rooms, phones and
  speakers and fit `MinSNR` to those numbers rather than the simulator's.
  Add a `-room` preset sampled from a measured impulse response.
* **Live streaming.** Capture from a microphone (PortAudio or WebAudio) and
  decode incrementally. Detection and demodulation already work frame by
  frame.
* **A browser build.** Compile the core to WebAssembly for phone-to-phone
  transfer with no install.
* **Stronger codes.** An LDPC or polar code would gain ~2–3 dB over K=7
  Viterbi. Adaptive bit-loading per carrier (the per-carrier SNR is already
  measured) would gain more on notchy rooms.
* **Longer echoes.** A selectable long-CP numerology for halls, or
  frequency-domain equalisation with ISI cancellation.
* **A return channel.** A two-way link could ACK frames and retransmit only
  the missing ones; the gap map already identifies them.
* **Ultrasonic mode.** Carriers at 18–22 kHz for inaudible device-to-device
  pairing, if the hardware allows.

## Layout

```
dsp/       FFT, WAV reader/writer, windowed-sinc resampler
fec/       convolutional code, puncturing, soft Viterbi, interleaver, scrambler
ofdm/      numerology, symbols, preamble/training, dual detector, LMMSE, tracking
modem/     framing, header, TX/RX pipelines, multi-frame, sweep, probe
channel/   impairment simulator
report/    self-contained HTML/SVG reports
cmd/warble CLI
```
