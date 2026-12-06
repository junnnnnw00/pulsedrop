import './styles.css';
import { Library, type PresetInfo } from './director/library';
import { Director, type DirectorMode, type TransitionStyle } from './director/director';
import { Engine } from './engine/engine';
import { LiveAudio } from './audio/live';
import { NUM_LOG_BANDS } from './audio/features';
import type { LevelsMode, MusicFrame } from './audio/music';
import { exportVideo, estimateExport, type ExportOptions } from './export/exporter';
import { KnownTrack } from './audio/known';
import { withGrid, type TrackAnalysis } from './audio/offline';
import { HeardSession } from './audio/heard';
import { loadHeard, loadUserPresets, saveHeard } from './store';
import { Playlist, displayName, fmtTime, mimeFor, AUDIO_EXT, type Track } from './player/playlist';
import { TouchInput } from './engine/touch';
import { PresetEditor, resolveUser } from './editor';
import { native, isApp, isMacApp, isWinApp, type AppPlaylist, type NowPlaying } from './platform';
import { nn } from './audio/nn';
import { t, count, setText, setAttrT, localizeDom, resolveLang, setLang, type LangSetting } from './i18n';

// ================================================================ settings
type Quality = 'auto' | 'high' | 'medium' | 'low';
interface Settings {
  mode: DirectorMode;
  style: TransitionStyle;
  pace: number;
  favoritesOnly: boolean;
  hardCuts: boolean;
  boost: number;
  levels: LevelsMode;
  syncMs: number;
  quality: Quality;
  showName: boolean;
  showFps: boolean;
  volume: number;
  lang: LangSetting;
  /** who finds the beat: the learned model (Beat This! Live) or the built-in signal processing */
  beats: 'model' | 'dsp';
  /** app: always on top */
  pinned: boolean;
  /** app: window size to return to from mini (M) */
  prevSize?: { width: number; height: number };
  bar?: { x: number; y: number };
  ex: { aspect: string; res: string; fps: string; quality: string; title: boolean; disk: boolean };
}
const DEFAULTS: Settings = {
  mode: 'auto', style: 'smooth', pace: 1, favoritesOnly: false, hardCuts: true, boost: 0.5, levels: 'enhanced',
  syncMs: 0, quality: 'auto', showName: true, showFps: false, volume: 1, pinned: false, lang: 'auto', beats: 'model',
  ex: { aspect: '16:9', res: '1080', fps: '60', quality: 'high', title: true, disk: false },
};
const KEY = 'pulsedrop.settings.v1';
let S: Settings = DEFAULTS;
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  S = { ...DEFAULTS, ...saved, ex: { ...DEFAULTS.ex, ...(saved.ex || {}) } };
} catch { /* storage unavailable */ }
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* ignore */ }
};

// ================================================================ dom helpers
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('stage');
let toastTimer = 0;
function toast(msg: string, ms = 5000) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  const bar = barRect();
  t.style.left = `${Math.max(8, bar.left)}px`;
  t.style.bottom = bar.top > innerHeight / 2 ? `${innerHeight - bar.top + 6}px` : 'auto';
  t.style.top = bar.top > innerHeight / 2 ? 'auto' : `${bar.bottom + 6}px`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), ms);
}

// ================================================================ core objects
const lib = new Library();
let editor: PresetEditor | null = null;
const live = new LiveAudio();
let engine: Engine;
let director: Director;
let exporting = false;

const dpr = Math.min(2, window.devicePixelRatio || 1);
let scale = dpr > 1 ? 0.75 : 1;
const MAX_PIXELS = 3_700_000;
function qualityScale() {
  if (S.quality === 'high') return 1;
  if (S.quality === 'medium') return 0.75;
  if (S.quality === 'low') return 0.5;
  return scale;
}
/** the window the canvas lives in: the page, or a Document Picture-in-Picture window */
let host: Window = window;
let rafId = 0;
function applySize() {
  let w = host.innerWidth * dpr * qualityScale();
  let h = host.innerHeight * dpr * qualityScale();
  const px = w * h;
  if (px > MAX_PIXELS) {
    const k = Math.sqrt(MAX_PIXELS / px);
    w *= k;
    h *= k;
  }
  engine.resize(w, h);
  const mesh = S.quality === 'high' ? [64, 48] : S.quality === 'low' ? [40, 30] : [48, 36];
  if (h > w) mesh.reverse(); // portrait window: more cells along the long side
  engine.setMesh(mesh[0], mesh[1]);
}

// ================================================================ LCD: ticker, spectrum, beat LEDs
const tickerEl = $('tickerText');
let tickerSrc = '';
function ticker(text: string) {
  if (text === tickerSrc) return;
  tickerSrc = text;
  tickerEl.classList.remove('scroll');
  tickerEl.textContent = text;
  requestAnimationFrame(() => {
    const box = tickerEl.parentElement!;
    if (tickerEl.scrollWidth <= box.clientWidth + 1) return;
    // Winamp-style endless scroll: "text  ***  text", shifted by whole pixels
    const sep = '  ***  ';
    tickerEl.textContent = text + sep;
    const w = tickerEl.scrollWidth;
    tickerEl.textContent = text + sep + text + sep;
    tickerEl.style.setProperty('--shift', `-${w}px`);
    tickerEl.style.setProperty('--steps', String(Math.round(w / 2)));
    tickerEl.style.setProperty('--dur', `${(w / 30 / 0.75).toFixed(1)}s`); // a quarter of the round is the hold at the start
    tickerEl.classList.add('scroll');
  });
}

const spec = $<HTMLCanvasElement>('spec');
const sctx = spec.getContext('2d')!;
const SPEC_H = spec.height;
// Winamp base-skin spectrum colours, top (red) → bottom (green)
const VIS = ['#ef3110', '#ce2910', '#d65a00', '#d66600', '#d68100', '#d69900', '#c6aa00', '#a6b500', '#84c600', '#5ece10', '#29ce10', '#2ab510', '#1ea510', '#189410'];
const specVal = new Float32Array(NUM_LOG_BANDS);
const specPeak = new Float32Array(NUM_LOG_BANDS);
const specMax = new Float32Array(NUM_LOG_BANDS).fill(-3);
function drawSpectrum(dt: number) {
  sctx.clearRect(0, 0, spec.width, SPEC_H);
  const bands = live.analyzer?.hop.out.logBands;
  for (let b = 0; b < NUM_LOG_BANDS; b++) {
    let v = 0;
    if (bands && !mf.silence) {
      const lb = bands[b];
      specMax[b] = Math.max(lb, specMax[b] - dt * 0.25);
      v = Math.max(0, Math.min(1, (lb - (specMax[b] - 3)) / 3));
    }
    specVal[b] = Math.max(v, specVal[b] - dt * 3.2);
    specPeak[b] = Math.max(specVal[b], specPeak[b] - dt * 0.9);
    const h = Math.round(specVal[b] * SPEC_H);
    const x = b * 4;
    for (let y = 0; y < h; y++) {
      sctx.fillStyle = VIS[VIS.length - 1 - y] ?? VIS[0];
      sctx.fillRect(x, SPEC_H - 1 - y, 3, 1);
    }
    const py = Math.round(specPeak[b] * (SPEC_H - 1));
    if (py > 0) {
      sctx.fillStyle = '#9c9cae';
      sctx.fillRect(x, SPEC_H - 1 - py, 3, 1);
    }
  }
}

const ledBox = document.querySelector<HTMLElement>('.leds')!;
let leds = Array.from(ledBox.querySelectorAll<HTMLElement>('i'));
let ledCount = 4;
let tagShown = '';
leds[0].classList.add('down');

// ================================================================ preset change → OSD + ticker
let osdTimer = 0;
let presetTicker = 'PULSEDROP';
function showPreset(inf: PresetInfo) {
  const name = inf.name.replace(/^[_\s]+/, '');
  presetTicker = `${inf.i + 1}. ${name}`;
  updateTicker();
  if (S.showName) {
    const o = $('osd');
    $('osdName').textContent = name;
    o.classList.add('show');
    clearTimeout(osdTimer);
    osdTimer = window.setTimeout(() => o.classList.remove('show'), 3200);
  }
  $('bFav').setAttribute('aria-pressed', String(lib.isFav(inf.i)));
  markCurrentInList();
}

// ================================================================ idle frame (no input yet)
const idle: MusicFrame = {
  t: 0, bass: 1, mid: 1, treb: 1, bass_att: 1, mid_att: 1, treb_att: 1, bpm: 0, beatConf: 0, beatPhase: 0,
  beatIndex: 0, barBeat: 0, beatsPerBar: 4, beatPulse: 0, barPulse: 0, flash: 0, energy: 0.35, level: 0.3, brightness: 0.5,
  percussive: 0.2, silence: false, section: '', meter: '4/4',
};
const mf = { ...idle } as MusicFrame;

// ================================================================ touch / mouse play
const touch = new TouchInput(canvas);
if (native) touch.onDragWindow = () => native!.startDrag();
touch.onDoubleTap = (type) => {
  if (type === 'mouse') toggleFull();
  else director.hardCut();
};

// ================================================================ render loop
let last = performance.now();
let emaDt = 16.7;
const deltas: number[] = [];
let refreshMs = 16.7;
let slowFor = 0, fastFor = 0, cooldown = 0;
let fpsShown = 0, fpsAcc = 0, fpsN = 0, hudT = 0;
const eventLog: string[] = [];

