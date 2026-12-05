<p align="center"><img src="build/icon.png" width="112" alt=""></p>

<h1 align="center">Pulsedrop</h1>

<p align="center">
  <b>1,829 Milkdrop presets that lock onto the beat.</b><br>
  A Winamp-skinned music visualizer with a real beat tracker, a scene director and a song-to-video renderer.<br>
  Web, macOS and Windows. One TypeScript frontend, a small Rust backend.
</p>

<p align="center">
  <a href="https://junnnnnw00.github.io/pulsedrop/"><b>Website</b></a> ·
  <a href="https://junnnnnw00.github.io/pulsedrop/app/"><b>Open in the browser</b></a> ·
  <a href="https://github.com/junnnnnw00/pulsedrop/releases/latest"><b>Download for macOS / Windows</b></a> ·
  <a href="#hack-on-it">Hack on it</a> ·
  <a href="#한국어">한국어</a>
</p>

<p align="center">
  <a href="https://github.com/junnnnnw00/pulsedrop/releases/latest"><img alt="release" src="https://img.shields.io/github/v/release/junnnnnw00/pulsedrop?color=00e400&labelColor=29293b"></a>
  <a href="https://github.com/junnnnnw00/pulsedrop/actions"><img alt="build" src="https://img.shields.io/github/actions/workflow/status/junnnnnw00/pulsedrop/release.yml?labelColor=29293b"></a>
  <img alt="platforms" src="https://img.shields.io/badge/web%20%7C%20macOS%20%7C%20Windows-dcc67d?labelColor=29293b">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-b9b9cc?labelColor=29293b">
</p>

<p align="center"><img src="docs/screenshots/hero.jpg" alt="Pulsedrop playing 'martin - the Dome ps2' with the Winamp windowshade bar at the bottom: spectrum, scrolling title, 128 BPM"></p>

<p align="center">
  <img src="docs/screenshots/demo.gif" width="432" alt="Exported video: a quiet intro pulses on the beat, then a hard cut on the drop">
  <br><sub>Rendered by the exporter from a 128 BPM test track: the intro breathes, the drop gets a hard cut, then every kick lands.</sub>
</p>

---

## Why this exists

Milkdrop was the best music visualizer ever shipped, and it never really knew where the beat was. Presets react to `bass`, `mid` and `treb` levels, so they flinch at loud moments rather than move with the music. Preset changes come on a timer, in the middle of a phrase.

Pulsedrop keeps the presets exactly as their authors wrote them and adds a beat tracker that predicts the next beat, a director that picks scenes to match the song, and transitions that land on downbeats. It also adds a skin that looks like 2001.

## Features

