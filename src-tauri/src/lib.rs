// Pulsedrop for macOS — the native half.
//
// The window shows the same web build that runs in the browser (dist/index.html). This crate adds
// what a browser page can't do:
//   * system audio without a share picker (Core Audio process tap, macOS 14.2+), streamed to the
//     page as raw PCM over an IPC channel
//   * Apple Music / Spotify "now playing", queue and transport control (JXA via osascript)
//   * native open/save dialogs and file access for the playlist and video export
//   * always-on-top that also follows you across Spaces

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use capture_system_or_process_audio::{
    capture_single, ByteOrder, CapabilityError, CaptureTarget, DefaultDeviceMode, PartialReason,
    SampleType, Stop,
};
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const AUDIO_EXT: &[&str] = &[
    "mp3", "m4a", "aac", "wav", "aif", "aiff", "flac", "ogg", "oga", "opus", "webm", "alac", "caf",
];
const MAX_FILES: usize = 20_000;
const MAX_DEPTH: usize = 12;

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// ------------------------------------------------------------------------------------ files

fn is_audio(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXT.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn natural_key(s: &str) -> Vec<(u8, u64, String)> {
    // "Track 2" < "Track 10": split into digit / non-digit runs
    let mut out = Vec::new();
    let mut num = String::new();
    let mut txt = String::new();
    for ch in s.chars() {
        if ch.is_ascii_digit() {
            if !txt.is_empty() {
                out.push((1, 0, std::mem::take(&mut txt).to_lowercase()));
            }
            num.push(ch);
        } else {
            if !num.is_empty() {
                out.push((0, num.parse().unwrap_or(u64::MAX), String::new()));
                num.clear();
            }
            txt.push(ch);
        }
    }
    if !num.is_empty() {
        out.push((0, num.parse().unwrap_or(u64::MAX), String::new()));
    }
    if !txt.is_empty() {
        out.push((1, 0, txt.to_lowercase()));
    }
    out
}

fn walk(p: &Path, depth: usize, out: &mut Vec<String>) {
    if out.len() >= MAX_FILES || depth > MAX_DEPTH {
        return;
    }
    let Ok(meta) = std::fs::metadata(p) else { return };
    if meta.is_dir() {
        let Ok(rd) = std::fs::read_dir(p) else { return };
        let mut names: Vec<String> = rd
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| !n.starts_with('.'))
            .collect();
        names.sort_by_key(|n| natural_key(n));
        for n in names {
            walk(&p.join(n), depth + 1, out);
        }
    } else if meta.is_file() && is_audio(p) {
        out.push(p.to_string_lossy().into_owned());
    }
}

fn expand(paths: Vec<PathBuf>) -> Vec<String> {
    let mut out = Vec::new();
    for p in paths {
        walk(&p, 0, &mut out);
    }
    out
}

/// Native open dialog. `kind` = "files" (audio files) or "folder" (scanned recursively).
#[tauri::command]
async fn pick_audio(app: AppHandle, kind: String) -> CmdResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let d = app.dialog().file().set_title("플레이리스트에 추가");
        let picked: Vec<PathBuf> = if kind == "folder" {
            d.blocking_pick_folders()
        } else {
            d.add_filter("Audio", AUDIO_EXT).blocking_pick_files()
        }
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .collect();
        expand(picked)
    })
    .await
    .map_err(err)
}

/// Dropped paths → audio files (folders are scanned recursively).
#[tauri::command]
async fn expand_paths(paths: Vec<String>) -> CmdResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || expand(paths.into_iter().map(PathBuf::from).collect()))
        .await
        .map_err(err)
}

/// The page may read audio files only (absolute paths, audio extensions).
#[tauri::command]
async fn read_file(path: String) -> CmdResult<Response> {
    let p = PathBuf::from(&path);
    if !p.is_absolute() || !is_audio(&p) {
        return Err("not an audio file".into());
    }
    let bytes = tauri::async_runtime::spawn_blocking(move || std::fs::read(p))
        .await
        .map_err(err)?
        .map_err(err)?;
    Ok(Response::new(bytes))
}

