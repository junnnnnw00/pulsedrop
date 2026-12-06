# Hacking on Pulsedrop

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
| 🟡 | Bar-by-bar meter changes (7/8, 4/4, 7/8 …): the estimator assumes one meter per ~24 s window. | `src/audio/meter.ts` |
| 🟡 | Now playing on Windows via `GlobalSystemMediaTransportControlsSessionManager`: Spotify, browsers, anything that shows up in the volume flyout. | `src-tauri/src/lib.rs` |
| 🟡 | Ship a Linux build: the capture crate already speaks PipeWire/PulseAudio. | `.github/workflows/release.yml` |
| 🟡 | MIDI / OSC control for VJ sets: next preset, hard cut, beat boost on knobs. | `src/main.ts` |
| 🔴 | Re-profile presets on real GPUs and add a "visual similarity" term so consecutive scenes contrast on purpose. | `src/profile.ts` |
| 🔴 | An Android app (Tauri mobile): hear other apps through playback capture, show and control the player through a media session. Nothing is started yet. | `src-tauri/` |
| 🔴 | A native renderer (wgpu) for the desktop app, so the presets run without a webview. | 🤘 |

Issues and PRs are welcome. If you change the beat tracker, include `npm test` output before and after.

How the analysis and the engine work is in [how-it-works.md](how-it-works.md).