function loop(now: number) {
  rafId = host.requestAnimationFrame(loop);
  const dt = Math.min(250, now - last);
  last = now;
  if (exporting) return; // give the GPU to the exporter

  // refresh-rate estimate, then adaptive resolution
  if (deltas.length < 90) {
    deltas.push(dt);
    if (deltas.length === 90) refreshMs = [...deltas].sort((a, b) => a - b)[45];
  }
  emaDt += 0.08 * (dt - emaDt);
  if (S.quality === 'auto' && deltas.length >= 90) {
    cooldown -= dt;
    if (emaDt > refreshMs * 1.2) { slowFor += dt; fastFor = 0; } else if (emaDt < refreshMs * 1.06) { fastFor += dt; slowFor = 0; } else { slowFor = fastFor = 0; }
    if (cooldown <= 0 && slowFor > 1500 && scale > 0.45) {
      scale = Math.max(0.45, scale * 0.86);
      applySize();
      slowFor = 0;
      cooldown = 2500;
    } else if (cooldown <= 0 && fastFor > 6000 && scale < 1) {
      scale = Math.min(1, scale * 1.08);
      applySize();
      fastFor = 0;
      cooldown = 4000;
    }
  }

  let frame: MusicFrame;
  let events: any[] = [];
  if (live.analyzer) {
    const t = live.visualTime(S.syncMs / 1000);
    const fileK = live.kind === 'file' && live.media ? known : null;
    // a file that was analysed ahead: its own beats, bars and sections instead of what is guessed while it plays
    if (fileK) fileK.sync(live.visualTime(0) - live.autoOffset, live.media!.currentTime, live.media!.paused);
    // …or a song that was heard before (Spotify, Apple Music, any player): the analysis kept from last time
    const k = fileK ?? (live.kind !== 'file' ? heard.frame(live.visualTime(0) - live.autoOffset) : null);
    if (k) {
      if (live.analyzer.beatSource !== k) live.analyzer.beatSource = k;
    } else if (live.analyzer.beatSource !== live.analyzer.tracker) live.analyzer.beatSource = live.analyzer.tracker;
    frame = live.analyzer.frameAt(t, S.levels, mf);
    events = live.analyzer.drainEvents();
    // no player to say so: a song that the analyzer heard begin starts a new recording
    if (live.kind !== 'file' && !npKey && events.some((e) => e.type === 'song')) heard.song(null);
    if (k) {
      // the live analyzer's guesses about sections are not needed; a new song is still a new song
      events = events.filter((e) => e.type === 'song' && (!fileK || live.media!.currentTime < 3)).concat(k.events(t));
      frame.section = k.section()?.label ?? '';
      if (k.silent) frame.silence = true;
    }
    for (const ev of events) eventLog.push(`${ev.type}@${ev.t.toFixed(2)}`);
    const gain = live.waveform();
    engine.setWaveform(live.waveL, live.waveR, gain);
  } else {
    idle.t = now / 1000;
    frame = idle;
  }
  touch.update(dt / 1000);
  director.update(frame, events);
  engine.render(frame);

  fpsAcc += dt;
  fpsN++;
  const barVisible = !document.body.classList.contains('idle') && !document.body.classList.contains('bare');
  if (barVisible) {
    const on = frame.beatConf > 0.25 ? frame.barBeat : -1;
    // one LED per beat of the bar: 3 for a waltz, 4 in common time, 3 for 7/8 counted 2+2+3 …
    const nLed = Math.max(2, Math.min(7, frame.beatsPerBar || 4));
    if (nLed !== ledCount) {
      ledCount = nLed;
      ledBox.replaceChildren(...Array.from({ length: nLed }, (_, i) => {
        const el = document.createElement('i');
        if (i === 0) el.className = 'down';
        return el;
      }));
      leds = Array.from(ledBox.children) as HTMLElement[];
    }
    for (let i = 0; i < nLed; i++) leds[i].classList.toggle('on', i === on && frame.beatPulse > 0.25);
  }
  if (now - hudT > 33) {
    const hdt = (now - hudT) / 1000;
    hudT = now;
    if (barVisible) {
      drawSpectrum(Math.min(0.2, hdt));
      const locked = frame.bpm > 0 && frame.beatConf > 0.25;
      $('bpm').innerHTML = locked ? `${Math.round(frame.bpm)}<small>BPM</small>` : '---';
      // source tag doubles as a readout of what the analyzer hears: meter and section letter
      const tag = locked ? frame.meter : SRC_TAG[live.kind] ?? '';
      if (tag !== tagShown) $('srcTag').textContent = tagShown = tag;
      updateSeek();
    }
    if (fpsN > 20) {
      fpsShown = 1000 / (fpsAcc / fpsN);
      fpsAcc = fpsN = 0;
    }
    $('fpsOsd').textContent = S.showFps ? `${Math.round(fpsShown)} FPS  ${engine.width}x${engine.height}` : '';
  }
}

// ================================================================ sources
async function startSource(kind: string) {
  try {
    if (kind === 'display') await live.startDisplay();
    else if (kind === 'device') {
      await live.startDevice();
      await fillDevices();
    } else if (kind === 'file') {
      if (native) {
        const added = afterAdd(pl.addPaths(await native.pickAudio('files')));
        if (added.length) playIndex(pl.tracks.indexOf(added[0]));
      } else $<HTMLInputElement>('filePick').click();
      return;
    } else if (kind === 'export') {
      openWin('exportDlg');
      return;
    }
    sourceStarted();
  } catch (e: any) {
    sourceError(e);
  }
}

function sourceError(e: any) {
  console.warn(e);
  const name = e?.name || '';
  if (name === 'NoSystemAudioPermission') {
    toast(t('시스템 오디오 녹음 권한이 꺼져 있어요. 시스템 설정 › 개인정보 보호 및 보안 › 화면 및 시스템 오디오 녹음 › 시스템 오디오 녹음 전용에서 Pulsedrop을 켠 뒤 다시 시도하세요.'), 12000);
    native?.openPrivacySettings('audio');
    return;
  }
  if (name === 'SystemAudioUnsupported') {
    toast(t('시스템 오디오를 바로 받으려면 macOS 14.2 이상이 필요해요. BlackHole 같은 루프백 장치를 ‘입력 장치’로 연결하면 이전 버전에서도 됩니다.'), 12000);
    return;
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    const mac = /Mac/.test(navigator.platform);
    toast(
      mac
        ? t('권한이 막혀 있어요. 시스템 설정 › 개인정보 보호 및 보안 › 화면 및 시스템 오디오 녹음(마이크는 ‘마이크’)에서 브라우저를 켜고 다시 시도하세요.')
        : t('권한이 거부됐어요. 주소창의 사이트 권한에서 허용한 뒤 다시 시도하세요.'),
      9000
    );
  } else if (name !== 'AbortError') {
    toast(e?.message || String(e), 8000);
  }
}

const SRC_TAG: Record<string, string> = { display: isMacApp ? 'MAC' : isWinApp ? 'PC' : 'SYS', device: 'IN', file: 'FILE', none: '' };
function sourceStarted() {
  closeWin('start');
  document.body.classList.remove('starting');
  $('srcTag').textContent = SRC_TAG[live.kind] ?? '';
  $('srcLabel').textContent = live.label ? t('지금: {label}', { label: live.label }) : '';
  document.querySelectorAll<HTMLButtonElement>('#srcSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.src === live.kind)));
  $('deviceSel').hidden = live.kind !== 'device';
  if (live.kind !== 'display') np = null;
  syncTransport();
  updateTicker();
  wake();
}

// ================================================================ player (Winamp-style playlist)
const pl = new Playlist();
let lastFile: File | null = null;

// ---- songs analysed ahead: the one playing, then the one that comes next
/** the analysis of the file that is playing, once it is ready */
let known: KnownTrack | null = null;
// music that is only heard: recorded, read again by the whole-song model, remembered (see audio/heard.ts)
const heard = new HeardSession({
  analyse: async (mono, sr) => (S.beats !== 'model' || nnState !== 'ready' || exporting ? null : (await nn.track(mono, sr)).analysis),
  load: loadHeard,
  save: saveHeard,
  revive: withGrid,
  strip: ({ grid: _grid, ...d }) => d,
});
const analyses = new Map<string, Promise<TrackAnalysis | null>>();
const AHEAD_MAX_SEC = 30 * 60; // longer files are followed live (a decoded hour does not fit in memory)
let aheadBusy: Promise<unknown> = Promise.resolve();
function analyseAhead(tr: Track): Promise<TrackAnalysis | null> {
  let p = analyses.get(tr.id);
  if (p) return p;
  // one at a time, in the order asked
  p = aheadBusy.then(async () => {
    if (S.beats !== 'model' || nnState !== 'ready' || exporting) return null;
    if (tr.duration > AHEAD_MAX_SEC) return null;
    const f = await pl.load(tr);
    const ac = new OfflineAudioContext(2, 1, 44100);
    const audio = await ac.decodeAudioData(await f.arrayBuffer());
    if (audio.duration > AHEAD_MAX_SEC) return null;
    const L = audio.getChannelData(0), R = audio.numberOfChannels > 1 ? audio.getChannelData(1) : L;
    const mono = new Float32Array(L.length);
    // in pieces, so the picture does not miss a frame over it
    for (let a = 0; a < L.length; a += 1 << 19) {
      const b = Math.min(L.length, a + (1 << 19));
      for (let i = a; i < b; i++) mono[i] = 0.5 * (L[i] + R[i]);
      await new Promise((r) => setTimeout(r, 0));
    }
    return (await nn.track(mono, audio.sampleRate)).analysis;
  }).catch((e) => {
    console.warn('analysis ahead failed:', e);
    return null;
  });
  aheadBusy = p;
  analyses.set(tr.id, p);
  // a "not now" (model still loading, export running) may be asked again later
  p.then((a) => {
    if (!a && analyses.get(tr.id) === p) analyses.delete(tr.id);
  });
  if (analyses.size > 60) analyses.delete(analyses.keys().next().value!);
  return p;
}
function useAnalysisOf(tr: Track) {
  known = null;
  applyBeatEngine();
  analyseAhead(tr).then((a) => {
    if (pl.track !== tr || live.kind !== 'file') return;
    if (a) {
      known = new KnownTrack(a);
      applyBeatEngine();
    }
    // …and the song after this one, while this one plays
    const save = pl.current;
    const nx = pl.nextIndex(true);
    pl.current = save;
    if (nx >= 0 && pl.tracks[nx] && pl.tracks[nx] !== tr) analyseAhead(pl.tracks[nx]);
  });
}
let playToken = 0;
async function playIndex(i: number) {
  const t = pl.tracks[i];
  if (!t) return;
  const token = ++playToken;
  pl.setCurrent(i);
  try {
    const f = await pl.load(t);
    if (token !== playToken) return; // a newer request won
    lastFile = f;
    known = null;
    await live.startFile(f, displayName(t));
    useAnalysisOf(t);
    live.volume = S.volume;
    sourceStarted();
    if ('mediaSession' in navigator) {
      // macOS Now Playing / Control Center / media keys
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album });
    }
  } catch (e: any) {
    toast(`${displayName(t)}: ${e?.message || e}`, 6000);
  }
}
async function playFile(file: File) {
  const added = pl.addFiles([file]);
  if (added.length) playIndex(pl.tracks.indexOf(added[0]));
}
live.onTrack = (title) => {
  live.analyzer?.newSong();
  engine.songTitle(title);
  updateTicker();
};
live.onEnded = () => {
  if (live.kind === 'file') {
    const n = pl.nextIndex(true);
    if (n >= 0) playIndex(n);
    else updateTicker();
  } else toast(t('소리 공유가 끝났어요. OPT › 소리에서 다시 연결하세요.'));
};
function hasLocal() {
  return live.kind === 'file' && !!live.media;
}
function transport(cmd: 'prev' | 'play' | 'pause' | 'stop' | 'next') {
  if (np && live.kind === 'display' && native) {
    const map = { prev: 'previous', play: 'play', pause: 'playpause', stop: 'stop', next: 'next' } as const;
    native.control(np.app, map[cmd]).then(() => setTimeout(pollNowPlaying, 250));
    return;
  }
  const m = live.media;
  if (cmd === 'play') {
    if (hasLocal() && m) {
      if (m.paused) m.play();
      else m.currentTime = 0; // Winamp: Play while playing restarts the track
    } else if (pl.tracks.length) playIndex(Math.max(0, pl.current));
    else openWin('playlist');
  } else if (cmd === 'pause') {
    if (m && hasLocal()) m.paused ? m.play() : m.pause();
  } else if (cmd === 'stop') {
    if (m && hasLocal()) {
      m.pause();
      m.currentTime = 0;
    }
  } else if (cmd === 'next') {
    const n = pl.nextIndex(false);
    if (n >= 0) playIndex(n);
  } else if (cmd === 'prev') {
    if (m && hasLocal() && m.currentTime > 3) m.currentTime = 0;
    else {
      const n = pl.prevIndex();
      if (n >= 0) playIndex(n);
    }
  }
  syncTransport();
}
function syncTransport() {
  const usable = hasLocal() || pl.tracks.length > 0 || (!!np && live.kind === 'display');
  $('transport').classList.toggle('off', !usable);
  const showSeek = hasLocal() || (!!np && live.kind === 'display' && np.duration > 0);
  $('seekRow').hidden = !showSeek;
  const remote = !!np && live.kind === 'display';
  $<HTMLInputElement>('seek').disabled = !(hasLocal() || remote);
  $('vol').hidden = !(hasLocal() || (remote && np!.volume !== undefined));
  syncModes();
}
/** the player that the transport acts on when the sound comes from Apple Music or Spotify */
const remoteApp = () => (np && live.kind === 'display' && native ? np : null);
function remoteSet(cmd: 'seek' | 'volume' | 'shuffle' | 'repeat' | 'love' | 'playPlaylist' | 'addTo' | 'playUri', value: string, poll = true) {
  const r = remoteApp();
  if (!r) return Promise.resolve(false);
  return native!.controlValue(r.app, cmd, value).then(
    () => {
      if (poll) setTimeout(pollNowPlaying, 250);
      return true;
    },
    (e) => {
      console.warn('player control', cmd, e);
      return false;
    },
  );
}
/** shuffle and repeat buttons show the player's own state while it is the source */
function syncModes() {
  const r = remoteApp();
  const shuffle = r ? !!r.shuffle : pl.shuffle;
  const repeat = r ? r.repeat ?? 'off' : pl.repeat;
  $('pShuf').setAttribute('aria-pressed', String(shuffle));
  $('pRep').setAttribute('aria-pressed', String(repeat !== 'off'));
  $('pRepText').textContent = repeat === 'one' ? 'REP 1' : 'REP';
}
function updateTicker() {
  const t = pl.track;
  if (hasLocal() && t) ticker(`${pl.current + 1}. ${displayName(t)}${t.duration ? ` (${fmtTime(t.duration)})` : ''}`);
  else if (np && live.kind === 'display') ticker(`${np.artist ? np.artist + ' - ' : ''}${np.title}  [${np.app === 'Music' ? 'Apple Music' : 'Spotify'}]`);
  else ticker(presetTicker);
}
for (const [id, cmd] of [['tPrev', 'prev'], ['tPlay', 'play'], ['tPause', 'pause'], ['tStop', 'stop'], ['tNext', 'next']] as const) {
  $(id).addEventListener('click', () => transport(cmd));
}
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const h: [MediaSessionAction, () => void][] = [
    ['play', () => transport('play')],
    ['pause', () => transport('pause')],
    ['stop', () => transport('stop')],
    ['previoustrack', () => transport('prev')],
    ['nexttrack', () => transport('next')],
  ];
  for (const [a, fn] of h) {
    try {
      ms.setActionHandler(a, fn);
    } catch {
      /* unsupported action */
    }
  }
}

