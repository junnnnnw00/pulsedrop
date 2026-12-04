# Pulsedrop

**Milkdrop presets, beat-synced.** A music visualizer that runs the classic Milkdrop preset library (1,829 presets via [butterchurn](https://github.com/jberg/butterchurn)), locks onto the beat of whatever is playing, picks scenes that fit the music, and wears a Winamp 2.x skin. Runs in the browser and as a macOS app. Can also render a song to MP4.

[**Open the web version →**](https://junnnnnw00.github.io/pulsedrop/) · [**Download for macOS →**](https://github.com/junnnnnw00/pulsedrop/releases/latest)

<p align="center"><img src="build/icon.png" width="128" alt=""></p>

## What it does

- **The real Milkdrop presets, untouched.** Every butterchurn pack merged (v3 EEL presets compiled to WASM + v2 converted presets). Milkdrop's key layout works: `Space` next, `H` hard cut, `Backspace` back, `K` lock.
- **Beat tracking that predicts.** Onset autocorrelation with a tempo prior, comb-filter phase, a PLL beat clock and chroma-based bar lines. Visuals land on the beat even with capture latency. On synthetic tests (70–174 BPM, swing, intro→drop) live beat error is 2–11 ms median; drops are caught on the first kick (~20 ms).
- **Milkdrop's audio vars, sharpened.** `bass/mid/treb` keep Milkdrop's scale (≈1 on average) so presets behave as authored, but onsets make hits crisp. A *beat boost* slider layers zoom/rotation/warp pulses on top; 0 % is stock Milkdrop.
- **Scenes that fit.** Every preset was rendered headless and measured (brightness, colour, motion, detail, beat response). The director matches presets to the music's energy and brightness, switches on phrase boundaries and section changes, and hard-cuts on drops. Black or frozen presets are skipped.
- **No hitches.** The next preset's shaders compile in the background (`KHR_parallel_shader_compile`) before the downbeat it lands on. Butterchurn's per-frame canvas copy and a GPU program leak are patched out; resolution adapts to keep the frame rate.
- **Touch it.** Tap to burst, drag to pull the vortex centre around, pinch to zoom, twist to spin, double-tap for the next preset.
- **Winamp.** Windowshade bar with spectrum and scrolling title, playlist editor (folders, reorder by drag, shuffle/repeat, M3U), `Z X C V B` transport keys, media keys via Media Session. The UI hides itself when you stop moving the mouse.
- **Song → video.** The whole track is analysed first (dynamic-programming beat tracking, downbeats, section boundaries), each section gets its own scene, and every frame is rendered from the audio at its exact time. H.264 + AAC MP4 via WebCodecs, 16:9 / 9:16 / 1:1, up to 4K60.

## Sound sources

| | Browser (Chrome/Edge) | macOS app |
|---|---|---|
| What the computer is playing | Share the screen with **Share system audio** (macOS: Chrome 141+) | Direct, no picker (macOS 14.2+, CoreAudio tap) |
| Song title | — | Apple Music and Spotify, with transport control |
| Up next | — | Apple Music (read-only; double-click jumps) |
| Mic / audio interface / loopback | ✓ | ✓ |
| Local files, playlist | ✓ (lost on reload) | ✓ (remembered) |

Safari can't capture system audio; route it through [BlackHole](https://github.com/ExistentialAudio/BlackHole) and pick it as an input device.

## Install the macOS app

1. Download `Pulsedrop-x.y.z-arm64.dmg` (Apple Silicon) or `-x64.dmg` (Intel) from [Releases](https://github.com/junnnnnw00/pulsedrop/releases/latest) and drag it to Applications.
2. The app is ad-hoc signed, not notarized. The first launch is blocked: open **System Settings › Privacy & Security** and click **Open Anyway** (or run `xattr -dr com.apple.quarantine /Applications/Pulsedrop.app`).
3. Choose **이 Mac에서 나오는 소리** and allow **System Audio Recording**. Allow access to Music/Spotify when asked if you want song titles.

## Keys

| Key | | Key | |
|---|---|---|---|
| `Space` | next preset (on the next beat) | `Z X C V B` | prev / play / pause / stop / next track |
| `H` | hard cut | `P` / `L` | playlist / preset list |
| `Backspace` | previous preset | `[` `]` | beat boost − / + |
| `K` | lock preset | `+` / `-` | favourite / hide preset |
| `R` | music-matched ↔ random | `T` | song title animation |
| `F` | fullscreen | `U` | hide all UI |
| `F4` / `F5` | preset name / FPS | `S` / `E` | options / video export |

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # dist/index.html — one self-contained file, works offline
npm run app        # build + run the desktop app
npm run dist:mac   # .dmg/.zip into release/
npm test           # beat-tracking accuracy on synthetic music
```

| Path | |
|---|---|
| `src/audio/` | FFT, features, Milkdrop levels, beat tracker, section/drop detection, offline analysis, live input |
| `src/engine/` | butterchurn wrapper, beat modifiers, touch |
| `src/director/` | preset library, scene selection, transition scheduling |
| `src/player/` | playlist |
| `src/export/` | song → MP4 |
| `desktop/` | Electron main/preload: system audio, Apple Music/Spotify, file dialogs |
| `src/vendor/butterchurn.js` | patched butterchurn, regenerate with `npm run patch-engine` |
| `scripts/` | engine patch, preset bundling, preset profiling, font subsetting, icon |

Releases: push a tag `vX.Y.Z` and GitHub Actions builds the macOS app and attaches it to the release. Every push to `main` redeploys the web version to GitHub Pages.

## 한국어

Milkdrop 프리셋 1,829개를 원본 그대로 가져와서, 지금 나오는 음악의 박자에 맞춰 돌리는 Winamp 스킨 비주얼라이저입니다. 웹 버전은 Chrome에서 바로 열면 되고, 맥 앱은 macOS 14.2 이상에서 시스템 오디오를 공유 창 없이 받으면서 Apple Music과 Spotify 곡 제목도 보여 줍니다. 음악 파일을 넣으면 곡 구조를 분석해서 MP4 영상으로도 뽑아 줍니다.

맥 앱은 애플 공증을 받지 않았기 때문에 처음 실행할 때 **시스템 설정 › 개인정보 보호 및 보안**에서 **그래도 열기**를 눌러야 합니다.

## Credits

- [butterchurn](https://github.com/jberg/butterchurn) and butterchurn-presets (MIT), Jordan Berg — Milkdrop 2 in WebGL, and the Milkdrop community preset authors (Geiss, Flexi, Martin, Rovastar, Aderrasi, Eo.S., Unchained, Zylot, …)
- Milkdrop by Ryan Geiss; Winamp by Nullsoft — the look this pays homage to (no Winamp assets are used)
- [Mediabunny](https://mediabunny.dev) (MPL-2.0) — MP4/WebM muxing
- [music-metadata](https://github.com/Borewit/music-metadata) (MIT) — tags
- [Galmuri](https://github.com/quiple/galmuri) (OFL-1.1), quiple — pixel font with Hangul (`src/fonts`, subset)
- [Electron](https://www.electronjs.org) (MIT)

MIT © 2026 Junwoo Hong