fn with_ext(p: PathBuf, exts: &[&str], default: &str) -> PathBuf {
    let ok = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| exts.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false);
    if ok {
        p
    } else {
        let mut s = p.into_os_string();
        s.push(".");
        s.push(default);
        PathBuf::from(s)
    }
}

/// Save a playlist (M3U) through a native save dialog. Returns the path, or null if cancelled.
#[tauri::command]
async fn save_text(app: AppHandle, name: String, text: String) -> CmdResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(fp) = app
            .dialog()
            .file()
            .set_file_name(name)
            .add_filter("Playlist", &["m3u", "m3u8"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let p = with_ext(fp.into_path().map_err(err)?, &["m3u", "m3u8"], "m3u");
        std::fs::write(&p, text).map_err(err)?;
        Ok(Some(p.to_string_lossy().into_owned()))
    })
    .await
    .map_err(err)?
}

#[derive(serde::Serialize)]
struct OpenedText {
    path: String,
    text: String,
}

/// Open a playlist (M3U) through a native open dialog.
#[tauri::command]
async fn open_text(app: AppHandle) -> CmdResult<Option<OpenedText>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(fp) = app
            .dialog()
            .file()
            .add_filter("Playlist", &["m3u", "m3u8"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let p = fp.into_path().map_err(err)?;
        if std::fs::metadata(&p).map_err(err)?.len() > 5 * 1024 * 1024 {
            return Err("playlist too large".to_string());
        }
        let text = String::from_utf8_lossy(&std::fs::read(&p).map_err(err)?).into_owned();
        Ok(Some(OpenedText { path: p.to_string_lossy().into_owned(), text }))
    })
    .await
    .map_err(err)?
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Save an exported video. Body = raw bytes, header `x-name` = URI-encoded suggested file name.
#[tauri::command]
async fn save_bytes(app: AppHandle, request: Request<'_>) -> CmdResult<Option<String>> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let bytes = bytes.clone();
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .unwrap_or_else(|| "pulsedrop.mp4".into());
    let ext = Path::new(&name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp4")
        .to_ascii_lowercase();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(fp) = app
            .dialog()
            .file()
            .set_file_name(&name)
            .add_filter("Video", &[ext.as_str()])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let p = with_ext(fp.into_path().map_err(err)?, &[ext.as_str()], &ext);
        std::fs::write(&p, bytes).map_err(err)?;
        Ok(Some(p.to_string_lossy().into_owned()))
    })
    .await
    .map_err(err)?
}

// ------------------------------------------------------------------------------------ export to disk
//
// A long video does not fit in the page's memory (22 minutes at 1080p60 is about 4 GB), so the page
// can write it here while it renders: `export_open` asks where, `export_write` puts bytes at the
// position the muxer names (it goes back to fill in sizes), `export_close` finishes or deletes.

#[derive(Default)]
struct ExportState {
    file: Mutex<Option<(std::fs::File, PathBuf)>>,
}

#[tauri::command]
async fn export_open(app: AppHandle, name: String) -> CmdResult<Option<String>> {
    let ext = Path::new(&name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp4")
        .to_ascii_lowercase();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(fp) = app
            .dialog()
            .file()
            .set_file_name(&name)
            .add_filter("Video", &[ext.as_str()])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let p = with_ext(fp.into_path().map_err(err)?, &[ext.as_str()], &ext);
        let f = std::fs::File::create(&p).map_err(err)?;
        let state = app.state::<ExportState>();
        *state.file.lock().map_err(err)? = Some((f, p.clone()));
        Ok(Some(p.to_string_lossy().into_owned()))
    })
    .await
    .map_err(err)?
}

/// Body = raw bytes, header `x-pos` = byte offset in the file.
#[tauri::command]
async fn export_write(state: State<'_, ExportState>, request: Request<'_>) -> CmdResult<()> {
    use std::io::{Seek, SeekFrom, Write};
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let pos: u64 = request
        .headers()
        .get("x-pos")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .ok_or("missing x-pos")?;
    let mut guard = state.file.lock().map_err(err)?;
    let (f, _) = guard.as_mut().ok_or("no export in progress")?;
    f.seek(SeekFrom::Start(pos)).map_err(err)?;
    f.write_all(bytes).map_err(err)
}