// ---- now playing from Apple Music / Spotify (macOS app, system-audio mode)
let np: NowPlaying | null = null;
let npKey = '';
let npTimer = 0;
let wasRemote = false;
let quietFrom = 0;
let quietTold = '';
async function pollNowPlaying() {
  if (!native || !isMacApp || live.kind !== 'display') return;
  try {
    const key = npKey;
    const list = await native.nowPlaying(false);
    const cur = list.find((x) => x.state === 'playing') ?? list[0] ?? null;
    const k = cur ? `${cur.app}|${cur.artist}|${cur.title}` : '';
    if (cur && k !== key && cur.app === 'Music') {
      const withQ = await native.nowPlaying(true);
      const q = withQ.find((x) => x.app === 'Music');
      if (q) cur.queue = q.queue;
    } else if (cur && np && k === key) cur.queue = np.queue;
    const changed = k !== npKey;
    np = cur;
    npKey = k;
    // the player says it is playing but nothing is heard here: most often it is playing on another device
    // (Spotify Connect, AirPlay), and then there is nothing to follow
    if (cur && cur.state === 'playing' && mf.silence) {
      quietFrom ||= performance.now();
      if (performance.now() - quietFrom > 10000 && quietTold !== k) {
        quietTold = k;
        toast(t('{app}에서 재생 중인데 Pulsedrop에 소리가 들어오지 않습니다. 휴대폰 같은 다른 기기로 재생 중이거나, 시스템 설정 › 개인정보 보호 및 보안에서 Pulsedrop의 시스템 오디오 녹음 권한이 꺼져 있을 수 있습니다.', { app: cur.app === 'Music' ? 'Apple Music' : 'Spotify' }), 8000);
      }
    } else quietFrom = 0;
    if (changed) heard.song(cur ? { title: cur.title, artist: cur.artist, duration: cur.duration } : null, cur ? cur.position : NaN);
    else if (cur) heard.position(cur.position, cur.state === 'playing');
    if (changed) {
      if (cur && key) live.analyzer?.newSong();
      if (cur && key) engine.songTitle(`${cur.artist ? cur.artist + ' - ' : ''}${cur.title}`);
      renderUpNext();
    }
    updateTicker();
    syncTransport();
    const vol = $<HTMLInputElement>('vol');
    if (cur && !hasLocal() && cur.volume !== undefined && document.activeElement !== vol && performance.now() - volSent > 2000) vol.value = String(cur.volume / 100);
    else if (!cur && wasRemote) vol.value = String(S.volume);
    wasRemote = !!cur;
    if (changed || !$('playlist').hidden) renderUpNext();
  } catch {
    /* app not scriptable / permission denied: keep the preset ticker */
  }
}
if (isMacApp) npTimer = window.setInterval(pollNowPlaying, 1500);
void npTimer;

let appLists: AppPlaylist[] | null = null;
let appListsAt = -1e9;
async function loadAppLists() {
  if (!native || performance.now() - appListsAt < 60000) return;
  appListsAt = performance.now();
  try {
    appLists = await native.musicPlaylists();
  } catch {
    appLists = null;
  }
  fillAppLists();
}
function fillAppLists() {
  const mk = (id: string, first: string, items: AppPlaylist[]) => {
    const sel = $<HTMLSelectElement>(id);
    sel.replaceChildren(new Option(first, ''));
    for (const p of items) sel.add(new Option(p.name, p.id));
    sel.hidden = items.length === 0;
  };
  mk('npPlay', t('재생 목록 틀기…'), appLists ?? []);
  // a smart playlist fills itself: nothing can be added by hand
  mk('npAdd', t('이 곡을 재생 목록에 넣기…'), (appLists ?? []).filter((p) => !p.smart));
}
function renderUpNext() {
  const box = $('upNextBox');
  const r = remoteApp();
  if (!r) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const music = r.app === 'Music';
  $('npLabel').textContent = `${music ? 'APPLE MUSIC' : 'SPOTIFY'}${r.playlist ? ` — ${r.playlist}` : ''}`;
  $('npRow').hidden = !music;
  $('spBox').hidden = music;
  $('npLove').setAttribute('aria-pressed', String(!!r.loved));
  if (music && !$('playlist').hidden) loadAppLists();
  const q = r.queue;
  const hasQ = !!q && q.length >= 2;
  $('upNextLabel').hidden = !hasQ;
  const ol = $('upNext');
  ol.hidden = !hasQ;
  if (!hasQ) return;
  setText($('upNextLabel'), 'UP NEXT — Apple Music 재생 목록 순서 (더블클릭하면 그 곡으로)');
  ol.innerHTML = '';
  for (const it of q!.slice(1, 40)) {
    const li = document.createElement('li');
    li.dataset.i = String(it.i);
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = `${it.i}. ${it.artist ? it.artist + ' - ' : ''}${it.title}`;
    const du = document.createElement('span');
    du.className = 'du';
    du.textContent = fmtTime(it.duration);
    li.append(nm, du);
    ol.appendChild(li);
  }
}
$('npLove').addEventListener('click', () => {
  const r = remoteApp();
  if (!r) return;
  r.loved = !r.loved;
  $('npLove').setAttribute('aria-pressed', String(r.loved));
  remoteSet('love', r.loved ? '1' : '0');
});
$('npPlay').addEventListener('change', (e) => {
  const sel = e.target as HTMLSelectElement;
  if (sel.value) remoteSet('playPlaylist', sel.value);
  sel.value = '';
});
$('npAdd').addEventListener('change', async (e) => {
  const sel = e.target as HTMLSelectElement;
  const name = sel.selectedOptions[0]?.text ?? '';
  if (sel.value) {
    const ok = await remoteSet('addTo', sel.value, false);
    toast(ok ? t('‘{name}’에 넣었습니다.', { name }) : t('넣지 못했습니다. 보관함에 있는 곡만 재생 목록에 넣을 수 있습니다.'), 3500);
  }
  sel.value = '';
});
// Spotify gives scripts no list of playlists, but it plays any link it is handed. Links the user pasted are kept here.
type SpLink = { uri: string; name: string };
const SP_KEY = 'pulsedrop.spotify.links';
let spLinks: SpLink[] = [];
try {
  spLinks = JSON.parse(localStorage.getItem(SP_KEY) || '[]');
} catch { /* storage unavailable */ }
const spSave = () => {
  try { localStorage.setItem(SP_KEY, JSON.stringify(spLinks)); } catch { /* ignore */ }
};
function spotifyUri(text: string): string | null {
  const m = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?|spotify:)(playlist|album|artist|track|show|episode)[/:]([A-Za-z0-9]{22})/.exec(text.trim());
  return m ? `spotify:${m[1]}:${m[2]}` : null;
}
function renderSpLinks(edit = -1) {
  const ol = $('spList');
  ol.replaceChildren();
  spLinks.forEach((l, i) => {
    const li = document.createElement('li');
    li.dataset.i = String(i);
    if (i === edit) {
      const inp = document.createElement('input');
      inp.value = l.name;
      const done = () => {
        if (inp.value.trim()) l.name = inp.value.trim();
        spSave();
        renderSpLinks();
      };
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') done();
        else if (e.key === 'Escape') renderSpLinks();
      });
      inp.addEventListener('blur', done);
      li.append(inp);
      ol.appendChild(li);
      inp.focus();
      inp.select();
      return;
    }
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = l.name;
    const ren = document.createElement('button');
    ren.textContent = '✎';
    ren.dataset.act = 'rename';
    ren.title = t('이름 바꾸기');
    const del = document.createElement('button');
    del.textContent = '×';
    del.dataset.act = 'remove';
    del.title = t('목록에서 지우기');
    li.append(nm, ren, del);
    ol.appendChild(li);
  });
  ol.hidden = spLinks.length === 0;
}
async function spPlay(uri: string) {
  if (!(await remoteSet('playUri', uri))) toast(t('Spotify가 이 링크를 틀지 못했습니다.'), 3500);
}
$('spLink').addEventListener('keydown', async (e) => {
  e.stopPropagation();
  if (e.key !== 'Enter') return;
  const inp = e.target as HTMLInputElement;
  const uri = spotifyUri(inp.value);
  if (!uri) {
    toast(t('Spotify 링크가 아닙니다. Spotify에서 공유 → 링크 복사로 가져온 주소를 넣으세요.'), 4000);
    return;
  }
  inp.value = '';
  spPlay(uri);
  if (spLinks.some((l) => l.uri === uri)) return;
  const [, kind, id] = uri.split(':');
  const link: SpLink = { uri, name: `${kind} ${id.slice(0, 6)}` };
  spLinks.push(link);
  spSave();
  renderSpLinks();
  // the title comes from Spotify's public embed service; a private playlist has none there and keeps the short name
  try {
    const r = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/${kind}/${id}`)}`);
    const title = r.ok ? (await r.json()).title : '';
    if (typeof title === 'string' && title.trim()) {
      link.name = title.trim().slice(0, 120);
      spSave();
      renderSpLinks();
    }
  } catch { /* offline or private: the user can rename it */ }
});
$('spList').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  const li = (e.target as HTMLElement).closest('li[data-i]') as HTMLElement | null;
  if (!b || !li) return;
  const i = +li.dataset.i!;
  if (b.dataset.act === 'rename') renderSpLinks(i);
  else {
    spLinks.splice(i, 1);
    spSave();
    renderSpLinks();
  }
});
$('spList').addEventListener('dblclick', (e) => {
  const el = e.target as HTMLElement;
  const li = el.closest('li[data-i]') as HTMLElement | null;
  if (li && !el.closest('button, input')) spPlay(spLinks[+li.dataset.i!].uri);
});
renderSpLinks();
$('upNext').addEventListener('dblclick', (e) => {
  const li = (e.target as HTMLElement).closest('li[data-i]') as HTMLElement | null;
  if (li && np && native) native.playQueueItem(np.app, +li.dataset.i!).then(() => setTimeout(pollNowPlaying, 300));
});