- **The whole library.** Every [butterchurn](https://github.com/jberg/butterchurn) pack, merged and de-duplicated: v3 EEL presets compiled to WASM and the v2 converted set. 1,829 presets; 67 that render black or freeze are flagged and skipped.
- **Learned ears, steady clock.** Two small neural networks from JKU Linz find the beats: [Beat This! Live](https://github.com/CPJKU/beat_this_live) (causal, one 20 ms frame at a time) for anything playing live, and [Beat This!](https://github.com/CPJKU/beat_this) for whole files in video export. They run in a Web Worker on WebAssembly, about 9 MB each, no server. Their activations feed the beat clock below instead of a hand-made onset function, so the clock still predicts the next beat.
- **A beat tracker that predicts.** Onset autocorrelation with a tempo prior, comb-filter phase and a PLL beat clock that compensates for its own analysis delay. Downbeats come from chroma changes and kick evidence. Drops are caught within about 20 ms.
- **It counts in more than four.** The bar length is estimated, not assumed: 3/4, 5/4, 6/4, 7/4 and asymmetric meters such as 5/8, 7/8 (2+2+3 or 3+2+2), 9/8, 11/8. The beat LEDs show as many beats as the bar has, and a section that changes meter gets its own count.
- **It hears the form.** Sections are found bar by bar, and a section that comes back is recognized as the same one (A B A B C B). When the chorus returns, so does the scene it had.
- **Scenes that fit the song.** Every preset was rendered headlessly and measured for motion, brightness, saturation, detail, beat response and hue. The director scores presets against the music's intensity and brightness, switches on phrase and section boundaries, and hard-cuts on drops. Intensity is read from what the music is made of (how hard the drums hit, how full the spectrum is, how bright it is) and not from volume: every modern recording is mastered loud, and a quiet ballad should not get frantic scenes.
- **No hitches.** The next preset's shaders compile in the background (`KHR_parallel_shader_compile`) and are committed on the downbeat. A per-frame canvas copy and a GPU program leak in the engine are patched out, and resolution adapts to hold the frame rate.
- **Milkdrop's own audio variables, sharper.** `bass/mid/treb` keep Milkdrop's scale (≈1.0 on average), so presets behave as authored. The *beat boost* slider adds zoom, rotation and warp pulses on top; at 0% you get stock Milkdrop.
- **System audio without a share dialog.** In the desktop apps: a Core Audio process tap on macOS 14.2+, WASAPI loopback on Windows. In the browser: screen-share audio (Chrome/Edge).
- **Winamp, properly.** Windowshade bar with spectrum, scrolling title, beat LEDs and BPM. Playlist editor with folders, drag-to-reorder, shuffle/repeat and M3U. `Z X C V B` transport keys. In the Mac app: the song playing in Apple Music or Spotify, with seek, volume, shuffle and repeat for both, and for Apple Music the queue, playlists and the love button.
- **Make your own presets.** The editor (`D`) changes a preset while it runs: sliders for motion, image, waveform and borders, Milkdrop equations, and the warp and composite shaders. A mistake shows the error and leaves the picture alone. Save it to your list, or export it as a file to share.
- **Always on top, any size.** Pin the app window above everything (`A`), shrink it to a 400×225 mini player (`M`), and the bar folds into one row. On the web, `A` opens picture-in-picture.
- **Touch it.** Tap to burst, drag to pull the vortex around, pinch to zoom, twist to spin, double-tap for the next preset.
- **Song → video.** The exporter analyzes the whole track first (dynamic-programming beat tracking, downbeats, section boundaries), gives each section its own scene, and renders every frame from the audio at that exact timestamp. H.264 with AAC or Opus, 16:9 / 9:16 / 1:1, up to 4K60.
- **English and Korean.** Follows your system language; switch in OPTIONS.

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/screenshots/player.jpg" alt="Playlist editor and Milkdrop preset list over the visuals"><br><sub><b>Playlist editor and preset list.</b> Drag to reorder, search 1,829 presets by name or author.</sub></td>
<td width="50%"><img src="docs/screenshots/options.jpg" alt="OPTIONS window"><br><sub><b>OPTIONS.</b> Scene selection, transition style, beat boost, sync offset, quality, language.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshots/export.jpg" alt="VIDEO EXPORT window with a finished video"><br><sub><b>Video export.</b> 128 BPM, 2 sections, 2 scenes, 1 hard cut, H.264 + Opus.</sub></td>
<td><img src="docs/screenshots/mini.png" alt="400 by 225 mini window with a one-row bar"><br><sub><b>Mini mode.</b> Small windows get a one-row bar. Pin it over your editor and keep working.</sub></td>
</tr>
</table>

<p align="center"><img src="docs/screenshots/presets.jpg" alt="Twelve Milkdrop presets: drugsincombat, LuxXx, flexi, martin, Fumbling_Foo, Zylot, Eo.S. + Phat, Hexcollie, raron, Geiss"><br><sub>A dozen of the 1,829. Captured from the app while a 128 BPM track was playing.</sub></p>

## Get it

| | |
|---|---|
| **Web** | [junnnnnw00.github.io/pulsedrop/app](https://junnnnnw00.github.io/pulsedrop/app/). Works offline too: download `Pulsedrop.html` from Releases, one self-contained file. |
| **macOS** 13+ | `Pulsedrop-x.y.z-mac-universal.dmg` (Apple Silicon + Intel). System audio needs macOS 14.2+. |
| **Windows** 10/11 | `Pulsedrop-x.y.z-windows-x64-setup.exe`, or `-portable.exe` to run without installing. |

<details>
<summary><b>First launch on macOS</b> (the app is ad-hoc signed, not notarized)</summary>

1. Drag Pulsedrop to Applications and open it. macOS blocks it the first time.
2. Open **System Settings › Privacy & Security** and click **Open Anyway**. Or run `xattr -dr com.apple.quarantine /Applications/Pulsedrop.app`.
3. Choose **Sound playing on this Mac** and allow **System Audio Recording**. If you want song titles, allow access to Music or Spotify when asked.
</details>

<details>
<summary><b>First launch on Windows</b> (the exe is unsigned)</summary>

1. SmartScreen says "Windows protected your PC". Click **More info**, then **Run anyway**.
2. Choose **Sound playing on this PC**. Pulsedrop hears whatever goes to your default speakers or headphones, no setup needed.
3. The portable exe needs the WebView2 runtime, which Windows 10/11 already has. The installer fetches it if it's missing.
</details>

### Sound sources

| | Browser | macOS app | Windows app |
|---|---|---|---|
| What the computer is playing | Screen share with **Share system audio** (Chrome/Edge; macOS needs Chrome 141+) | Direct, Core Audio process tap (14.2+) | Direct, WASAPI loopback |
| Song title + transport | — | Apple Music, Spotify | — |
| Up next | — | Apple Music queue | — |
| Mic / interface / loopback | ✓ | ✓ | ✓ |
| Local files + playlist | ✓ (cleared on reload) | ✓ (remembered) | ✓ (remembered) |
| Stay on top | Picture-in-picture | Pin, on every Space | Pin |

Safari can't capture system audio. Route it through [BlackHole](https://github.com/ExistentialAudio/BlackHole) and pick it as an input device.

## Keys

Milkdrop's layout, plus Winamp's transport.

| Key | | Key | |
|---|---|---|---|
| `Space` | next preset, on the next beat | `Z X C V B` | prev / play / pause / stop / next track |
| `H` | hard cut | `P` / `L` | playlist / preset list |
| `Backspace` | previous preset | `[` `]` | beat boost − / + |
| `K` | lock the current preset | `+` / `-` | favorite / never show again |
| `R` | music-matched ↔ random | `T` | song title animation |
| `A` | always on top (app) / picture-in-picture (web) | `M` | mini size ↔ previous size (app) |
| `F` | full screen | `U` | hide all UI |
| `F4` / `F5` | preset name / FPS | `S` / `E` | options / video export |

---

## How it works

There is an illustrated version of this section, with interactive figures drawn from measured data and scores against human annotations: **[How Pulsedrop hears a song](https://junnnnnw00.github.io/pulsedrop/how/)** ([한국어](https://junnnnnw00.github.io/pulsedrop/ko/how/)).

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

On the 8 real tracks evaluated so far, agreement of live beats with an offline reference (Beat This! on the whole file, F-measure at ±70 ms after 12 s) rose from 0.63 to 0.78 with the model driving, and downbeats from 0.42 to 0.63. The reference is itself a model from the same family, so read that as "closer to what the big picture says", not as accuracy against human annotation.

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
| 6/8 (3+3) | reported as 4/4 over two bars | 2 per bar, which is how 6/8 is felt |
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

[Tauri 2](https://tauri.app): the same `dist/index.html` the web uses, inside the system webview (WKWebView / WebView2), plus about 600 lines of Rust in `src-tauri/src/lib.rs`.

- **System audio**: [`capture-system-or-process-audio`](https://crates.io/crates/capture-system-or-process-audio) opens the default output (Core Audio process tap on macOS 14.2+, WASAPI loopback on Windows), follows device switches, converts to `f32` and streams over a `tauri::ipc::Channel`.
- **Now playing**: Apple Music and Spotify over JXA (`osascript -l JavaScript`), with a hard timeout so a stuck Apple Event can't pile up processes. `running()` is checked first, so nothing launches by itself.
- **Window**: always on top plus visible on all workspaces, size presets, size and position remembered.
- **Files**: native open/save dialogs, recursive folder scan with natural sort, and reads limited to audio extensions.

### Export

[mediabunny](https://github.com/Vanilagy/mediabunny) on top of WebCodecs. The exporter runs a separate offscreen engine at the output resolution with the fixed-fps clock, feeds the analyzer the exact audio window for each frame, and streams to disk via the File System Access API for long songs. WebKit before macOS 26 has a `VideoEncoder` but no `AudioEncoder`, so there the audio goes into a `.mov` as PCM.

---

## Hack on it

```bash
git clone https://github.com/junnnnnw00/pulsedrop && cd pulsedrop
npm ci
npm run dev          # http://localhost:5173   (?lang=en or ?lang=ko to force a language)
npm test             # beat, meter and form accuracy on synthetic music
npm run analyze -- song.mp3 --live   # what does it hear in a real song?
npm run build        # dist/index.html: one self-contained file, works offline
```

Desktop app (needs [Rust](https://rustup.rs) plus Xcode Command Line Tools on macOS, or MSVC Build Tools on Windows):

```bash
npm run app          # tauri dev, hot reload
npm run dist:mac     # universal .dmg
npm run dist:win     # NSIS installer
```

The dev build also runs on Linux (WebKitGTK); there's no Linux package yet.

Everything is reachable from the devtools console:

```js
const P = window.__pulsedrop        // { lib, engine, director, live, S, switchLog, eventLog }
P.lib.search('geiss').slice(0, 5)   // find presets
P.director.select(1225)             // jump to one ('martin - the Dome ps2')
P.live.analyzer.frameAt(P.live.visualTime(0), 'enhanced')  // current MusicFrame: bpm, beatPhase, barBeat, energy…
P.switchLog                         // why and when every scene changed
```

### Layout

```
src/
  audio/      fft, features (flux, bands, chroma), beat (tempo + PLL), meter (bar length, bar line, grouping), structure (sections, repeats),
              logmel + beatlive + beatthis (learned beat models), nn.worker (inference off the main thread),
              music (live analyzer), offline (whole-track analysis), live (sources)
  director/   library (presets, profiles, favorites), director (scoring, switching)
  engine/     engine (butterchurn wrapper, beat FX), touch
  export/     exporter (plan + render + mux)
  player/     playlist (tags, M3U, persistence)
  i18n.ts     the Korean UI text is the message id; English lives here
  platform.ts bridge to the Tauri commands
  main.ts     UI controller
  vendor/     patched butterchurn (generated)
  presets/    library.json.gz, index, profile ranks (generated)
src-tauri/    Rust: system audio, dialogs, Apple Music/Spotify, window pinning
public/models Beat This! small, Beat This! Live, mel front end (ONNX)
scripts/      beat-this-live/ (checkpoint → streaming ONNX), analyze (CLI: tempo, meter, form of any audio file), patch-butterchurn, build-presets, profile-to-ranks, subset-fonts, make-icon
test/         synthetic music with known beats, meters and forms; scoring
```

### Where to start

| | Idea | Where |
|---|---|---|
| 🟢 | Translate the UI into your language. It's one dictionary. | `src/i18n.ts` |
| 🟢 | Hand-pick favorite presets for a "best of" pack. | `src/director/library.ts` |
| 🟡 | **Run `npm run analyze` on music you know and report where it's wrong.** Math rock, shoegaze, jazz, anything with rubato. A track name, the true meter and the output is a great issue. | `src/audio/meter.ts`, `structure.ts` |
| 🟡 | Bar-by-bar meter changes (7/8 | 4/4 | 7/8 …): the estimator assumes one meter per ~24 s window. | `src/audio/meter.ts` |
| 🟡 | Compound meters: 6/8 and 12/8 are counted right but labeled 4/4. Detect the triplet subdivision and name them. | `src/audio/meter.ts` |
| 🟡 | Now playing on Windows via `GlobalSystemMediaTransportControlsSessionManager`: Spotify, browsers, anything that shows up in the volume flyout. | `src-tauri/src/lib.rs` |
| 🟡 | Ship a Linux build: the capture crate already speaks PipeWire/PulseAudio. | `.github/workflows/release.yml` |
| 🟡 | MIDI / OSC control for VJ sets: next preset, hard cut, beat boost on knobs. | `src/main.ts` |
| 🔴 | Re-profile presets on real GPUs and add a "visual similarity" term so consecutive scenes contrast on purpose. | `src/profile.ts` |
| 🔴 | A native renderer (wgpu) for the desktop app, so the presets run without a webview. | 🤘 |

Issues and PRs are welcome. If you change the beat tracker, include `npm test` output before and after.

## Credits

- [butterchurn](https://github.com/jberg/butterchurn) and [butterchurn-presets](https://github.com/jberg/butterchurn-presets) by Jordan Berg (MIT): Milkdrop 2 in WebGL. The presets belong to their authors: Geiss, Rovastar, Krash, Flexi, Martin, Zylot, Aderrasi, Eo.S., Unchained and the whole Milkdrop community.
- [Beat This!](https://github.com/CPJKU/beat_this) and [Beat This! Live](https://github.com/CPJKU/beat_this_live) by the Institute of Computational Perception, JKU Linz (code and weights MIT). The small offline model and the mel graph are the ONNX exports from [beat-this-rs](https://github.com/danigb/beat-this-rs) (MIT); the Live graph is exported from the authors' checkpoint by `scripts/beat-this-live/`. The authors note that some training audio is under limited licenses.
- [onnxruntime-web](https://github.com/microsoft/onnxruntime) (MIT).
- [Galmuri](https://github.com/quiple/galmuri) pixel fonts by Lee Minseo (SIL OFL 1.1).
- [mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0), [music-metadata](https://github.com/Borewit/music-metadata) (MIT), [Tauri](https://tauri.app) (MIT/Apache-2.0), [capture-system-or-process-audio](https://crates.io/crates/capture-system-or-process-audio) (MIT/Apache-2.0).
- Winamp and Milkdrop are Nullsoft's. This is a fan project with no affiliation.

Pulsedrop's own code is MIT.

---

<h2 id="한국어">한국어</h2>

**Milkdrop 프리셋 1,829개를 박자에 맞춰 돌리는 뮤직 비주얼라이저.** Winamp 스킨, 실시간 비트 트래커, 장면을 고르는 디렉터, 곡을 영상으로 뽑는 렌더러가 들어 있습니다. 웹, macOS, Windows에서 돌아가고, 프런트엔드는 TypeScript 하나에 백엔드는 작은 Rust입니다.

[웹사이트](https://junnnnnw00.github.io/pulsedrop/ko/) · [브라우저에서 열기](https://junnnnnw00.github.io/pulsedrop/app/) · [macOS / Windows 다운로드](https://github.com/junnnnnw00/pulsedrop/releases/latest)

### 뭐가 다른가

- **프리셋은 원본 그대로.** butterchurn 팩 전부(v3 EEL은 WASM으로, v2 변환본 포함)를 합쳤습니다. 까맣게 나오거나 멈추는 67개는 자동으로 뺍니다.
- **학습된 모델이 박을 듣습니다.** 실시간에는 Beat This! Live, 영상 만들기에는 Beat This!(JKU 린츠, MIT)를 씁니다. 약 9MB짜리 모델이 브라우저 워커에서 돌고, 그 출력을 박자 시계의 입력으로 써서 다음 박 예측은 그대로 유지합니다. 모델 파일이 없거나 기기가 느리면 내장 분석으로 돌아갑니다.
- **다음 박을 예측하는 비트 트래커.** 온셋 자기상관 + 템포 사전분포, 콤 필터 위상, 분석 지연까지 보정하는 PLL 박자 시계. 다운비트는 화성 변화와 킥으로 찾고, 드롭은 약 20 ms 안에 잡습니다.
- **4박만 세지 않습니다.** 마디 길이를 추정합니다: 3/4, 5/4, 7/4, 그리고 5/8, 7/8(2+2+3, 3+2+2), 9/8 같은 변박. 박자 LED도 마디의 박 수만큼 켜집니다.
- **곡 구성을 듣습니다.** 마디 단위로 섹션을 찾고, 돌아온 섹션을 같은 섹션으로 알아봅니다(A B A B C B). 코러스가 돌아오면 그때의 장면도 돌아옵니다.
- **곡에 맞는 장면.** 모든 프리셋을 헤드리스로 렌더링해 움직임, 밝기, 채도, 디테일, 비트 반응, 색상을 측정해 뒀습니다. 디렉터는 곡의 에너지와 밝기에 맞춰 고르고, 프레이즈와 섹션 경계에서 바꾸고, 드롭에서는 하드컷합니다.
- **끊김 없음.** 다음 프리셋 셰이더는 백그라운드에서 미리 컴파일해 두었다가 다운비트에 맞춰 바꿉니다.
- **공유 창 없는 시스템 오디오.** 앱에서는 macOS 14.2+ Core Audio 프로세스 탭, Windows는 WASAPI 루프백으로 바로 받습니다.
- **진짜 Winamp처럼.** 윈도셰이드 바, 플레이리스트 편집(폴더, 드래그 정렬, 셔플/반복, M3U), `Z X C V B` 키. Mac 앱은 Apple Music/Spotify에서 재생 중인 곡을 보여 주고 탐색, 볼륨, 셔플, 반복을 조작합니다. Apple Music은 다음 곡 목록, 재생 목록, 좋아요까지 됩니다.
- **프리셋을 직접 만듭니다.** 편집기(`D`)에서 재생 중인 프리셋을 바로 고칩니다. 움직임·화면·파형·테두리는 슬라이더로, 나머지는 Milkdrop 수식과 워프·합성 셰이더로. 틀리면 오류만 뜨고 화면은 그대로입니다. 내 목록에 저장하거나 파일로 내보내 공유할 수 있습니다.
- **항상 위에, 원하는 크기로.** `A`로 다른 앱 위에 고정, `M`으로 400×225 미니 크기. 작은 창에서는 바가 한 줄로 접힙니다. 웹에서는 `A`가 화면 속 화면입니다.
- **곡 → 영상.** 곡 전체를 먼저 분석(DP 비트 트래킹, 다운비트, 섹션)하고 섹션마다 장면을 골라 프레임마다 정확한 시점의 오디오로 렌더링합니다. H.264 + AAC/Opus, 16:9·9:16·1:1, 최대 4K60.
- **영어/한국어.** 시스템 언어를 따르고 OPTIONS에서 바꿀 수 있습니다.

### 설치

| | |
|---|---|
| **웹** | 위 링크. Releases의 `Pulsedrop.html` 하나만 받아도 오프라인으로 돌아갑니다. |
| **macOS** 13+ | `…-mac-universal.dmg`. 시스템 오디오는 14.2 이상. 공증되지 않은 앱이라 처음 한 번 **시스템 설정 › 개인정보 보호 및 보안 › 그래도 열기**(또는 `xattr -dr com.apple.quarantine /Applications/Pulsedrop.app`). **이 Mac에서 나오는 소리**를 고르고 ‘시스템 오디오 녹음’을 허용하세요. |
| **Windows** 10/11 | `…-windows-x64-setup.exe` 또는 설치 없는 `…-portable.exe`. 서명이 없어 SmartScreen이 막으면 **추가 정보 → 실행**. **이 PC에서 나오는 소리**를 고르면 끝입니다. |

### 같이 만들기

```bash
npm ci && npm run dev    # http://localhost:5173
npm test                 # 합성 음악으로 비트, 박자표, 곡 구성 채점
npm run app              # 데스크톱 앱 (Rust 필요)
```

손대기 좋은 곳: UI 번역(`src/i18n.ts`), **아는 곡을 `npm run analyze -- 곡.mp3 --live`로 돌려 보고 틀린 곳 제보**(매스록, 슈게이즈, 재즈 환영), 마디마다 바뀌는 변박, Windows 곡 제목 표시(GSMTC), Linux 빌드, MIDI/OSC 컨트롤. 이슈와 PR 환영합니다. 비트 트래커를 고쳤다면 전후 `npm test` 결과를 같이 붙여 주세요.