#[tauri::command]
fn export_close(state: State<'_, ExportState>, keep: bool) -> CmdResult<()> {
    let Some((f, p)) = state.file.lock().map_err(err)?.take() else {
        return Ok(());
    };
    if keep {
        f.sync_all().map_err(err)
    } else {
        drop(f);
        std::fs::remove_file(&p).map_err(err)
    }
}

// ------------------------------------------------------------------------------------ system audio

#[derive(Default)]
struct CaptureState {
    stop: Mutex<Option<Arc<AtomicBool>>>,
}

fn capability_code(e: &CapabilityError) -> String {
    match e {
        CapabilityError::PermissionDenied => "PERMISSION".into(),
        CapabilityError::BackendVersionTooOld { .. } | CapabilityError::NotImplemented => "OS_TOO_OLD".into(),
        other => format!("CAPTURE_FAILED: {other}"),
    }
}

#[inline]
fn sample_f32(b: &[u8], st: SampleType, order: ByteOrder) -> f32 {
    let le = matches!(order, ByteOrder::Little);
    match st {
        SampleType::F32 => {
            let a = [b[0], b[1], b[2], b[3]];
            if le { f32::from_le_bytes(a) } else { f32::from_be_bytes(a) }
        }
        SampleType::I16 => {
            let a = [b[0], b[1]];
            (if le { i16::from_le_bytes(a) } else { i16::from_be_bytes(a) }) as f32 / 32768.0
        }
        SampleType::I24 => {
            let (lo, mid, hi) = if le { (b[0], b[1], b[2]) } else { (b[2], b[1], b[0]) };
            let v = ((hi as i32) << 24 | (mid as i32) << 16 | (lo as i32) << 8) >> 8;
            v as f32 / 8_388_608.0
        }
        SampleType::I32 => {
            let a = [b[0], b[1], b[2], b[3]];
            (if le { i32::from_le_bytes(a) } else { i32::from_be_bytes(a) }) as f32 / 2_147_483_648.0
        }
    }
}

/// Capture thread: opens a tap on the default output (follows device switches), then streams
/// ~21 ms blocks of interleaved stereo f32 (little endian) to the page until told to stop.
fn capture_loop(app: AppHandle, ch: Channel<InvokeResponseBody>, stop: Arc<AtomicBool>, ready: mpsc::Sender<Result<u32, String>>) {
    let target = CaptureTarget::default_output(DefaultDeviceMode::Follow);
    let mut mgr = match capture_single(target) {
        Ok(m) => m,
        Err(e) => {
            let _ = ready.send(Err(capability_code(&e)));
            return;
        }
    };
    let Some(fmt) = mgr.output_format().cloned() else {
        let _ = ready.send(Err("CAPTURE_FAILED: no output format".into()));
        mgr.stop(Stop::Abort);
        return;
    };
    let (rate, chans, st, order) = (fmt.rate(), usize::from(fmt.channels()), fmt.sample(), fmt.order());
    let bpf = fmt.bytes_per_frame();
    let bps = bpf / chans.max(1);
    let _ = ready.send(Ok(rate));

    const FRAMES: usize = 1024;
    let mut raw = vec![0u8; FRAMES * bpf];
    let mut out: Vec<u8> = Vec::with_capacity(FRAMES * 8);
    let mut ended = "stopped";
    while !stop.load(Ordering::Relaxed) {
        let res = match mgr.read_into(&mut raw, FRAMES, Duration::from_millis(250)) {
            Ok(r) => r,
            Err(_) => {
                ended = "error";
                break;
            }
        };
        if res.frames > 0 {
            out.clear();
            for f in 0..res.frames {
                let base = f * bpf;
                let l = sample_f32(&raw[base..], st, order);
                let r = if chans > 1 { sample_f32(&raw[base + bps..], st, order) } else { l };
                out.extend_from_slice(&l.to_le_bytes());
                out.extend_from_slice(&r.to_le_bytes());
            }
            if ch.send(InvokeResponseBody::Raw(out.clone())).is_err() {
                ended = "closed";
                break; // page went away
            }
        }
        match res.reason {
            PartialReason::Eof => {
                ended = "eof";
                break;
            }
            PartialReason::Failure(_) => {
                ended = "error";
                break;
            }
            _ => {}
        }
    }
    mgr.stop(Stop::Abort);
    mgr.wait_cleanup(Duration::from_secs(2));
    if !stop.load(Ordering::Relaxed) {
        let _ = app.emit("system-audio-ended", ended);
    }
}