async function fillDevices() {
  const sel = $<HTMLSelectElement>('deviceSel');
  const devs = await LiveAudio.listInputs();
  sel.innerHTML = '';
  for (const d of devs) {
    const o = document.createElement('option');
    o.value = d.deviceId;
    o.textContent = d.label || t('이름 없는 장치');
    if (d.label && d.label === live.label) o.selected = true;
    sel.appendChild(o);
  }
  sel.hidden = false;
}
$<HTMLSelectElement>('deviceSel').addEventListener('change', async (e) => {
  try {
    await live.startDevice((e.target as HTMLSelectElement).value);
    sourceStarted();
  } catch (err) {
    sourceError(err);
  }
});

document.querySelectorAll<HTMLButtonElement>('[data-src]').forEach((b) => b.addEventListener('click', () => startSource(b.dataset.src!)));
$<HTMLInputElement>('filePick').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) playFile(f);
  (e.target as HTMLInputElement).value = '';
});

// file transport
function fmt(s: number) {
  if (!isFinite(s)) return '0:00';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}
let seeking = false;
function updateSeek() {
  if (hasLocal()) {
    const m = live.media!;
    if (!seeking) $<HTMLInputElement>('seek').value = String(m.duration ? (m.currentTime / m.duration) * 1000 : 0);
    $('time').textContent = `${fmt(m.currentTime)} / ${fmt(m.duration)}`;
  } else if (np && live.kind === 'display' && np.duration > 0) {
    if (!seeking) $<HTMLInputElement>('seek').value = String((np.position / np.duration) * 1000);
    $('time').textContent = `${fmt(np.position)} / ${fmt(np.duration)}`;
    if (np.state === 'playing') np.position = Math.min(np.duration, np.position + 1 / 30);
  }
}
$('seek').addEventListener('input', () => (seeking = true));
$('seek').addEventListener('change', (e) => {
  const m = live.media;
  const f = +(e.target as HTMLInputElement).value / 1000;
  const r = remoteApp();
  if (hasLocal() && m && m.duration) m.currentTime = f * m.duration;
  else if (r && r.duration > 0) {
    r.position = f * r.duration;
    remoteSet('seek', r.position.toFixed(2));
  }
  seeking = false;
});
let volSent = 0, volTimer = 0;
$<HTMLInputElement>('vol').addEventListener('input', (e) => {
  const r = remoteApp();
  if (r && !hasLocal()) {
    // the player's own volume; at most a few commands a second
    r.volume = Math.round(+(e.target as HTMLInputElement).value * 100);
    clearTimeout(volTimer);
    const send = () => {
      volSent = performance.now();
      remoteSet('volume', String(r.volume), false);
    };
    if (performance.now() - volSent > 200) send();
    else volTimer = window.setTimeout(send, 200);
    return;
  }
  S.volume = +(e.target as HTMLInputElement).value;
  live.volume = S.volume;
  save();
});

// drag & drop anywhere
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  if ($('exportDlg').hidden) $('dropHint').hidden = false;
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    $('dropHint').hidden = true;
  }
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('dropHint').hidden = true;
  if (!e.dataTransfer) return;
  if (!$('exportDlg').hidden) {
    const f = e.dataTransfer.files?.[0];
    if (f) setExportFile(f);
    return;
  }
  const added = await addDropped(e.dataTransfer);
  if (added.length && (!hasLocal() || live.media?.paused)) playIndex(pl.tracks.indexOf(added[0]));
});

