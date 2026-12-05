<p align="center"><img src="build/icon.png" width="112" alt=""></p>

<h1 align="center">Pulsedrop</h1>

<p align="center">
  <b>Milkdrop, on the beat.</b><br>
  1,829 classic Winamp presets, driven by a beat tracker that knows where the bar line is.<br>
  Free and open source, for the browser, macOS and Windows.
</p>

<p align="center">
  <a href="https://junnnnnw00.github.io/pulsedrop/app/"><b>Open in the browser</b></a> ·
  <a href="https://github.com/junnnnnw00/pulsedrop/releases/latest"><b>Download for macOS / Windows</b></a> ·
  <a href="https://junnnnnw00.github.io/pulsedrop/"><b>Website</b></a> ·
  <a href="https://junnnnnw00.github.io/pulsedrop/how/"><b>How it listens</b></a> ·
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

## Try it

The quickest way is the [web version](https://junnnnnw00.github.io/pulsedrop/app/): open it and drop a song on the page. Nothing is installed and nothing is uploaded. To have it follow Spotify, Apple Music or whatever else the computer is playing, get the [desktop app](https://github.com/junnnnnw00/pulsedrop/releases/latest).

## What it does

### It hears the music

- **The beat, before it happens.** Two small neural networks from JKU Linz, [Beat This!](https://github.com/CPJKU/beat_this) and [Beat This! Live](https://github.com/CPJKU/beat_this_live), find beats and downbeats. A phase-locked clock turns that into a prediction, so the pulse arrives with the kick and not after it.
- **Meters other than four.** The bar length is measured: 3/4, 5/4, 7/4, 6/8, 9/8, 12/8, and asymmetric meters such as 7/8 in 2+2+3 or 3+2+2. The beat LEDs show as many beats as the bar has.
- **Verse, chorus, drop.** Sections are found bar by bar. A scene stays for a phrase, a real change in the music brings a new one, and when the chorus returns its scene returns with it. Drops get a hard cut.
- **Scenes that suit the song.** Every preset was rendered and measured for motion, brightness, colour and beat response. Intensity is read from what the music is made of (drums, how full the sound is, brightness) and not from volume, so a quiet song that was mastered loud still gets calm scenes.
- **Nothing leaves your machine.** The models run in a Web Worker on WebAssembly. There is no server.

Measured against beats that people tapped on 120 songs in ten genres, 85% of beats are within 0.07 s and 91% of songs are counted in the right meter. [How Pulsedrop hears a song](https://junnnnnw00.github.io/pulsedrop/how/) shows the method with figures from real songs, and the rest of the scores.

### It works with Spotify and Apple Music

On a Mac, open Pulsedrop while Spotify or Apple Music is playing. It shows the song, follows it, and you can run the player from the Winamp bar. No login or API key is needed, because Pulsedrop talks to the app that is already open.

| | Spotify | Apple Music |
|---|---|---|
| Song title, artist and position | ✓ | ✓ |
| Play, pause, skip, seek, volume | ✓ | ✓ |
| Shuffle and repeat | ✓ | ✓ |
| Playlists | paste a link once, it stays in your list | your own playlists |
| Up next | — | ✓ |
| Love a song, add it to a playlist | — | ✓ |

A song it has heard once is remembered. The next time it comes on, Pulsedrop already knows where the chorus starts. Only measurements are kept, never the audio.

On Windows and in the browser Pulsedrop hears any player too; the title and the controls are in the Mac app only. Your own files play in a Winamp-style playlist with folders, drag-to-reorder, shuffle, repeat and M3U.

### 1,829 presets, and your own

- **The whole library.** Every [butterchurn](https://github.com/jberg/butterchurn) pack, merged and de-duplicated. Search by name or author, mark favourites, ban the ones you dislike, or lock one and let it run. 67 presets that render black or freeze are skipped.
- **Milkdrop's controls.** The same keys, the same on-screen preset name, and `bass/mid/treb` on Milkdrop's scale so presets behave as authored. The *beat boost* slider adds zoom, rotation and warp pulses on top; at 0% you get stock Milkdrop.
- **An editor.** Press `D` and it opens on the preset that is running. Sliders for motion, image, waveform and borders, Milkdrop equations, and the warp and composite shaders, all applied while the music plays. A typo shows the error and leaves the picture alone. Save the result to your list, or export it as a file to share.
- **No hitches.** The next preset's shaders compile in the background and are committed on the downbeat.

### It makes videos

Drop in an audio file and the exporter listens to the whole track first, maps its tempo and sections, gives each section a scene and renders every frame from the audio at that exact moment. H.264 with AAC or Opus, in 16:9, 9:16 or 1:1, up to 4K at 60 frames per second. For long songs the desktop app writes the video to disk as it is made.

### And it looks like Winamp

Windowshade bar with a spectrum, scrolling title, beat LEDs and BPM. `Z X C V B` for transport. Pin the window above everything (`A`) or shrink it to a 400×225 mini player (`M`). On a touch screen, tap to burst, drag to pull the vortex around, pinch to zoom. English and Korean.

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
3. Choose **Sound playing on this Mac** and allow **System Audio Recording**. Allow access to Music or Spotify when asked: the song title and the player controls need it.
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
| Song title + player control | — | Apple Music, Spotify | — |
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
| `D` | preset editor | | |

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
  editor.ts   preset editor
  store.ts    IndexedDB: heard songs, own presets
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

**Milkdrop을 박자에 맞게.** Winamp 시절 프리셋 1,829개를, 마디 선이 어디인지 아는 비트 트래커로 돌리는 음악 비주얼라이저입니다. 무료 오픈소스이고 브라우저, macOS, Windows에서 됩니다.

[브라우저에서 열기](https://junnnnnw00.github.io/pulsedrop/app/) · [macOS / Windows 다운로드](https://github.com/junnnnnw00/pulsedrop/releases/latest) · [웹사이트](https://junnnnnw00.github.io/pulsedrop/ko/) · [Pulsedrop이 곡을 듣는 방법](https://junnnnnw00.github.io/pulsedrop/ko/how/)

### 써 보기

[웹 버전](https://junnnnnw00.github.io/pulsedrop/app/)을 열고 곡 파일을 끌어다 놓으면 됩니다. 설치할 것도, 업로드되는 것도 없습니다. Spotify나 Apple Music처럼 컴퓨터에서 나오는 소리를 따라가게 하려면 [데스크톱 앱](https://github.com/junnnnnw00/pulsedrop/releases/latest)을 받으세요.

### 음악을 듣습니다

- **박을 미리 압니다.** JKU 린츠의 작은 신경망 두 개(Beat This!, Beat This! Live)가 박과 첫 박을 찾고, 박자 시계가 그것으로 다음 박을 예측합니다. 화면의 박동이 킥보다 늦지 않고 킥과 같이 옵니다.
- **4박만 세지 않습니다.** 마디 길이를 잽니다. 3/4, 5/4, 7/4, 6/8, 9/8, 12/8, 그리고 2+2+3이나 3+2+2로 나뉘는 7/8 같은 박자까지. 박자 LED도 마디의 박 수만큼 켜집니다.
- **벌스, 후렴, 드롭.** 마디 단위로 구간을 찾습니다. 프레이즈 동안은 장면을 유지하고, 음악이 실제로 바뀔 때 새 장면으로 넘어가며, 후렴이 돌아오면 그때의 장면도 돌아옵니다. 드롭에서는 하드컷합니다.
- **곡에 맞는 장면.** 모든 프리셋을 렌더링해 움직임, 밝기, 색, 비트 반응을 재 두었습니다. 곡의 세기는 음량이 아니라 드럼, 소리가 얼마나 꽉 찼는지, 밝기로 판단합니다. 크게 마스터링된 조용한 곡에도 차분한 장면이 나옵니다.
- **밖으로 나가는 것이 없습니다.** 모델은 브라우저 워커에서 WebAssembly로 돕니다. 서버가 없습니다.

10개 장르 120곡에서 사람이 직접 찍은 박과 비교하면 박의 85%가 0.07초 안에 들어오고, 91%의 곡에서 한 마디의 박 수를 맞힙니다. 방법과 나머지 점수는 [Pulsedrop이 곡을 듣는 방법](https://junnnnnw00.github.io/pulsedrop/ko/how/)에 실제 곡의 그림과 함께 있습니다.

### Spotify, Apple Music과 함께 씁니다

Mac에서 Spotify나 Apple Music을 틀어 둔 채 Pulsedrop을 열면 지금 나오는 곡을 보여 주고, 따라가고, Winamp 바에서 플레이어를 조작할 수 있습니다. 이미 켜져 있는 앱과 직접 주고받기 때문에 로그인이나 API 키는 필요 없습니다.

| | Spotify | Apple Music |
|---|---|---|
| 곡 제목, 아티스트, 재생 위치 | ✓ | ✓ |
| 재생, 일시정지, 다음 곡, 탐색, 볼륨 | ✓ | ✓ |
| 셔플, 반복 | ✓ | ✓ |
| 재생 목록 | 링크를 한 번 붙여 넣으면 목록에 남음 | 내 재생 목록 |
| 다음 곡 목록 | — | ✓ |
| 좋아요, 재생 목록에 곡 넣기 | — | ✓ |

한 번 들은 곡은 기억합니다. 그 곡이 다시 나오면 후렴이 어디서 시작하는지 이미 압니다. 남기는 것은 측정값뿐이고 소리는 저장하지 않습니다.

Windows와 브라우저에서도 어떤 플레이어의 소리든 듣습니다. 곡 제목 표시와 컨트롤은 Mac 앱에만 있습니다. 가지고 있는 음원 파일은 Winamp식 플레이리스트(폴더, 드래그 정렬, 셔플, 반복, M3U)로 틉니다.

### 프리셋 1,829개, 그리고 직접 만든 것

- **전체 라이브러리.** butterchurn 프리셋 팩을 전부 합치고 중복을 걸렀습니다. 이름이나 제작자로 검색하고, 즐겨찾기에 넣고, 싫은 것은 차단하고, 하나만 고정해 둘 수도 있습니다. 까맣게 나오거나 멈추는 67개는 건너뜁니다.
- **Milkdrop 조작법 그대로.** 같은 단축키, 화면에 뜨는 프리셋 이름. `bass/mid/treb`도 Milkdrop의 크기 그대로라 프리셋이 만든 사람 의도대로 움직입니다. 비트 부스트를 0%로 내리면 원래 Milkdrop 반응입니다.
- **편집기.** `D`를 누르면 지금 돌고 있는 프리셋으로 열립니다. 움직임, 화면, 파형, 테두리는 슬라이더로, 나머지는 Milkdrop 수식과 워프·합성 셰이더로 고치고, 음악이 나오는 채로 바로 반영됩니다. 오타가 나면 오류만 알려 주고 화면은 그대로 둡니다. 내 목록에 저장하거나 파일로 내보내 공유할 수 있습니다.

### 곡을 영상으로 만듭니다

음원 파일을 넣으면 곡 전체를 먼저 듣고 템포와 구간을 정리한 뒤, 구간마다 장면을 골라 프레임마다 그 시점의 소리로 렌더링합니다. H.264에 AAC 또는 Opus, 16:9·9:16·1:1, 최대 4K 60프레임. 긴 곡은 데스크톱 앱이 영상을 만드는 대로 디스크에 씁니다.

### Winamp처럼 생겼습니다

스펙트럼, 흐르는 곡 제목, 박자 LED, BPM이 있는 윈도셰이드 바. `Z X C V B`로 재생을 조작합니다. `A`로 다른 창 위에 고정하고 `M`으로 400×225 미니 크기로 줄입니다. 영어와 한국어를 지원합니다.

### 설치

| | |
|---|---|
| **웹** | 위 링크. Releases의 `Pulsedrop.html` 하나만 받아도 오프라인으로 돌아갑니다. |
| **macOS** 13+ | `…-mac-universal.dmg`. 시스템 오디오는 14.2 이상. 공증되지 않은 앱이라 처음 한 번 **시스템 설정 › 개인정보 보호 및 보안 › 그래도 열기**(또는 `xattr -dr com.apple.quarantine /Applications/Pulsedrop.app`). **이 Mac에서 나오는 소리**를 고르고 ‘시스템 오디오 녹음’을 허용하세요. Spotify나 Music 접근을 물으면 허용해야 곡 제목과 컨트롤이 됩니다. |
| **Windows** 10/11 | `…-windows-x64-setup.exe` 또는 설치 없는 `…-portable.exe`. 서명이 없어 SmartScreen이 막으면 **추가 정보 → 실행**. **이 PC에서 나오는 소리**를 고르면 끝입니다. |

### 같이 만들기

```bash
npm ci && npm run dev    # http://localhost:5173
npm test                 # 합성 음악으로 비트, 박자표, 곡 구성 채점
npm run app              # 데스크톱 앱 (Rust 필요)
```

손대기 좋은 곳: UI 번역(`src/i18n.ts`), **아는 곡을 `npm run analyze -- 곡.mp3 --live`로 돌려 보고 틀린 곳 제보**(매스록, 슈게이즈, 재즈 환영), 마디마다 바뀌는 변박, Windows 곡 제목 표시(GSMTC), Linux 빌드, MIDI/OSC 컨트롤. 이슈와 PR 환영합니다. 비트 트래커를 고쳤다면 전후 `npm test` 결과를 같이 붙여 주세요.