/// Start streaming system audio. Returns the sample rate. Errors: "PERMISSION", "OS_TOO_OLD",
/// "CAPTURE_FAILED: …".
#[tauri::command]
async fn start_system_audio(app: AppHandle, state: State<'_, CaptureState>, on_chunk: Channel<InvokeResponseBody>) -> CmdResult<u32> {
    if let Some(old) = state.stop.lock().map_err(err)?.take() {
        old.store(true, Ordering::Relaxed);
    }
    let flag = Arc::new(AtomicBool::new(false));
    let (tx, rx) = mpsc::channel();
    let f2 = flag.clone();
    let app2 = app.clone();
    std::thread::Builder::new()
        .name("pulsedrop-system-audio".into())
        .spawn(move || capture_loop(app2, on_chunk, f2, tx))
        .map_err(err)?;
    // the first start may wait for the user to answer the permission prompt
    let first = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(60)))
        .await
        .map_err(err)?;
    match first {
        Ok(Ok(rate)) => {
            *state.stop.lock().map_err(err)? = Some(flag);
            Ok(rate)
        }
        Ok(Err(e)) => Err(e),
        Err(_) => {
            flag.store(true, Ordering::Relaxed);
            Err("CAPTURE_FAILED: timed out".into())
        }
    }
}

#[tauri::command]
fn stop_system_audio(state: State<'_, CaptureState>) -> CmdResult<()> {
    if let Some(f) = state.stop.lock().map_err(err)?.take() {
        f.store(true, Ordering::Relaxed);
    }
    Ok(())
}

// ------------------------------------------------------------------------------------ Apple Music / Spotify

// running() never launches an app, so nothing opens by itself
const NOW_PLAYING: &str = r#"
function run(argv) {
  const withQueue = argv[0] === '1';
  const out = [];
  for (const name of ['Spotify', 'Music']) {
    let a;
    try { a = Application(name); if (!a.running()) continue; } catch (e) { continue; }
    try {
      const state = String(a.playerState());
      if (state === 'stopped') continue;
      const t = a.currentTrack();
      const info = {
        app: name, state,
        title: String(t.name() || ''), artist: String(t.artist() || ''), album: String(t.album() || ''),
        duration: Number(t.duration() || 0) / (name === 'Spotify' ? 1000 : 1),
        position: Number(a.playerPosition() || 0),
      };
      try { info.volume = Number(a.soundVolume()); } catch (e) {}
      try {
        if (name === 'Spotify') { info.shuffle = !!a.shuffling(); info.repeat = a.repeating() ? 'all' : 'off'; }
        else { info.shuffle = !!a.shuffleEnabled(); info.repeat = String(a.songRepeat()); }
      } catch (e) {}
      if (name === 'Music') {
        try { info.loved = !!t.favorited(); } catch (e) { try { info.loved = !!t.loved(); } catch (e2) {} }
        try { info.playlist = String(a.currentPlaylist().name()); } catch (e) {}
      }
      if (withQueue && name === 'Music') {
        try {
          const pl = a.currentPlaylist();
          const idx = t.index();
          const names = pl.tracks.name(), artists = pl.tracks.artist(), durs = pl.tracks.duration();
          const q = [];
          for (let i = idx - 1; i < Math.min(names.length, idx + 49); i++) q.push({ i: i + 1, title: names[i], artist: artists[i], duration: durs[i] });
          info.queue = q;
        } catch (e) {}
      }
      out.push(info);
    } catch (e) {}
  }
  return JSON.stringify(out);
}"#;