// macOS app: Finder drags arrive as paths, not as HTML5 drop events
native?.onDragDrop(async (d) => {
  if (d.type === 'over') return;
  if (d.type === 'enter') {
    if ($('exportDlg').hidden) $('dropHint').hidden = false;
    return;
  }
  $('dropHint').hidden = true;
  if (d.type !== 'drop') return;
  try {
    if (!$('exportDlg').hidden) {
      const p = (await native!.expandPaths(d.paths))[0];
      if (p) setExportFile(new File([(await native!.readFile(p)) as BlobPart], p.replace(/^.*\//, ''), { type: mimeFor(p) }));
      return;
    }
    const added = afterAdd(pl.addPaths(await native!.expandPaths(d.paths)));
    if (added.length && (!hasLocal() || live.media?.paused)) playIndex(pl.tracks.indexOf(added[0]));
  } catch (e: any) {
    toast(e?.message || String(e), 6000);
  }
});

/** files or folders dropped from Finder / the desktop → playlist */
async function addDropped(dt: DataTransfer): Promise<Track[]> {
  const files: File[] = [];
  const entries = Array.from(dt.items || []).map((it) => (it as any).webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) {
    const walk = async (en: any): Promise<void> => {
      if (en.isFile) files.push(await new Promise<File>((res, rej) => en.file(res, rej)));
      else if (en.isDirectory) {
        const reader = en.createReader();
        for (;;) {
          const batch: any[] = await new Promise((res, rej) => reader.readEntries(res, rej));
          if (!batch.length) break;
          for (const b of batch) await walk(b);
        }
      }
    };
    for (const en of entries) await walk(en);
  } else files.push(...Array.from(dt.files));
  files.sort((a, b) => ((a as any).webkitRelativePath || a.name).localeCompare((b as any).webkitRelativePath || b.name));
  return afterAdd(pl.addFiles(files.filter((f) => AUDIO_EXT.test(f.name))));
}
function afterAdd(added: Track[]) {
  if (added.length) {
    renderTracks();
    syncTransport();
    let pending = 0;
    pl.tagAll(() => {
      if (!pending) pending = window.setTimeout(() => { pending = 0; renderTracks(); updateTicker(); }, 250);
    }).then(() => { renderTracks(); updateTicker(); });
  }
  return added;
}

// ================================================================ windows (Winamp-style, draggable)
const WIN_BTN: Record<string, string> = { playlist: 'bPl', browser: 'bList', settings: 'bSettings', exportDlg: 'bExport', editor: 'bEdit', help: 'bHelp' };
function barRect() {
  const r = $('bar').getBoundingClientRect();
  const seek = $('seekRow');
  if (seek.hidden) return r;
  const s = seek.getBoundingClientRect();
  return new DOMRect(r.left, Math.min(r.top, s.top), r.width, r.bottom - Math.min(r.top, s.top));
}
/** keep an open window where it is, only nudging it back on screen when its content grows */
function keepOnScreen(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const top = Math.max(8, Math.min(innerHeight - r.height - 8, r.top));
  if (Math.abs(top - r.top) > 0.5) el.style.top = `${Math.round(top)}px`;
}
function placeWin(el: HTMLElement) {
  if (el.dataset.moved) return;
  const bar = barRect();
  const w = el.offsetWidth, h = el.offsetHeight;
  const anchor = el.dataset.anchor;
  let x: number, y: number;
  if (anchor === 'center') {
    x = (innerWidth - w) / 2;
    y = (innerHeight - h) / 2;
  } else {
    x = anchor === 'above-right' ? bar.right - w : bar.left;
    y = bar.top > innerHeight / 2 ? bar.top - h - 6 : bar.bottom + 6;
  }
  el.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - w - 8, x)))}px`;
  el.style.top = `${Math.round(Math.max(8, Math.min(innerHeight - h - 8, y)))}px`;
}
function syncWinButtons() {
  for (const [id, btn] of Object.entries(WIN_BTN)) $(btn).setAttribute('aria-pressed', String(!$(id).hidden));
}
function openWin(id: string) {
  const el = $(id);
  el.style.visibility = 'hidden'; // measure + place before the first paint
  el.hidden = false;
  if (id === 'exportDlg') prepExport();
  placeWin(el);
  el.style.visibility = '';
  syncWinButtons();
  if (id === 'browser') {
    renderList();
    $('search').focus({ preventScroll: true });
  }
  if (id === 'playlist') {
    renderTracks();
    renderUpNext();
  }
  if (id === 'editor') {
    editor?.enter();
    placeWin(el);
  }
  wake();
}
function closeWin(id: string) {
  if (id === 'editor' && !$(id).hidden) editor?.leave();
  $(id).hidden = true;
  syncWinButtons();
}
function toggleWin(id: string) {
  $(id).hidden ? openWin(id) : closeWin(id);
}
document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((b) => b.addEventListener('click', () => closeWin(b.dataset.close!)));

function makeDraggable(handle: HTMLElement, target: HTMLElement, onEnd?: () => void) {
  handle.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const r = target.getBoundingClientRect();
    const ox = e.clientX - r.left, oy = e.clientY - r.top;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const x = Math.max(0, Math.min(innerWidth - r.width, ev.clientX - ox));
      const y = Math.max(0, Math.min(innerHeight - r.height, ev.clientY - oy));
      target.style.left = `${x}px`;
      target.style.top = `${y}px`;
      target.style.bottom = 'auto';
      target.dataset.moved = '1';
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      onEnd?.();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
}
document.querySelectorAll<HTMLElement>('.floating').forEach((w) => makeDraggable(w.querySelector('.titlebar')!, w));
const barEl = $('bar');
makeDraggable($('barGrip'), barEl, () => {
  const r = barEl.getBoundingClientRect();
  S.bar = { x: r.left / innerWidth, y: r.top / innerHeight };
  save();
});
function placeBar() {
  if (!S.bar || innerWidth <= 720) return;
  const r = barEl.getBoundingClientRect();
  barEl.style.left = `${Math.max(0, Math.min(innerWidth - r.width, S.bar.x * innerWidth))}px`;
  barEl.style.top = `${Math.max(0, Math.min(innerHeight - r.height, S.bar.y * innerHeight))}px`;
  barEl.style.bottom = 'auto';
}

// ================================================================ bar buttons
$('bNext').addEventListener('click', () => director.next());
$('bBack').addEventListener('click', () => director.back());
$('bCut').addEventListener('click', () => director.hardCut());
$('bLock').addEventListener('click', () => toggleLock());
$('bFav').addEventListener('click', () => toggleFav());
$('bBan').addEventListener('click', () => banCurrent());
$('bList').addEventListener('click', () => toggleWin('browser'));
$('bPl').addEventListener('click', () => toggleWin('playlist'));
$('bSettings').addEventListener('click', () => toggleWin('settings'));
$('bExport').addEventListener('click', () => toggleWin('exportDlg'));
$('bEdit').addEventListener('click', () => toggleWin('editor'));
$('bHelp').addEventListener('click', () => toggleWin('help'));
$('bPin').addEventListener('click', () => togglePin());
$('bFull').addEventListener('click', () => toggleFull());

function toggleLock() {
  S.mode = S.mode === 'locked' ? 'auto' : 'locked';
  applySettings();
  toast(S.mode === 'locked' ? t('LOCK: 지금 프리셋에 고정. 수동으로만 바뀝니다.') : t('AUTO: 음악에 맞춰 자동 전환합니다.'), 2500);
}
function toggleFav() {
  if (director.current < 0) return;
  const on = lib.toggleFav(director.current);
  $('bFav').setAttribute('aria-pressed', String(on));
  renderList();
}
function banCurrent() {
  if (director.current < 0) return;
  const on = lib.toggleBan(director.current);
  if (on) {
    toast(t('이 프리셋은 자동 선택에서 빠집니다. MD 창의 HID에서 되돌릴 수 있어요.'), 3500);
    director.next();
  }
  renderList();
}
function toggleFull() {
  if (native) native.toggleFullscreen().catch(() => {});
  else if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
}

// ================================================================ always on top (app) / picture-in-picture (web)
const docPip = (window as any).documentPictureInPicture;
const videoPip = !!(document as any).pictureInPictureEnabled && 'captureStream' in HTMLCanvasElement.prototype;
let pipVideo: HTMLVideoElement | null = null;

function setPinUi(on: boolean) {
  $('bPin').setAttribute('aria-pressed', String(on));
  $<HTMLInputElement>('pinned').checked = on;
}
async function setPinned(on: boolean, quiet = false) {
  if (!native) return;
  S.pinned = on;
  save();
  setPinUi(on);
  try {
    await native.setPinned(on);
    if (!quiet) toast(on ? t('항상 위에: 다른 앱을 쓰는 동안에도 이 창이 위에 떠 있어요. (A로 끄기)') : t('항상 위에 꺼짐'), 2600);
  } catch (e: any) {
    toast(t('항상 위에를 켜지 못했어요: {e}', { e: e?.message || e }), 5000);
  }
}
function togglePin() {
  if (native) setPinned(!S.pinned);
  else togglePip();
}

/** move the rendering loop to another window (PiP opens/closes) */
function moveHost(w: Window) {
  host.cancelAnimationFrame(rafId);
  host = w;
  rafId = host.requestAnimationFrame(loop);
  if (engine) applySize();
}
async function togglePip() {
  if (host !== window) {
    host.close();
    return;
  }
  if (pipVideo && (document as any).pictureInPictureElement) {
    await (document as any).exitPictureInPicture();
    return;
  }
  try {
    if (docPip) {
      // Chrome/Edge: the canvas itself moves into a small always-on-top window and keeps its WebGL context
      const pw: Window = await docPip.requestWindow({ width: 480, height: 270 });
      pw.document.title = 'Pulsedrop';
      pw.document.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
      canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:block';
      pw.document.body.append(canvas);
      pw.addEventListener('resize', () => applySize());
      pw.addEventListener('pagehide', () => {
        canvas.style.cssText = '';
        document.body.prepend(canvas);
        $('bPin').setAttribute('aria-pressed', 'false');
        moveHost(window);
      });
      $('bPin').setAttribute('aria-pressed', 'true');
      moveHost(pw);
      toast(t('화면 속 화면으로 띄웠어요. 작은 창을 닫거나 A를 누르면 돌아옵니다.'), 3500);
    } else if (videoPip) {
      // Safari: a video of the canvas
      if (!pipVideo) {
        pipVideo = document.createElement('video');
        pipVideo.muted = true;
        pipVideo.playsInline = true;
        pipVideo.addEventListener('leavepictureinpicture', () => {
          (pipVideo!.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
          pipVideo!.srcObject = null;
          $('bPin').setAttribute('aria-pressed', 'false');
        });
      }
      pipVideo.srcObject = canvas.captureStream(60);
      await pipVideo.play();
      await (pipVideo as any).requestPictureInPicture();
      $('bPin').setAttribute('aria-pressed', 'true');
    } else toast(t('이 브라우저는 화면 속 화면을 지원하지 않아요. Chrome, Edge, Safari에서 쓸 수 있어요.'), 5000);
  } catch (e: any) {
    if (e?.name !== 'AbortError') toast(t('화면 속 화면을 열지 못했어요: {e}', { e: e?.message || e }), 5000);
  }
}

// window size presets (app)
const SIZES: Record<string, [number, number]> = { mini: [400, 225], small: [640, 360], medium: [960, 540], large: [1280, 720] };
async function setWindowSize(k: string) {
  if (!native || !SIZES[k]) return;
  if (k === 'mini') {
    const cur = await native.windowSize();
    if (cur.width > 480) S.prevSize = cur;
    save();
  }
  await native.setWindowSize(...SIZES[k]);
}
async function toggleMini() {
  if (!native) return;
  const cur = await native.windowSize();
  if (cur.width <= 480) {
    const p = S.prevSize ?? { width: 960, height: 540 };
    await native.setWindowSize(p.width, p.height);
  } else setWindowSize('mini');
}
document.querySelectorAll<HTMLButtonElement>('#sizeSeg button').forEach((b) => b.addEventListener('click', () => setWindowSize(b.dataset.size!)));
$<HTMLInputElement>('pinned').addEventListener('change', (e) => setPinned((e.target as HTMLInputElement).checked));

/** small windows: one-row bar, preset and window buttons tucked away (keys still work) */
function applyCompact() {
  document.body.classList.toggle('compact', innerWidth < 600 || innerHeight < 340);
}

// ================================================================ preset list
function renderList() {
  if ($('browser').hidden) return;
  const q = $<HTMLInputElement>('search').value.trim();
  const favOnly = $<HTMLInputElement>('fFav').checked;
  const banOnly = $<HTMLInputElement>('fBan').checked;
  let items = q ? lib.search(q, 5000) : lib.info;
  if (favOnly) items = items.filter((x) => lib.isFav(x.i));
  if (banOnly) items = items.filter((x) => lib.isBanned(x.i));
  else items = items.filter((x) => !x.broken || q);
  const ol = $('plist');
  const frag = document.createDocumentFragment();
  const shown = items.slice(0, 800);
  for (const inf of shown) {
    const li = document.createElement('li');
    li.tabIndex = 0;
    li.dataset.i = String(inf.i);
    if (inf.i === director.current) li.className = 'cur';
    if (lib.isBanned(inf.i)) li.classList.add('banned');
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = `${inf.i + 1}. ${inf.name.replace(/^[_\s]+/, '')}`;
    const mk = document.createElement('span');
    mk.className = 'mk';
    mk.textContent = lib.isFav(inf.i) ? '★' : '';
    li.append(nm, mk);
    frag.appendChild(li);
  }
  ol.innerHTML = '';
  ol.appendChild(frag);
  $('plCount').textContent = items.length > shown.length ? t('{shown} / {total} — 검색으로 좁혀 보세요', { shown: shown.length, total: items.length }) : `${items.length} presets`;
}
function markCurrentInList() {
  document.querySelectorAll('#plist li.cur').forEach((x) => x.classList.remove('cur'));
  document.querySelector(`#plist li[data-i="${director?.current}"]`)?.classList.add('cur');
}
$('plist').addEventListener('dblclick', (e) => {
  const li = (e.target as HTMLElement).closest('li[data-i]') as HTMLElement | null;
  if (li) director.select(+li.dataset.i!);
});
$('plist').addEventListener('click', (e) => {
  // single click also plays (Winamp needed a double click; nobody misses that)
  const li = (e.target as HTMLElement).closest('li[data-i]') as HTMLElement | null;
  if (li) director.select(+li.dataset.i!);
});
$('plist').addEventListener('keydown', (e) => {
  const li = (e.target as HTMLElement).closest('li[data-i]') as HTMLElement | null;
  if (!li) return;
  if (e.key === 'Enter') director.select(+li.dataset.i!);
  else if (e.key === 'ArrowDown') (li.nextElementSibling as HTMLElement | null)?.focus();
  else if (e.key === 'ArrowUp') (li.previousElementSibling as HTMLElement | null)?.focus();
  else return;
  e.preventDefault();
  e.stopPropagation();
});
let searchT = 0;
$('search').addEventListener('input', () => {
  clearTimeout(searchT);
  searchT = window.setTimeout(renderList, 120);
});
$('fFav').addEventListener('change', renderList);
$('fBan').addEventListener('change', renderList);

