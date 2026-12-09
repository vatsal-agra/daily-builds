# Warble — adversarial review (Phase 3)

Method: I attacked the Phase 2 build as a hostile reviewer, using the
channel simulator and new impairments added for the purpose (steady tones,
DC offset, amplitude wobble, polarity inversion). I measured receiver
quality against theory and read the code for shortcuts. Every finding below
was **fixed**. Each has a regression test (`modem/review_test.go`,
`modem/attack_test.go`, `cmd/warble/sanitize_test.go`), and the gate run at
the end hits none of them.

Numbers are pre-FEC bit-error rate (BER) or decision-directed EVM-SNR on the
"robust" profile unless stated.

## Receiver quality (it decoded, but well below what the channel allowed)

| # | Finding | Evidence before | Fix | After |
|---|---------|-----------------|-----|-------|
| 1 | **Noisy channel estimate.** The raw least-squares estimate from two training symbols carries ½ of the noise per carrier: about 1.8 dB lost on every frame. | AWGN 10 dB: BER 5.1e-3, theory 7.8e-4 (6.5×) | LMMSE frequency-domain smoother (`ofdm/chanest.go`): Ĥ = R(R+Γ)⁻¹H_ls with a uniform delay prior over the CP window. Handles band edges correctly, unlike truncated-DFT estimators. | 1.9e-3 |
| 2 | **Header symbols wasted.** After the header passes its CRC its data is known exactly, but it was not used. | — | `FrameRx.Refine`: the 9 verified header symbols become extra training (inverse-variance combined, burst-flagged symbols skipped), and noise is re-estimated from ~18 dof instead of 2. | AWGN 10 dB: 1.0e-3 (1.3× theory); harsh multipath 3.0e-2 → 2.4e-2 |
| 3 | **Clock drift read as noise.** The two training symbols differ by drift, so their difference over-estimated noise. | Noiseless 200 ppm channel reported SNR 23 dB | Fit and remove the linear phase between known symbols before differencing (`derotate`). | Reports 91 dB |
| 4 | **Jittery tracking.** Per-symbol pilot fits were used raw, with no drift model. | 4 dB, 0 ppm: 98 window shifts per frame | α-β loop (α=0.5, β=0.05) with a drift-velocity state that predicts steady clock skew. | 8–18 shifts at 0 ppm, smooth at ±1000 ppm |
| 5 | **SNR estimate biased after refinement.** The median→mean factor assumed 2-dof samples. | Reported 7.6 dB at a true 10 dB | χ²-aware median ratio `(1−2/9k)³` for k dof. | 9.1 dB (the remaining gap is real estimation and tracking loss, i.e. effective SNR) |

## Synchronisation and interference (frames lost)

| # | Finding | Evidence before | Fix | After |
|---|---------|-----------------|-----|-------|
| 6 | **A steady in-band tone kills sync.** A tone at a multiple of 93.75 Hz makes the Schmidl–Cox metric ≈1 everywhere: one giant "region", every frame missed. Other frequencies push the metric *negative* during preambles. | 1500 Hz @0 dB: 14 false candidates, 0 frames; 1530 Hz: 0 candidates | Second, independent detector: an FFT-based full-length normalised cross-correlation against the preamble, merged with S&C candidates. S&C regions longer than 4 symbols are classed as tones. | Both detected (ρ=0.70) |
| 7 | **Tones corrupt the channel estimate.** A tone on a carrier is identical in both training symbols, so the difference test can't see it. It went straight into H, and LMMSE smeared it over the neighbouring carriers. | Frame detected, payload CRC failed | Narrowband-interference detection: a median-based noise estimate with an outlier test (incoherent tones) plus an LMMSE-residual test (coherent tones). Jammed carriers get γ→∞ (interpolated from neighbours) and noise = interference, so their LLRs become erasures. | Both tone cases decode byte-exact |
| 8 | **Inverted polarity decoded by luck.** The matched filter took the *signed* maximum, so timing landed on whatever positive sidelobe was largest. | — | \|ρ\| everywhere. | Exact timing (ρ=0.97) |
| 9 | **Timing locks onto a strong late echo.** Window placed on the echo cuts off the weak direct path (ISI). | Direct 0.35 + echo 1.0 @2 ms: EVM 8.2 dB | Timing now fits the CP window to the estimated power-delay profile (thresholded \|ρ\|²): the latest start that still captures ≥97% of path energy. | EVM 13.8 dB |
| 10 | **Hum leaks into low carriers.** The receiver FFT'd the raw recording; rectangular-window leakage from a +20 dB 50 Hz hum swamped the 1.1 kHz carriers. | EVM 4.0 dB | Demodulate the band-passed signal. | EVM 14.3 dB |
| 11 | **Bandpass transition inside the band.** The 255-tap filter's ~1 kHz transition overlapped the edge carriers, giving them a non-smooth response that the LMMSE prior can't model. They were flagged as jammed on *clean* signals. | 17–56 false "jammed" carriers on clean/quiet input | 511-tap filter with edges 8 bins outside the band, plus a −35 dB signal-relative floor in the jam test. | 0 |
| 12 | **Burst detector cried wolf.** The test summed raw pilot residuals, so one faded pilot (2-dof, heavy-tailed) dominated, and high-SNR model error exceeded the tiny noise. | ~200 "burst" symbols per frame on clean echo, clipping and quiet signals | Mean of per-pilot *normalised* residuals plus a −25 dB model floor. | 0 on clean signals; real bursts are still caught (6×30 ms → 7–10 symbols) |
| 13 | **A burst on a training symbol destroyed the frame.** The whole channel estimate came from that one corrupted pair. | Measured SNR −0.9 dB, payload CRC failed | Three-way consistency between preamble (even carriers), T1 and T2. The training symbol that disagrees with both others is dropped, and the estimate rebuilt from the clean one plus the preamble. Then #2 refines further. | Decodes; `TrainUsed` reports which symbol survived |

