# Warble — acoustic OFDM data modem

Status: **Phase 5 (verification) complete** — `./verify.sh` green (≈60 tests under the race detector, CLI demo through a hostile room, calibration sweep). Phase 4: All 3 stretch features shipped: SNR sweep with HTML report, link probe with profile recommendation, multi-frame transfer with partial recovery. Review: [REVIEW.md](REVIEW.md).

Warble turns any file into a WAV of audible warbling (1.1–7.1 kHz) and turns a
recording of it back into the byte-exact file. It survives echoes, noise,
sound-card clock mismatch, volume changes and resampling. It is the physical
layer of Wi-Fi/DAB (OFDM, pilots, a convolutional code with a soft Viterbi
decoder), rebuilt from scratch for sound in Go with only the standard library.

```
go build -o warble ./cmd/warble
./warble send photo.jpg tx.wav                       # file → audio
./warble sim tx.wav rx.wav -snr 12 -room room -ppm 150 -rate 44100
./warble recv -v -o out rx.wav                      # audio → file
./warble profiles
./warble probe -gen probe.wav && ./warble probe recorded_probe.wav   # pick a profile
./warble recv -report link.html rx.wav               # constellations, channel, SNR
./warble sweep -o sweep.html                         # measured FER/BER curves
```

Required features working: OFDM modem core, Schmidl–Cox + matched-filter
sync, LMMSE channel estimation + α-β pilot tracking with FFT-window
re-alignment, K=7 punctured convolutional code + soft Viterbi + framing, and
the channel simulator. See [PLAN.md](PLAN.md).