// ================================================================ playlist window
const selected = new Set<string>();
let anchorId = '';
const tracksEl = $('tracks');
function renderTracks() {
  if ($('playlist').hidden) return;
  const frag = document.createDocumentFragment();
  pl.tracks.forEach((t, i) => {
    const li = document.createElement('li');
    li.dataset.id = t.id;
    li.draggable = true;
    if (i === pl.current) li.classList.add('cur');
    if (selected.has(t.id)) li.classList.add('sel');
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = `${i + 1}. ${displayName(t)}`;
    const du = document.createElement('span');
    du.className = 'du';
    du.textContent = fmtTime(t.duration);
    li.append(nm, du);
    frag.appendChild(li);
  });
  tracksEl.innerHTML = '';
  tracksEl.appendChild(frag);
  tracksEl.tabIndex = 0;
  $('plyEmpty').hidden = pl.tracks.length > 0;
  tracksEl.hidden = pl.tracks.length === 0;
  const tot = pl.totalTime;
  $('plyCount').textContent = pl.tracks.length ? `${pl.tracks.length} tracks${tot ? `  ${fmtTime(tot)}` : ''}` : '';
  syncModes();
  $('pLoad').hidden = !native;
}
pl.onChange = () => {
  renderTracks();
  syncTransport();
};

function rowId(e: Event) {
  return ((e.target as HTMLElement).closest('li[data-id]') as HTMLElement | null)?.dataset.id;
}
tracksEl.addEventListener('click', (e) => {
  const id = rowId(e);
  if (!id) return;
  const me = e as MouseEvent;
  if (me.shiftKey && anchorId) {
    const a = pl.tracks.findIndex((t) => t.id === anchorId);
    const b = pl.tracks.findIndex((t) => t.id === id);
    selected.clear();
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) selected.add(pl.tracks[i].id);
  } else if (me.metaKey || me.ctrlKey) {
    selected.has(id) ? selected.delete(id) : selected.add(id);
    anchorId = id;
  } else {
    selected.clear();
    selected.add(id);
    anchorId = id;
  }
  renderTracks();
});
tracksEl.addEventListener('dblclick', (e) => {
  const id = rowId(e);
  if (id) playIndex(pl.tracks.findIndex((t) => t.id === id));
});
tracksEl.addEventListener('keydown', (e) => {
  const idx = pl.tracks.findIndex((t) => t.id === anchorId);
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (selected.size) pl.remove(new Set(selected));
    selected.clear();
  } else if (e.key === 'Enter' && idx >= 0) playIndex(idx);
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && pl.tracks.length) {
    const n = Math.max(0, Math.min(pl.tracks.length - 1, (idx < 0 ? -1 : idx) + (e.key === 'ArrowDown' ? 1 : -1)));
    selected.clear();
    selected.add(pl.tracks[n].id);
    anchorId = pl.tracks[n].id;
    renderTracks();
    tracksEl.children[n]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'a' && (e.metaKey || e.ctrlKey)) {
    pl.tracks.forEach((t) => selected.add(t.id));
    renderTracks();
  } else return;
  e.preventDefault();
  e.stopPropagation();
});
// drag to reorder (internal) / drop files to add (external)
let dragIds: string[] = [];
tracksEl.addEventListener('dragstart', (e) => {
  const id = rowId(e);
  if (!id) return;
  if (!selected.has(id)) {
    selected.clear();
    selected.add(id);
  }
  dragIds = pl.tracks.filter((t) => selected.has(t.id)).map((t) => t.id);
  e.dataTransfer!.setData('text/x-pulsedrop', dragIds.join(','));
  e.dataTransfer!.effectAllowed = 'move';
});
function dropIndex(e: DragEvent) {
  const li = (e.target as HTMLElement).closest('li[data-id]') as HTMLElement | null;
  tracksEl.querySelectorAll('.drop-before,.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  if (!li) return pl.tracks.length;
  const r = li.getBoundingClientRect();
  const after = e.clientY > r.top + r.height / 2;
  li.classList.add(after ? 'drop-after' : 'drop-before');
  const i = pl.tracks.findIndex((t) => t.id === li.dataset.id);
  return after ? i + 1 : i;
}
const plyBody = $('plyBody');
plyBody.addEventListener('dragover', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (dragIds.length) dropIndex(e);
  else plyBody.classList.add('dragover');
});
plyBody.addEventListener('dragleave', () => plyBody.classList.remove('dragover'));
plyBody.addEventListener('drop', async (e) => {
  e.preventDefault();
  e.stopPropagation();
  dragDepth = 0;
  $('dropHint').hidden = true;
  plyBody.classList.remove('dragover');
  const to = dropIndex(e);
  tracksEl.querySelectorAll('.drop-before,.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  if (dragIds.length) {
    pl.move(dragIds, to);
    dragIds = [];
  } else if (e.dataTransfer) await addDropped(e.dataTransfer);
});
tracksEl.addEventListener('dragend', () => (dragIds = []));

$('pAdd').addEventListener('click', async () => {
  if (native) afterAdd(pl.addPaths(await native.pickAudio('files')));
  else $<HTMLInputElement>('addPick').click();
});
$('pAddDir').addEventListener('click', async () => {
  if (native) afterAdd(pl.addPaths(await native.pickAudio('folder')));
  else $<HTMLInputElement>('addDirPick').click();
});
for (const id of ['addPick', 'addDirPick']) {
  $<HTMLInputElement>(id).addEventListener('change', (e) => {
    const inp = e.target as HTMLInputElement;
    const files = Array.from(inp.files || []).filter((f) => AUDIO_EXT.test(f.name));
    files.sort((a, b) => ((a as any).webkitRelativePath || a.name).localeCompare((b as any).webkitRelativePath || b.name));
    afterAdd(pl.addFiles(files));
    inp.value = '';
  });
}
$('pRem').addEventListener('click', () => {
  if (selected.size) pl.remove(new Set(selected));
  selected.clear();
});
const SORTS = ['title', 'artist', 'path'] as const;
let sortI = 0;
$('pSort').addEventListener('click', () => {
  const k = SORTS[sortI++ % SORTS.length];
  pl.sortBy(k);
  toast(t('정렬: {k}', { k: t(k === 'title' ? '제목' : k === 'artist' ? '아티스트' : '파일 경로') }), 1500);
});
$('pSave').addEventListener('click', async () => {
  const text = pl.toM3U();
  if (native) {
    const p = await native.saveText('Pulsedrop.m3u', text);
    if (p) toast(t('저장했어요: {p}', { p }), 3000);
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'audio/x-mpegurl' }));
    a.download = 'Pulsedrop.m3u';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
});
$('pLoad').addEventListener('click', async () => {
  if (!native) return;
  const r = await native.openText();
  if (r) afterAdd(pl.addPaths(await native.expandPaths(Playlist.parseM3U(r.text, r.path))));
});
$('pShuf').addEventListener('click', () => {
  const r = remoteApp();
  if (!r) return pl.setShuffle(!pl.shuffle);
  r.shuffle = !r.shuffle;
  syncModes();
  remoteSet('shuffle', r.shuffle ? '1' : '0');
});
$('pRep').addEventListener('click', () => {
  const r = remoteApp();
  if (!r) return pl.setRepeat(pl.repeat === 'off' ? 'all' : pl.repeat === 'all' ? 'one' : 'off');
  const now = r.repeat ?? 'off';
  // Spotify only knows on and off
  r.repeat = now === 'off' ? 'all' : now === 'all' && r.app === 'Music' ? 'one' : 'off';
  syncModes();
  remoteSet('repeat', r.repeat);
});

// ================================================================ options window
function bindSeg(selector: string, get: () => string, set: (v: string) => void) {
  const seg = document.querySelector<HTMLElement>(selector)!;
  const sync = () => seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === get())));
  seg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b?.dataset.v) return;
    set(b.dataset.v);
    sync();
    applySettings();
  });
  sync();
  return sync;
}
const segSyncs = [
  bindSeg('[data-setting="mode"]', () => S.mode, (v) => (S.mode = v as DirectorMode)),
  bindSeg('[data-setting="style"]', () => S.style, (v) => (S.style = v as TransitionStyle)),
  bindSeg('[data-setting="levels"]', () => S.levels, (v) => (S.levels = v as LevelsMode)),
  bindSeg('[data-setting="beats"]', () => S.beats, (v) => {
    S.beats = v as Settings['beats'];
    applyBeatEngine();
  }),
  bindSeg('[data-setting="quality"]', () => S.quality, (v) => {
    S.quality = v as Quality;
    if (v === 'auto') scale = dpr > 1 ? 0.75 : 1;
  }),
];
function bindRange(id: string, get: () => number, set: (v: number) => void, out?: string, f?: (v: number) => string) {
  const el = $<HTMLInputElement>(id);
  el.value = String(get());
  const show = () => out && ($(out).textContent = f ? f(get()) : String(get()));
  show();
  el.addEventListener('input', () => {
    set(+el.value);
    show();
    applySettings();
  });
}
bindRange('pace', () => S.pace, (v) => (S.pace = v));
bindRange('boost', () => S.boost, (v) => (S.boost = v), 'boostOut', (v) => `${Math.round(v * 100)}%`);
bindRange('sync', () => S.syncMs, (v) => (S.syncMs = v), 'syncOut', (v) => `${v > 0 ? '+' : ''}${v}ms`);
function bindCheck(id: string, get: () => boolean, set: (v: boolean) => void) {
  const el = $<HTMLInputElement>(id);
  el.checked = get();
  el.addEventListener('change', () => {
    set(el.checked);
    applySettings();
  });
}
bindCheck('favOnly', () => S.favoritesOnly, (v) => (S.favoritesOnly = v));
bindCheck('hardCuts', () => S.hardCuts, (v) => (S.hardCuts = v));
bindCheck('showName', () => S.showName, (v) => (S.showName = v));
bindCheck('showFps', () => S.showFps, (v) => (S.showFps = v));