const CONTROL: &str = r#"
function run(argv) {
  const a = Application(argv[0]);
  if (!a.running()) return 'not running';
  const cmd = argv[1];
  if (cmd === 'playpause') a.playpause();
  else if (cmd === 'next') a.nextTrack();
  else if (cmd === 'previous') a.previousTrack();
  else if (cmd === 'play') a.play();
  else if (cmd === 'stop') { if (argv[0] === 'Music') a.stop(); else a.pause(); }
  else if (cmd === 'playIndex') a.play(a.currentPlaylist().tracks[parseInt(argv[2], 10) - 1]);
  else {
    const music = argv[0] === 'Music', v = argv[2];
    try {
      if (cmd === 'seek') a.playerPosition = parseFloat(v);
      else if (cmd === 'volume') a.soundVolume = Math.max(0, Math.min(100, parseInt(v, 10)));
      else if (cmd === 'shuffle') { if (music) a.shuffleEnabled = v === '1'; else a.shuffling = v === '1'; }
      else if (cmd === 'repeat') { if (music) a.songRepeat = v; else a.repeating = v !== 'off'; }
      else if (cmd === 'love') { const t = a.currentTrack(); try { t.favorited = v === '1'; } catch (e) { t.loved = v === '1'; } }
      else if (cmd === 'playPlaylist') a.userPlaylists.whose({ persistentID: v })[0].play();
      else if (cmd === 'playUri') a.playTrack(v);
      else if (cmd === 'addTo') a.duplicate(a.currentTrack(), { to: a.userPlaylists.whose({ persistentID: v })[0] });
    } catch (e) { return 'error: ' + e.message; }
  }
  return 'ok';
}"#;

// Playlists the user made in Apple Music (never launches the app). Spotify does not offer its playlists to scripts.
const PLAYLISTS: &str = r#"
function run() {
  let a;
  try { a = Application('Music'); if (!a.running()) return '[]'; } catch (e) { return '[]'; }
  const ps = a.userPlaylists;
  const names = ps.name(), ids = ps.persistentID(), smart = ps.smart();
  let kinds = [];
  try { kinds = ps.specialKind(); } catch (e) {}
  const out = [];
  for (let i = 0; i < names.length; i++) {
    if (kinds[i] && String(kinds[i]) !== 'none') continue;
    out.push({ id: String(ids[i]), name: String(names[i]), smart: !!smart[i] });
  }
  return JSON.stringify(out);
}"#;

/// osascript with a hard timeout (a stuck Apple Event must not pile up processes).
fn jxa(script: &str, args: &[String]) -> String {
    if !cfg!(target_os = "macos") {
        return String::new();
    }
    let Ok(mut child) = Command::new("/usr/bin/osascript")
        .arg("-l")
        .arg("JavaScript")
        .arg("-e")
        .arg(script)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return String::new();
    };
    let t0 = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if t0.elapsed() < Duration::from_secs(4) => std::thread::sleep(Duration::from_millis(25)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return String::new();
            }
        }
    }
    let mut s = String::new();
    if let Some(mut so) = child.stdout.take() {
        use std::io::Read;
        let _ = so.read_to_string(&mut s);
    }
    s.trim().to_string()
}

#[tauri::command]
async fn now_playing(with_queue: bool) -> CmdResult<serde_json::Value> {
    let s = tauri::async_runtime::spawn_blocking(move || jxa(NOW_PLAYING, &[if with_queue { "1" } else { "0" }.to_string()]))
        .await
        .map_err(err)?;
    Ok(serde_json::from_str(&s).unwrap_or_else(|_| serde_json::json!([])))
}

#[tauri::command]
async fn control(app: String, cmd: String) -> CmdResult<()> {
    if !["Music", "Spotify"].contains(&app.as_str()) || !["playpause", "next", "previous", "stop", "play"].contains(&cmd.as_str()) {
        return Err("unsupported".into());
    }
    tauri::async_runtime::spawn_blocking(move || jxa(CONTROL, &[app, cmd]))
        .await
        .map_err(err)?;
    Ok(())
}

