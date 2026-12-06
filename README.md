<p align="center"><img src="build/icon.png" width="112" alt=""></p>

<h1 align="center">Pulsedrop</h1>

<p align="center">
  <b>Milkdrop, on the beat.</b><br>
  1,829 classic Winamp presets, driven by a beat tracker that knows where the bar line is.<br>
  Free and open source, for the browser, macOS and Windows.
</p>

<p align="center">
  <a href="https://junnnnnw00.github.io/pulsedrop/app/"><b>▶ Open in the browser</b></a> ·
  <a href="https://github.com/junnnnnw00/pulsedrop/releases/latest"><b>Download for macOS / Windows</b></a> ·
  <a href="https://junnnnnw00.github.io/pulsedrop/"><b>Website</b></a> ·
  <a href="README.ko.md"><b>한국어</b></a>
</p>

<p align="center">
  <a href="https://github.com/junnnnnw00/pulsedrop/releases/latest"><img alt="release" src="https://img.shields.io/github/v/release/junnnnnw00/pulsedrop?color=00e400&labelColor=29293b"></a>
  <a href="https://github.com/junnnnnw00/pulsedrop/actions"><img alt="build" src="https://img.shields.io/github/actions/workflow/status/junnnnnw00/pulsedrop/release.yml?labelColor=29293b"></a>
  <img alt="platforms" src="https://img.shields.io/badge/web%20%7C%20macOS%20%7C%20Windows-dcc67d?labelColor=29293b">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-b9b9cc?labelColor=29293b">
</p>

<p align="center"><img src="docs/screenshots/hero.jpg" alt="Pulsedrop playing 'martin - the Dome ps2' with the Winamp windowshade bar at the bottom: spectrum, scrolling title, 128 BPM"></p>

Milkdrop was the best music visualizer ever shipped, and it never really knew where the beat was. Its presets react to how loud the bass, mids and treble are, and they change on a timer. Pulsedrop keeps every preset as its author wrote it and adds a beat clock that predicts the next beat, a director that picks scenes to fit the song, and changes that land on the downbeat.

## Try it