function applySettings() {
  if (director) Object.assign(director.settings, { mode: S.mode, style: S.style, pace: S.pace, favoritesOnly: S.favoritesOnly, hardCuts: S.hardCuts });
  if (engine) {
    engine.fx.boost = S.boost;
    applySize();
  }
  const locked = S.mode === 'locked';
  $('bLock').setAttribute('aria-pressed', String(!locked));
  $('bLock').querySelector('span')!.textContent = locked ? 'LOCK' : 'AUTO';
  segSyncs.forEach((f) => f());
  $<HTMLInputElement>('boost').value = String(S.boost);
  $('boostOut').textContent = `${Math.round(S.boost * 100)}%`;
  $<HTMLInputElement>('showName').checked = S.showName;
  $<HTMLInputElement>('showFps').checked = S.showFps;
  save();
}

// ================================================================ export window
let exFile: File | null = null;
let exAbort: AbortController | null = null;
let exUrl = '';
let exBlob: Blob | null = null;
// the app's webview can't download blob: links → native save dialog
$('exDownload').addEventListener('click', async (e) => {
  if (!native || !exBlob) return;
  e.preventDefault();
  try {
    const p = await native.saveBytes($<HTMLAnchorElement>('exDownload').download, new Uint8Array(await exBlob.arrayBuffer()));
    if (p) toast(t('저장했어요: {p}', { p }), 4000);
  } catch (err: any) {
    toast(t('저장하지 못했어요: {e}', { e: err?.message || err }), 6000);
  }
});
function prepExport() {
  if (exporting) return;
  $('exForm').hidden = false;
  $('exRun').hidden = true;
  $('exDone').hidden = true;
  if (!exFile && lastFile) setExportFile(lastFile);
  $('exDiskRow').hidden = !canExportToDisk;
  exportNote();
}
// ---- long songs: an export holds the whole song decoded, and the video too unless it is written to disk
const canExportToDisk = !!native || !!(window as any).showSaveFilePicker;
const BIG_FILE = 1e9; // a video above this is written to disk while rendering, when that is possible
let exDuration = 0; // seconds, 0 = not known yet
const gb = (b: number) => (b >= 0.95e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6 / 10) * 10} MB`);
function exportToDisk() {
  if (!canExportToDisk) return false;
  return S.ex.disk || (exDuration > 0 && estimateExport(exDuration, { ...exportSize(), fps: +S.ex.fps, quality: S.ex.quality as any }, true).file > BIG_FILE);
}
function exportNote() {
  const note = $('exNote');
  const disk = $<HTMLInputElement>('exDisk');
  if (!exFile || !exDuration) {
    note.hidden = true;
    disk.disabled = false;
    disk.checked = S.ex.disk;
    return;
  }
  const toDisk = exportToDisk();
  const e = estimateExport(exDuration, { ...exportSize(), fps: +S.ex.fps, quality: S.ex.quality as any }, toDisk);
  const forced = toDisk && !S.ex.disk;
  disk.checked = toDisk;
  disk.disabled = forced;
  const big = e.file > BIG_FILE || e.memory > 1.5e9;
  note.hidden = !big;
  if (!big) return;
  const a = { len: fmt(exDuration), file: gb(e.file), mem: gb(e.memory) };
  note.textContent = toDisk
    ? t('긴 곡이에요 ({len}). 영상은 약 {file}이고, 만드는 동안 메모리를 약 {mem} 써요. 저장 위치를 먼저 고르고 디스크에 바로 기록해요.', a)
    : t('긴 곡이에요 ({len}). 영상 약 {file}를 메모리에 담아 두어서, 만드는 동안 메모리를 약 {mem} 써요. 해상도나 비트레이트를 낮추거나 곡을 나눠 보세요.', a);
}
function setExportFile(f: File) {
  exFile = f;
  $('exFileName').textContent = f.name;
  $<HTMLButtonElement>('exGo').disabled = false;
  // length from the file's header, without decoding it
  exDuration = 0;
  exportNote();
  const probe = new Audio();
  const url = URL.createObjectURL(f);
  const done = () => {
    URL.revokeObjectURL(url);
    probe.removeAttribute('src');
  };
  probe.preload = 'metadata';
  probe.onloadedmetadata = () => {
    if (exFile === f && isFinite(probe.duration)) {
      exDuration = probe.duration;
      exportNote();
    }
    done();
  };
  probe.onerror = done;
  probe.src = url;
}
$('exFile').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) setExportFile(f);
});
const exDrop = $('exDrop');
exDrop.addEventListener('dragover', () => exDrop.classList.add('over'));
exDrop.addEventListener('dragleave', () => exDrop.classList.remove('over'));
exDrop.addEventListener('drop', () => exDrop.classList.remove('over'));
for (const k of ['aspect', 'res', 'fps', 'quality'] as const) bindSeg(`[data-ex="${k}"]`, () => S.ex[k], (v) => ((S.ex[k] = v), exportNote()));
bindCheck('exTitleAnim', () => S.ex.title, (v) => (S.ex.title = v));
bindCheck('exDisk', () => S.ex.disk, (v) => ((S.ex.disk = v), exportNote()));

function exportSize() {
  const short = +S.ex.res;
  const [a, b] = S.ex.aspect.split(':').map(Number);
  let w: number, h: number;
  if (a >= b) {
    h = short;
    w = Math.round((short * a) / b);
  } else {
    w = short;
    h = Math.round((short * b) / a);
  }
  return { width: w & ~1, height: h & ~1 };
}

const PHASES: Record<string, string> = { decode: '오디오 읽는 중', analyze: '박자와 곡 구조 분석 중', render: '렌더링 중', finalize: '파일 마무리 중', done: '완료' };
$('exGo').addEventListener('click', async () => {
  if (!exFile) return;
  const { width, height } = exportSize();
  const o: ExportOptions = {
    width, height, fps: +S.ex.fps, quality: S.ex.quality as any, style: S.style, pace: S.pace, boost: S.boost,
    levels: S.levels, hardCuts: S.hardCuts, favoritesOnly: S.favoritesOnly, songTitle: S.ex.title,
    seed: Math.floor(Math.random() * 1e9), saveToDisk: exportToDisk(),
  };
  $('exForm').hidden = true;
  $('exRun').hidden = false;
  keepOnScreen($('exportDlg'));
  exAbort = new AbortController();
  const wasPlaying = live.media && !live.media.paused;
  live.media?.pause();
  exporting = true;
  try {
    const res = await exportVideo(exFile, lib, o, (p) => {
      $('exPhase').textContent = PHASES[p.phase] ? t(PHASES[p.phase]) : p.phase;
      const overall = p.phase === 'decode' ? 0.01 : p.phase === 'analyze' ? 0.01 + 0.04 * p.p : p.phase === 'render' ? 0.05 + 0.93 * p.p : 0.99;
      $('exBar').style.width = `${(overall * 100).toFixed(1)}%`;
      if (p.phase === 'render' && p.frames) {
        const eta = p.eta !== undefined ? t('  남은 시간 {t}', { t: fmt(p.eta) }) : '';
        $('exDetail').textContent = `${p.frame} / ${p.frames} frames${eta}\n${p.preset ?? ''}`;
      } else $('exDetail').textContent = '';
    }, exAbort.signal);
    $('exRun').hidden = true;
    $('exDone').hidden = false;
    const cuts = res.plan.filter((e) => e.reason === 'drop').length;
    $('exSummary').textContent =
      t('{bpm} BPM {meter}, 구성 {form}, 장면 {p}개 (하드컷 {c}번). {w}×{h} {fps}fps, {codec} + {acodec}.', {
        bpm: Math.round(res.analysis.bpm), meter: res.analysis.meter, p: count(res.plan.length, 'scene'), c: count(cuts, 'hard cut'),
        form: res.analysis.sections.map((x) => x.label).join('').slice(0, 20),
        w: width, h: height, fps: o.fps, codec: res.codec, acodec: res.audioCodec,
      }) + (res.savedTo ? t(' {p}에 저장했어요.', { p: res.savedTo }) : '');
    const vid = $<HTMLVideoElement>('exVideo');
    const a = $<HTMLAnchorElement>('exDownload');
    if (res.blob) {
      if (exUrl) URL.revokeObjectURL(exUrl);
      exUrl = URL.createObjectURL(res.blob);
      vid.style.aspectRatio = `${width} / ${height}`; // no layout jump when metadata arrives
      vid.src = exUrl;
      vid.hidden = false;
      a.href = exUrl;
      a.download = `${exFile.name.replace(/\.[^.]+$/, '')} (Pulsedrop).${res.ext}`;
      exBlob = res.blob;
      a.hidden = false;
    } else {
      vid.hidden = true;
      a.hidden = true;
    }
    vid.onloadedmetadata = () => keepOnScreen($('exportDlg'));
    keepOnScreen($('exportDlg'));
  } catch (e: any) {
    $('exRun').hidden = true;
    $('exForm').hidden = false;
    keepOnScreen($('exportDlg'));
    if (e?.name !== 'AbortError') toast(t('영상 만들기에 실패했어요: {e}', { e: e?.message || e }), 9000);
  } finally {
    exporting = false;
    last = performance.now();
    if (wasPlaying) live.media?.play();
  }
});
$('exCancel').addEventListener('click', () => exAbort?.abort());
$('exAgain').addEventListener('click', () => {
  exFile = null;
  exDuration = 0;
  setText($('exFileName'), '음악 파일을 고르거나 여기에 끌어다 놓으세요');
  $<HTMLButtonElement>('exGo').disabled = true;
  prepExport();
  keepOnScreen($('exportDlg'));
});

// ================================================================ idle / keyboard
let idleT = 0;
function anyWindowOpen() {
  return ['start', 'playlist', 'browser', 'settings', 'exportDlg', 'help'].some((id) => !$(id).hidden);
}
function wake() {
  document.body.classList.remove('idle', 'hide-cursor');
  clearTimeout(idleT);
  idleT = window.setTimeout(() => {
    if (!anyWindowOpen()) document.body.classList.add('idle', 'hide-cursor');
  }, 2600);
}
window.addEventListener('mousemove', wake);
window.addEventListener('pointerdown', wake);

window.addEventListener('keydown', (e) => {
  const tgt = e.target as HTMLInputElement;
  if (tgt.tagName === 'TEXTAREA' || (tgt.tagName === 'INPUT' && tgt.type !== 'range' && tgt.type !== 'checkbox')) {
    if (e.key === 'Escape') tgt.blur();
    return;
  }
  if (tgt.tagName === 'SELECT') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  let handled = true;
  if (k === ' ') director.next();
  else if (k === 'h' || k === 'H') director.hardCut();
  else if (k === 'Backspace') director.back();
  else if (k === 'k' || k === 'K' || k === 'ScrollLock') toggleLock();
  else if (k === 'r' || k === 'R') {
    S.mode = S.mode === 'shuffle' ? 'auto' : 'shuffle';
    applySettings();
    toast(S.mode === 'shuffle' ? t('SHUFFLE: 무작위로 고릅니다.') : t('AUTO: 음악에 맞춰 고릅니다.'), 2000);
  } else if (k === 'l' || k === 'L') toggleWin('browser');
  else if (k === 's' || k === 'S') toggleWin('settings');
  else if (k === 'e' || k === 'E') toggleWin('exportDlg');
  else if (k === 'd' || k === 'D') toggleWin('editor');
  else if (k === '+' || k === '=') toggleFav();
  else if (k === '-' || k === '_') banCurrent();
  else if (k === 'z' || k === 'Z') transport('prev');
  else if (k === 'x' || k === 'X') transport('play');
  else if (k === 'c' || k === 'C') transport('pause');
  else if (k === 'v' || k === 'V') transport('stop');
  else if (k === 'b' || k === 'B') transport('next');
  else if (k === 'p' || k === 'P') toggleWin('playlist');
  else if (k === '[' || k === ']') {
    S.boost = Math.max(0, Math.min(1, Math.round((S.boost + (k === ']' ? 0.1 : -0.1)) * 10) / 10));
    applySettings();
    toast(`BEAT BOOST ${Math.round(S.boost * 100)}%${S.boost === 0 ? t(' (원본 Milkdrop)') : ''}`, 1600);
  } else if (k === 't' || k === 'T') engine.songTitle(live.label || 'Pulsedrop');
  else if (k === 'F4') {
    S.showName = !S.showName;
    applySettings();
  } else if (k === 'F5') {
    S.showFps = !S.showFps;
    applySettings();
  } else if (k === 'f' || k === 'F') toggleFull();
  else if (k === 'u' || k === 'U') document.body.classList.toggle('bare');
  else if (k === 'a' || k === 'A') togglePin();
  else if ((k === 'm' || k === 'M') && native) toggleMini();
  else if (k === 'F1' || k === '?') toggleWin('help');
  else if (k === 'Escape') {
    for (const id of ['help', 'exportDlg', 'editor', 'browser', 'playlist', 'settings', 'start']) {
      if (!$(id).hidden && !(id === 'exportDlg' && exporting)) {
        closeWin(id);
        if (id === 'start') document.body.classList.remove('starting');
        break;
      }
    }
  } else handled = false;
  if (handled) {
    e.preventDefault();
    wake();
  }
});

window.addEventListener('resize', () => {
  applyCompact();
  if (engine && host === window) applySize();
  placeBar();
  document.querySelectorAll<HTMLElement>('.floating').forEach((w) => !w.hidden && placeWin(w));
});

// ================================================================ beat engine (learned model or built-in)
let nnState: 'loading' | 'ready' | 'missing' | 'slow' = 'loading';
function beatsHint() {
  const el = $('beatsHint');
  if (S.beats === 'dsp') setText(el, '내장 신호처리 분석을 씁니다.');
  else if (nnState === 'loading') setText(el, '모델을 불러오는 중…');
  else if (nnState === 'missing') setText(el, '모델 파일을 찾지 못해 내장 분석을 씁니다 (HTML 파일 하나만 연 경우).');
  else if (nnState === 'slow') setText(el, '이 기기에서는 모델이 실시간을 따라가지 못해 내장 분석으로 바꿨어요.');
  else if (nn.msPerFrame > 0) el.textContent = t('Beat This! Live 모델이 박과 마디를 듣습니다 ({ms} ms/프레임).', { ms: nn.msPerFrame.toFixed(1) });
  else setText(el, 'Beat This! Live 모델이 박과 마디를 듣습니다.');
}
/** attach or detach the model on the analyzer that is running now */
function applyBeatEngine() {
  const an = live.analyzer;
  // a song that is known to the end needs no live model
  const want = S.beats === 'model' && nnState === 'ready' && !(known && live.kind === 'file');
  if (an && live.active) {
    if (want && !an.learned) an.useLiveModel(nn.stream(live.sampleRate));
    else if (!want && an.learned) {
      an.useLiveModel(null);
      nn.stopStream();
    }
  }
  beatsHint();
}
live.onAnalyzer = (an, sr) => {
  applyBeatEngine();
  if (live.kind === 'file') heard.detach();
  else {
    heard.attach(an, sr);
    npKey = ''; // the player's song is announced again, to the new recorder
  }
};
live.onDetach = () => {
  known = null;
  heard.detach();
  nn.stopStream();
};
nn.onOverload = () => {
  nnState = 'slow';
  applyBeatEngine();
  toast(t('이 기기에서는 모델이 실시간을 따라가지 못해 내장 분석으로 바꿨어요.'), 6000);
};
nn.load().then(
  () => {
    nnState = 'ready';
    applyBeatEngine();
    if (live.kind === 'file' && pl.track) useAnalysisOf(pl.track);
  },
  (e) => {
    console.info('beat models unavailable, using the built-in tracker:', e?.message ?? e);
    nnState = 'missing';
    beatsHint();
  }
);
window.setInterval(() => S.beats === 'model' && nnState === 'ready' && !$('settings').hidden && beatsHint(), 2000);

// ================================================================ language
const getLangTag = () => (resolveLang(S.lang) === 'en' ? 'en-US' : 'ko-KR');
/** text that depends on the platform or is built from parts */
function localizeDynamic() {
  const intro = $('intro');
  const [a, b] = t('Milkdrop 프리셋 {n}개를 박자에 맞춰 돌립니다. 소리를 어디서 가져올까요?').split('{n}');
  intro.replaceChildren(a, $('presetCount'), b ?? '');
  const first = document.querySelector('.sources [data-src="display"]')!;
  const seg = document.querySelector('#srcSeg [data-src="display"]')!;
  if (isMacApp) {
    setText(first.querySelector('.pl-t')!, '이 Mac에서 나오는 소리');
    setText(first.querySelector('.pl-n')!, '공유 창 없이 바로 연결 (macOS 14.2 이상). 처음 한 번 ‘시스템 오디오 녹음’ 권한을 허용하세요. Apple Music, Spotify 곡 제목도 표시합니다.');
    setText(seg, '이 Mac');
  } else if (isWinApp) {
    setText(first.querySelector('.pl-t')!, '이 PC에서 나오는 소리');
    setText(first.querySelector('.pl-n')!, '공유 창 없이 바로 연결 (WASAPI 루프백). 스피커나 헤드폰으로 나가는 소리를 그대로 받습니다.');
    setText(seg, '이 PC');
  }
  if (isApp) setText($('keyADesc'), '항상 위에 (다른 앱 위에 계속 띄우기)');
  else {
    setAttrT($('bPin'), 'title', '화면 속 화면 (A)');
    setAttrT($('bPin'), 'aria-label', '화면 속 화면');
    setText($('keyADesc'), '화면 속 화면 (작은 창으로 띄워 다른 창 위에 두기)');
  }
}
function applyLanguage() {
  setLang(resolveLang(S.lang));
  localizeDom();
  localizeDynamic();
  if (lib.info.length) $('presetCount').textContent = lib.info.filter((x) => !x.broken).length.toLocaleString(getLangTag());
  renderTracks();
  renderList();
  updateTicker();
  beatsHint();
}
segSyncs.push(
  bindSeg('[data-setting="lang"]', () => S.lang, (v) => {
    S.lang = v as LangSetting;
    applyLanguage();
  })
);
applyLanguage();

// ================================================================ boot
// anything that slips through ends up on screen instead of a silent black window
window.addEventListener('unhandledrejection', (e) => toast(`Error: ${e.reason?.message || e.reason}`, 15000));
window.addEventListener('error', (e) => e.message && toast(`Error: ${e.message}`, 15000));
(async function boot() {
  const gl2 = document.createElement('canvas').getContext('webgl2');
  if (!gl2) {
    toast(t('WebGL2를 쓸 수 없는 브라우저예요. 최신 Chrome, Edge, Safari에서 열어 주세요.'), 60000);
    return;
  }
  document.body.classList.add('starting');
  if (isMacApp) {
    document.body.classList.add('mac-app');
    $('dragStrip').hidden = false;
  }
  if (isApp) {
    $('winSet').hidden = false;
    setPinUi(S.pinned);
    if (S.pinned) setPinned(true, true);
  } else {
    document.querySelectorAll<HTMLElement>('.app-only').forEach((el) => (el.hidden = true));
    if (!docPip && !videoPip) $('bPin').hidden = true;
  }
  applyCompact();
  placeBar();
  renderTracks();
  syncTransport();
  live.volume = S.volume;
  await document.fonts.ready;
  await lib.load();
  $('presetCount').textContent = lib.info.filter((x) => !x.broken).length.toLocaleString(getLangTag());
  engine = new Engine(canvas, { width: 640, height: 360 });
  engine.loadImages(lib.images);
  engine.touch = touch.s;
  director = new Director(lib, engine);
  // presets made in the editor join the library
  editor = new PresetEditor($('editor'), {
    engine, lib,
    current: () => director.current,
    select: (i) => director.select(i, 0),
    hold: (on) => {
      if (on) director.settings.mode = 'locked';
      else applySettings();
    },
    toast: (m) => toast(m, 3500),
    saveFile: async (name, text) => {
      if (native) {
        const p = await native.saveText(name, text);
        if (p) toast(t('저장했어요: {p}', { p }), 3000);
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    },
    libraryChanged: () => renderList(),
  });
  try {
    for (const rec of await loadUserPresets()) {
      const made = resolveUser(lib, rec);
      if (!made) continue;
      lib.putUser(rec.name, made);
      editor.bases.set(rec.name, rec.base);
    }
  } catch (e) {
    console.warn('user presets not loaded', e);
  }
  const switchLog: { t: number; reason: string; name: string }[] = [];
  director.onChange = (_i, inf, reason) => {
    showPreset(inf);
    switchLog.push({ t: +(live.analyzer?.time ?? 0).toFixed(2), reason, name: inf.name });
    if (switchLog.length > 200) switchLog.shift();
  };
  let lastErr = 0;
  engine.onError = (e) => {
    const now = performance.now();
    if (now - lastErr < 500) return; // one swap per failing preset
    lastErr = now;
    console.warn('preset runtime error → skipping', lib.info[director.current]?.name, e);
    director.presetFailed();
  };
  applySettings();
  applySize();
  placeWin($('start'));
  await director.start(idle);
  // …/app/?preset=<name> opens on that preset (the preset list on the website links here)
  const wanted = new URLSearchParams(location.search).get('preset');
  if (wanted) {
    const i = lib.info.findIndex((x) => x.name === wanted && !x.broken);
    if (i >= 0) director.select(i, 0);
  }
  rafId = requestAnimationFrame(loop);
  (window as any).__pulsedrop = { lib, engine, director, live, S, switchLog, eventLog, get known() { return known; }, heard, editor }; // handy in devtools
})();