/// Commands that carry a value: seek (seconds), volume (0..100), shuffle / love (0 or 1), repeat (off, one, all),
/// playPlaylist / addTo (the persistent ID of an Apple Music playlist), playUri (a Spotify URI).
fn spotify_uri(v: &str) -> bool {
    let mut p = v.split(':');
    p.next() == Some("spotify")
        && matches!(p.next(), Some("playlist" | "album" | "artist" | "track" | "show" | "episode"))
        && p.next().is_some_and(|id| id.len() == 22 && id.chars().all(|c| c.is_ascii_alphanumeric()))
        && p.next().is_none()
}

#[tauri::command]
async fn control_value(app: String, cmd: String, value: String) -> CmdResult<()> {
    let music = app == "Music";
    let ok = (music || app == "Spotify")
        && match cmd.as_str() {
            "seek" => value.parse::<f64>().map(|v| v.is_finite() && v >= 0.0).unwrap_or(false),
            "volume" => value.parse::<u8>().map(|v| v <= 100).unwrap_or(false),
            "shuffle" => value == "0" || value == "1",
            "love" => music && (value == "0" || value == "1"),
            "repeat" => ["off", "one", "all"].contains(&value.as_str()),
            "playPlaylist" | "addTo" => music && value.len() == 16 && value.chars().all(|c| c.is_ascii_hexdigit()),
            // a Spotify URI: an album, a playlist, an artist, a track, a show or an episode
            "playUri" => !music && spotify_uri(&value),
            _ => false,
        };
    if !ok {
        return Err("unsupported".into());
    }
    let out = tauri::async_runtime::spawn_blocking(move || jxa(CONTROL, &[app, cmd, value]))
        .await
        .map_err(err)?;
    if out == "ok" {
        Ok(())
    } else {
        Err(if out.is_empty() { "no answer".into() } else { out })
    }
}

#[tauri::command]
async fn music_playlists() -> CmdResult<serde_json::Value> {
    let s = tauri::async_runtime::spawn_blocking(move || jxa(PLAYLISTS, &[])).await.map_err(err)?;
    Ok(serde_json::from_str(&s).unwrap_or_else(|_| serde_json::json!([])))
}

#[tauri::command]
async fn play_queue_item(app: String, index: u32) -> CmdResult<()> {
    if app != "Music" || index < 1 {
        return Err("unsupported".into());
    }
    tauri::async_runtime::spawn_blocking(move || jxa(CONTROL, &["Music".into(), "playIndex".into(), index.to_string()]))
        .await
        .map_err(err)?;
    Ok(())
}

/// Open System Settings › Privacy & Security at the given pane.
#[tauri::command]
fn open_privacy(pane: String) -> CmdResult<()> {
    let anchor = match pane.as_str() {
        "audio" => "Privacy_AudioCapture",
        "screen" => "Privacy_ScreenCapture",
        "microphone" => "Privacy_Microphone",
        "automation" => "Privacy_Automation",
        _ => return Err("unknown pane".into()),
    };
    if cfg!(target_os = "macos") {
        Command::new("/usr/bin/open")
            .arg(format!("x-apple.systempreferences:com.apple.preference.security?{anchor}"))
            .spawn()
            .map_err(err)?;
    }
    Ok(())
}

// ------------------------------------------------------------------------------------ window

/// Keep the window above other apps, on every Space.
#[tauri::command]
fn set_pinned(window: WebviewWindow, on: bool) -> CmdResult<()> {
    window.set_always_on_top(on).map_err(err)?;
    window.set_visible_on_all_workspaces(on).map_err(err)?;
    Ok(())
}

// ------------------------------------------------------------------------------------ app

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // remember window size and position between launches
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(tauri_plugin_window_state::StateFlags::SIZE | tauri_plugin_window_state::StateFlags::POSITION)
                .build(),
        )
        .manage(CaptureState::default())
        .manage(ExportState::default())
        .invoke_handler(tauri::generate_handler![
            pick_audio,
            expand_paths,
            read_file,
            save_text,
            open_text,
            save_bytes,
            export_open,
            export_write,
            export_close,
            start_system_audio,
            stop_system_audio,
            now_playing,
            control_value,
            music_playlists,
            control,
            play_queue_item,
            open_privacy,
            set_pinned,
        ])
        .setup(|app| {
            // keep visuals running while the window is in the background
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_focus();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Pulsedrop");
}