1. Open **[junnnnnw00.github.io/pulsedrop/app](https://junnnnnw00.github.io/pulsedrop/app/)**.
2. Drop a song on the page.
3. Press `Space` a few times.

Nothing is installed and nothing is uploaded. To have it follow Spotify, Apple Music or anything else the computer is playing, get the [desktop app](#get-it).

## Things to play with

| Press | What happens |
|---|---|
| `Space` | A new scene, on the next beat |
| `H` | A hard cut, right now |
| drag, tap, pinch | Pull the vortex around, set off a burst, zoom |
| `[` `]` | Less or more punch on every beat. All the way down is stock Milkdrop |
| `K` | Hold the scene you like |
| `L` | Search all 1,829 presets by name or author |
| `D` | Open the editor and change the preset while it runs |
| `M` `A` | Shrink it to a mini window and pin it over your work |
| `E` | Turn the song into a video |

<details>
<summary>All keys</summary>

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
</details>

## What it hears

<img src="site/img/how-form-en.webp" width="430" align="right" alt="The form of a song, drawn from how alike its bars are">

- **The beat, before it happens.** Two small neural networks find beats and downbeats, and a phase-locked clock turns them into a prediction. The pulse arrives with the kick.
- **Meters other than four.** 3/4, 5/4, 7/4, 6/8, 9/8, 12/8, and 7/8 as 2+2+3 or 3+2+2. The beat LEDs show as many beats as the bar has.
- **Verse, chorus, drop.** A scene stays for a phrase. When the chorus returns, its scene returns with it. Drops get a hard cut.
- **Mood, not volume.** A quiet song that was mastered loud still gets calm scenes.

On 120 songs in ten genres with beats tapped by people, 85% of beats land within 0.07 s and 91% of songs are counted in the right meter.

**[See how Pulsedrop hears a song →](https://junnnnnw00.github.io/pulsedrop/how/)** Figures from real songs that you can play along with, and all the scores.

<br clear="right">

## Spotify and Apple Music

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

On Windows and in the browser Pulsedrop hears any player too. The title and the controls are in the Mac app only.

## Presets, and your own

<p align="center"><img src="docs/screenshots/presets.jpg" alt="Twelve Milkdrop presets: drugsincombat, LuxXx, flexi, martin, Fumbling_Foo, Zylot, Eo.S. + Phat, Hexcollie, raron, Geiss"></p>

Every preset pack that ships with [butterchurn](https://github.com/jberg/butterchurn), merged and de-duplicated. Mark favourites, ban the ones you dislike, or lock one and let it run.

The editor (`D`) opens on the preset that is running. Sliders for motion, image, waveform and borders, plus Milkdrop equations and the warp and composite shaders, all applied while the music plays. A typo shows the error and leaves the picture alone. Save the result to your list, or export it as a file and send it to someone.

## Song to video

<p align="center">
  <img src="docs/screenshots/demo.gif" width="432" alt="Exported video: a quiet intro pulses on the beat, then a hard cut on the drop">
  <br><sub>From a 128 BPM test track: the intro breathes, the drop gets a hard cut, then every kick lands.</sub>
</p>

Drop in an audio file and the exporter listens to the whole track first, gives each section a scene and renders every frame from the audio at that exact moment. H.264 in 16:9, 9:16 or 1:1, up to 4K at 60 frames per second, rendered on your own machine.

## Get it

| | |
|---|---|
| **Web** | [junnnnnw00.github.io/pulsedrop/app](https://junnnnnw00.github.io/pulsedrop/app/). `Pulsedrop.html` on the releases page is the same thing in one file, for offline use. |
| **macOS** 13+ | [`Pulsedrop-x.y.z-mac-universal.dmg`](https://github.com/junnnnnw00/pulsedrop/releases/latest), Apple Silicon and Intel. System audio needs macOS 14.2. |
| **Windows** 10/11 | [`-windows-x64-setup.exe`](https://github.com/junnnnnw00/pulsedrop/releases/latest), or `-portable.exe` to run without installing. |

<details>
<summary><b>First launch on macOS</b> (the app is not notarized)</summary>

1. Drag Pulsedrop to Applications and open it. macOS blocks it the first time.
2. Open **System Settings › Privacy & Security** and click **Open Anyway**. Or run `xattr -dr com.apple.quarantine /Applications/Pulsedrop.app`.
3. Choose **Sound playing on this Mac** and allow **System Audio Recording**. Allow access to Music or Spotify when asked: the song title and the player controls need it.
</details>

<details>
<summary><b>First launch on Windows</b> (the exe is unsigned)</summary>

1. SmartScreen says "Windows protected your PC". Click **More info**, then **Run anyway**.
2. Choose **Sound playing on this PC**. Pulsedrop hears whatever goes to your default speakers or headphones.
</details>

<details>
<summary><b>Which sound source works where</b></summary>

| | Browser | macOS app | Windows app |
|---|---|---|---|
| What the computer is playing | Screen share with **Share system audio** (Chrome/Edge; macOS needs Chrome 141+) | Direct, Core Audio process tap (14.2+) | Direct, WASAPI loopback |
| Song title + player control | — | Apple Music, Spotify | — |
| Mic / interface / loopback | ✓ | ✓ | ✓ |
| Local files + playlist | ✓ (cleared on reload) | ✓ (remembered) | ✓ (remembered) |
| Stay on top | Picture-in-picture | Pin, on every Space | Pin |

Safari can't capture system audio. Route it through [BlackHole](https://github.com/ExistentialAudio/BlackHole) and pick it as an input device.
</details>

## More

- [How it works](docs/how-it-works.md): the beat clock, meter estimation, sections, the scene director, the engine patches and the measurements.
- [Hacking on it](docs/developing.md): build, test, code layout and ideas to pick up.
- Something looks wrong on a song you know? [Open an issue](https://github.com/junnnnnw00/pulsedrop/issues) with the track name and what you expected.

## Credits

- [butterchurn](https://github.com/jberg/butterchurn) and [butterchurn-presets](https://github.com/jberg/butterchurn-presets) by Jordan Berg (MIT): Milkdrop 2 in WebGL. The presets belong to their authors: Geiss, Rovastar, Krash, Flexi, Martin, Zylot, Aderrasi, Eo.S., Unchained and the whole Milkdrop community.
- [Beat This!](https://github.com/CPJKU/beat_this) and [Beat This! Live](https://github.com/CPJKU/beat_this_live) by the Institute of Computational Perception, JKU Linz (code and weights MIT). The small offline model and the mel graph are the ONNX exports from [beat-this-rs](https://github.com/danigb/beat-this-rs) (MIT); the Live graph is exported from the authors' checkpoint by `scripts/beat-this-live/`. The authors note that some training audio is under limited licenses.
- [onnxruntime-web](https://github.com/microsoft/onnxruntime) (MIT).
- [Galmuri](https://github.com/quiple/galmuri) pixel fonts by Lee Minseo (SIL OFL 1.1).
- [mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0), [music-metadata](https://github.com/Borewit/music-metadata) (MIT), [Tauri](https://tauri.app) (MIT/Apache-2.0), [capture-system-or-process-audio](https://crates.io/crates/capture-system-or-process-audio) (MIT/Apache-2.0).
- Winamp and Milkdrop are Nullsoft's. This is a fan project with no affiliation.

Pulsedrop's own code is MIT.