## Design honesty

| # | Finding | Fix |
|---|---------|-----|
| 14 | **`MinSNR` per profile was guessed.** That is placeholder data driving `--profile auto`. | Measured: `Sweep` transmits real random frames through the simulator (room preset, 100 ppm, 20 × 1 KiB per point, 0–24 dB). `MinSNR` = lowest SNR from which every point upward decoded all 20 frames. |
| 15 | **The profile ladder wasn't monotonic.** The measurement showed QPSK r3/4 ("standard", 6.3 kbps) needs **12 dB** while 16-QAM r1/2 ("fast", 8.4 kbps) needs **11 dB**: slower *and* less robust. Punctured rate 3/4 is weak on frequency-selective channels. | "standard" is now QPSK r2/3 (5.6 kbps, measured 9 dB). The ladder is 3 / 6 / 9 / 11 / 17 dB for 2.1 / 4.2 / 5.6 / 8.4 / 12.6 kbit/s; a test enforces monotonicity. |

## Correctness bugs

| # | Finding | Fix |
|---|---------|-----|
| 16 | **Wrong gap map for partial transfers.** It assumed frame size = ⌈total/count⌉, but 10000 B in 4096 B frames is not 3334 B per frame. | `Transfer.Span` is derived from the received headers (offset/seq, or len of frame 0); `MissingRanges()` is tested. |
| 17 | **TX fade attenuated real data.** The 32-sample raised-cosine fade-out was applied to the last 32 samples of the final payload symbol. | Fades now go on cyclic extensions added before the first CP and after the last body. A test checks the preamble is bit-identical and the tail is a faded cyclic copy. |
| 18 | **Data races.** The FFT twiddle cache (map) and the lazily built LMMSE correlation matrix were unsafe for concurrent decoding, which the sweep does. | Mutex on the cache; matrix built eagerly in `ofdm.New`. `go test -race` is clean. |
| 19 | **FileID collisions merged files.** Grouping used FileID+count+total only. | The name must also match. |
| 20 | **Misleading EVM.** Erased (jammed) carriers counted in EVM, so a perfectly decoded tone frame reported −3.6 dB. | Jammed carriers are excluded from EVM and the constellation plot. |

## UX

| # | Finding | Fix |
|---|---------|-----|
| 21 | `sim -gain` rejected negative values, so polarity inversion couldn't be simulated. | Any non-zero finite gain is allowed. |
| 22 | Names over 32 bytes were truncated silently. | `send` warns; truncation never splits a UTF-8 sequence. |
| 23 | `sim` couldn't produce tones, DC offset or AGC wobble. | `-tone hz:dB,…`, `-dc`, `-wobble-db/-wobble-hz`. |

## Checked and found sound (tests added)

* **Untrusted embedded file names**: `recv` already reduced the name to a
  sanitised base name (no traversal, no control characters, no leading
  dot, no overwrite without `-force`). `TestSanitizeName` now covers
  `../../etc/passwd`, backslashes, NULs, invalid UTF-8, `..` and empty names.
* Empty files, 1-byte frames (40 frames), no lead-in/tail, ±1000 ppm, DC
  offset, a 16-bit recording at gain 0.003 (≈12 LSB RMS), ±6 dB wobble,
  heavy clipping (1.5× RMS), 60 s of pure noise (0 files, 0.35 s), truncated
  recordings, two different transfers in one recording, and 44.1 kHz
  recordings. All pass (`TestAttacks`, `TestNoiseAndMultipleTransfers`).

## Known limits (documented, not bugs)

* Echoes longer than the 5.3 ms cyclic prefix cause inter-symbol
  interference. Large halls need the lower profiles.
* Beyond ~±1000 ppm, inter-carrier interference (−14 dB at the top carrier)
  dominates. Real sound cards are within ±100 ppm.
* A burst that hits the *preamble* can make a frame undetectable. Other
  frames still arrive, and `recv -partial` writes a gap map.

## Gate

A fresh run of `go test ./...` (all review, attack and unit tests) passes
with none of the issues above reproducing.
