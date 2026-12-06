# How Pulsedrop works

This is the engineering write-up. There is an illustrated version, with interactive figures drawn from measured data and scores against human annotations: **[How Pulsedrop hears a song](https://junnnnnw00.github.io/pulsedrop/how/)** ([한국어](https://junnnnnw00.github.io/pulsedrop/ko/how/)).

```mermaid
flowchart LR
  subgraph src["Sound"]
    S1["System audio<br/>Core Audio tap · WASAPI loopback<br/>or getDisplayMedia"]
    S2["Mic · interface · BlackHole"]
    S3["Files + playlist"]
  end
  S1 --> P
  S2 --> P
  S3 --> P
  P["PCM blocks<br/>AudioWorklet, or a Tauri IPC channel"] --> F["Features<br/>FFT 2048 / hop 512<br/>log flux · bands · chroma"]
  F --> M["MusicAnalyzer<br/>bass/mid/treb · tempo · PLL beat clock<br/>meter · bar lines · drops · sections that return"]
  M --> D["Director<br/>preset profiles × music<br/>Gumbel sampling"]
  M --> E["Engine<br/>butterchurn (WebGL2)<br/>+ beat FX"]
  D -- "compile next preset<br/>in the background" --> E
  E --> C[("canvas")]
  C --> X["Exporter<br/>WebCodecs → MP4"]
```

### Listening

Audio arrives as PCM blocks, either from an `AudioWorklet` or, in the desktop app, from Rust over a Tauri IPC channel (interleaved `f32`, 1,024 frames, about 21 ms per block). Analysis runs on a fixed hop, independent of the frame rate: 2,048-point FFT, 512-sample hop (10.7 ms at 48 kHz).

From each hop: log-compressed spectral flux with a SuperFlux-style max filter (vibrato doesn't fire onsets), separate low/mid/high flux, a magnitude-weighted centroid, 12 log bands for the LCD spectrum and a 12-bin chroma vector. Milkdrop's `bass/mid/treb` and their `_att` versions are rebuilt on Milkdrop's scale, so presets react the way they did in 2007. The *enhanced* mode sharpens them with onset envelopes.

### Finding the beat

**Who hears the beat.** By default a learned model does. *Beat This! Live* (Juhász, Widmer, Schlüter, ISMIR 2026) is a 2.1 M-parameter causal transformer: a 128-band log-mel frame goes in every 20 ms, a beat and a downbeat activation come out, and its memory (the tails of its causal convolutions and a 256-frame window of attention keys and values) is carried from call to call as explicit tensors. `scripts/beat-this-live/` re-implements the published model as a one-frame step function, checks it against the full-sequence forward pass (difference ≈ 2e-5) and exports it to ONNX; `logmel.ts` reproduces the authors' mel front end to within 3e-4. Inference takes about 8 ms per frame on one WebAssembly thread, in a worker.

What the networks give is used as *evidence*, not as the answer:

- The beat activation replaces spectral flux as the input of the tempo estimator and the PLL. The raw peaks of a small model skip beats and switch between half and double time mid-song; a clock regularises that and can predict ahead.
- The downbeat activation is the strongest of several votes for the bar line and one of the inputs to the meter estimate, next to the accent pattern and the harmony.
- When there is no steady tempo to lock to (rubato, free time), the visuals pulse directly on the activation.
- For video export, *Beat This!* (small) runs over the whole file first and its activations go through the same steps with the dynamic-programming beat tracker.

If the model files are missing (the single `Pulsedrop.html` opened from disk) or the machine cannot keep up, the built-in signal-processing front end below takes over. OPTIONS › Beat response switches between the two.

On the 8 real tracks evaluated so far, agreement of live beats with an offline reference (Beat This! on the whole file, F-measure at ±70 ms after 12 s) rose from 0.63 to 0.78 with the model driving, and downbeats from 0.42 to 0.63. The reference is itself a model from the same family, so read that as "closer to what the big picture says", not as accuracy against human annotation. Against human annotation (120 GTZAN clips in ten genres, whole-song analysis), the beat F-measure at ±70 ms is 85% and 91% of clips get the right number of beats per bar; `scripts/eval-real.ts` reproduces it.

**The built-in front end and the clock:**

- **Tempo.** Autocorrelation of a Gaussian-smoothed onset function, with harmonic support (`ac[lag] + ½·ac[2·lag] + ¼·ac[lag/2]`) and a log-Gaussian tempo prior. Smoothing before autocorrelation fixed a nasty half-tempo lock caused by integer-lag quantization.
- **Phase.** A comb filter picks the phase, and a PLL beat clock runs from there. The clock compensates for the analysis window's delay (−1,024/sr), so `beatPhase` describes *now*, not 23 ms ago.
- **Tempo level.** A slow pulse whose halfway points are hit about as hard as the pulse is really a beat at twice the rate (a 150 BPM waltz, 136 BPM drum'n'bass), so the tracker moves up a level.
- **Meter.** Music repeats bar by bar. On a grid of half-pulses, `meter.ts` measures how much the accent pattern (onsets, low end, high end) and the harmony (chroma, and where it changes) resemble themselves at every lag, then asks which bar length explains the peaks: 3 to 14 half-pulses, so both 7/4 and 7/8 are candidates. A two- or four-bar chord loop must not pass for one long bar, so a longer bar only wins when the shorter one's multiples are not rhythmic peaks.
- **Bar line and grouping.** The bar starts where harmony changes and the low end hits. In asymmetric meters the accent profile picks the grouping (2+2+3 vs 3+2+2), and those group starts are the beats the visuals pulse on. With an odd number of half-pulses per bar there is no steady pulse at the beat level, so the PLL locks to the faster unit instead.
- **Sections.** Every bar gets a fingerprint (loudness, brightness, low-end share, onset density, 12-band spectral shape, chroma). A boundary is where the four or eight bars after a bar line differ from those before it by more than this track's own bar-to-bar variation. Live, the same test runs two bars behind, and two bars into each new section its fingerprint is compared with the sections heard so far.
- **Drops.** A fast path watches a bass peak envelope against a 0.2 s delay line. On test music it flags the drop 20 ms after the true onset. Slower novelty, break and section events come from longer windows.
- **Offline (export).** Ellis-style dynamic-programming beat tracking over the whole song, an octave vote to settle 70 vs 140, then the same meter and section analysis with the whole track in view: a meter per section, sections labeled by what repeats, and a guess at verse / chorus / bridge / break from repetition and energy.

`npm test` synthesizes music with known answers and scores both the live and the offline analyzers.

Beat timing (4/4):

| Track | Live BPM | Live beat error (median) | Live downbeats |
|---|---|---|---|
| 128 house | 127.8 | 4 ms | 100% |
| 128 house, drop at 24 s | 127.8 | 2 ms | 100%, drop flagged at 24.30 s (true 24.28 s) |
| 92 hip-hop, swing | 92.0 | 6 ms | 100% |
| 70 slow | 70.1 | 11 ms | 100% |
| 140 trap | 140.0 | 9 ms | 100% |
| 174 DnB | 87.0 (half) | 3 ms | 100% |

Meter (offline and live both have to name the meter and put ≥ 90% / 80% of bar lines within 70–80 ms):

| Written as | Result | Counted |
|---|---|---|
| 4/4 at 90 and 120 | 4/4 | 4 |
| 3/4 at 100 and 150 | 3/4 | 3 |
| 5/4 (3+2) at 140 | 5/4 | 5 |
| 7/4 at 150 | 7/4 | 7 |
| 5/8 (3+2) | 5/8 | 2 |
| 7/8 (2+2+3) and (3+2+2) | 7/8 | 3, grouped as written |
| 9/8 (2+2+2+3) | 9/8 | 4 |
| 6/8 (3+3) | 12/8, two bars read as one | 4 |
| 9/8 (3+3+3) | 9/8 | 3 |
| 12/8 | 12/8 | 4 |
| 4/4 → 7/8 → 4/4 | each section gets its meter | |

Form: `A A B A B C B B`, `A B A B C B` in 3/4 and `A B A C A B A` come back with every boundary within a bar and every repeat given the same letter.

Synthetic music is the easy case. On 22 real tracks (a waltz, ragtime, drum'n'bass, a folk song, orchestral pieces, 15 game-soundtrack cues; all CC-licensed, not in this repo) the offline tempo lands within 3% of librosa's on 19, the waltz comes out as 3/4 at 150 BPM, and once settled the live meter holds on all but one track. Known weak spots:

- **Rubato** (the orchestral Hungarian Dance): no stable pulse, so no meter worth showing.
- **Unusual meters take a while live**: about 20 to 40 s of evidence before the count changes, because a wrong 7/8 is worse than a late one.
- **Meter changes every few bars** (a lot of math rock): the live window is ~24 s, so quick alternations average out to the dominant meter. Export handles it per section, not per bar.
- **Walls of sound** (shoegaze): soft onsets mean low beat confidence; visuals then follow the actual low-end attacks and section changes instead of the predicted beat.

Check your own library:

```bash
npm run analyze -- "song.mp3" --live     # needs ffmpeg
```

```
stx_theme.wav  2:17.4  80.1 BPM  meter 4/4 (conf 1.00)  45 bars
  form: A B A B A B
   0:00.0  A verse     3 bars  4/4   energy 0.49 ##########
   0:09.8  B chorus   11 bars  4/4   energy 0.62 ############
   0:42.8  A verse     4 bars  4/4   energy 0.39 ########
   …
```

### Songs it knows

Two cases give the analyzer the whole song and not only the last few seconds.

- **Files.** A file in the playlist is analysed whole in a worker while it plays, and the next one ahead of time. The picture then follows that analysis, and a section change is announced a beat early.
- **Songs heard before (Mac app).** What plays from Spotify or Apple Music is recorded while it plays (16-bit mono, 8 minutes at most, in memory). Every 25 s the last 90 s go through the whole-song model and the live beat clock is checked against it: tempo level, on the beat or between beats, bar line, bar length. When the song ends its analysis is kept in IndexedDB under title and artist, measurements only and no audio. When the song plays again the kept analysis runs the picture. The place in the song is found by correlating the onsets of the last 8 s with the kept onset curve; the player's own position is only the starting point.

Silence inside a song (below −55 dB for 2.5 s) is a section of its own, with no beats and no bars.

### Picking scenes

Every preset was rendered headlessly (192×108, 30 warm-up frames, 60 measured frames) against a reference signal and measured for motion, luminance, saturation, detail, beat response and dominant hue. The measurements became per-preset ranks in `src/presets/profile.json`.

At each switch, the director scores every eligible preset against the current energy, brightness and percussiveness, adds Gumbel noise (sampling instead of always taking the argmax, so it doesn't loop the same ten presets), and starts compiling the winner while the current scene plays. A drop candidate stays compiled and ready. Switches come from phrase boundaries, section changes, drops (hard cut) or a timeout, and blends start on a beat. A preset that throws at runtime (a WASM trap in its equations) or fails to link is swapped out on the spot.

### The engine

[butterchurn](https://github.com/jberg/butterchurn) 3.0 beta, vendored and patched by `scripts/patch-butterchurn.mjs`:

- renders straight to the visible canvas instead of an `OffscreenCanvas` plus a 2D copy every frame
- splits `loadPreset` into prepare → ready? → commit, so shaders compile with `KHR_parallel_shader_compile` off the critical path
- deletes the WebGL programs it used to leak on every preset change
- adds a `frameHook` after the per-frame equations, where beat FX nudge `zoom`, `rot`, `warp`, `wave_a` and gamma
- adds a fixed-fps clock so export renders are deterministic

### The desktop app

[Tauri 2](https://tauri.app): the same `dist/index.html` the web uses, inside the system webview (WKWebView / WebView2), plus about 750 lines of Rust in `src-tauri/src/lib.rs`.

- **System audio**: [`capture-system-or-process-audio`](https://crates.io/crates/capture-system-or-process-audio) opens the default output (Core Audio process tap on macOS 14.2+, WASAPI loopback on Windows), follows device switches, converts to `f32` and streams over a `tauri::ipc::Channel`.
- **Now playing and control**: Apple Music and Spotify over JXA (`osascript -l JavaScript`), with a hard timeout so a stuck Apple Event can't pile up processes. `running()` is checked first, so nothing launches by itself. Every value sent to a player is checked in Rust first (a volume is 0 to 100, a Spotify link has to be a Spotify URI).
- **Window**: always on top plus visible on all workspaces, size presets, size and position remembered.
- **Files**: native open/save dialogs, recursive folder scan with natural sort, and reads limited to audio extensions.

### Export

[mediabunny](https://github.com/Vanilagy/mediabunny) on top of WebCodecs. The exporter runs a separate offscreen engine at the output resolution with the fixed-fps clock, feeds the analyzer the exact audio window for each frame, and streams to disk via the File System Access API for long songs. WebKit before macOS 26 has a `VideoEncoder` but no `AudioEncoder`, so there the audio goes into a `.mov` as PCM.
