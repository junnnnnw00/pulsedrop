import {
  Output, Mp4OutputFormat, MovOutputFormat, WebMOutputFormat, BufferTarget, StreamTarget, CanvasSource, AudioBufferSource,
  canEncodeAudio, canEncodeVideo, QUALITY_HIGH, QUALITY_VERY_HIGH,
} from 'mediabunny';
import { t } from '../i18n';
import { nn } from '../audio/nn';
import { analyzeTrack, type TrackAnalysis } from '../audio/offline';
import { MusicAnalyzer, type LevelsMode } from '../audio/music';
import { Engine, type Prepared } from '../engine/engine';
import { pickPreset, type TransitionStyle } from '../director/director';
import type { Library } from '../director/library';

export interface ExportOptions {
  width: number;
  height: number;
  fps: number;
  quality: 'high' | 'very-high';
  style: TransitionStyle;
  pace: number;
  boost: number;
  levels: LevelsMode;
  hardCuts: boolean;
  favoritesOnly: boolean;
  songTitle: boolean;
  seed: number;
  saveToDisk: boolean; // stream to a file via the File System Access API when available
}

export interface PlanEntry {
  t: number; // when the blend starts
  idx: number;
  blend: number;
  reason: string;
}

export interface ExportProgress {
  phase: 'decode' | 'analyze' | 'render' | 'finalize' | 'done';
  p: number; // 0..1 within phase
  frame?: number;
  frames?: number;
  eta?: number; // seconds
  preset?: string;
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Song-level director: one look per section, phrase changes inside long sections, hard cuts on drops. */
export function planTimeline(an: TrackAnalysis, lib: Library, o: Pick<ExportOptions, 'style' | 'pace' | 'hardCuts' | 'favoritesOnly' | 'seed'>): PlanEntry[] {
  const rnd = mulberry32(o.seed);
  const beat = an.bpm > 0 ? 60 / an.bpm : 0.5;
  const downbeats: number[] = [];
  for (const t of an.bars) downbeats.push(t);
  const chosen: number[] = [];
  const plan: PlanEntry[] = [];
  const blendBeats = (energy: number) => {
    if (o.style === 'classic') return 2.7 / beat;
    if (o.style === 'punchy') return energy > 0.6 ? 1 : energy > 0.35 ? 2 : 4;
    return energy > 0.7 ? 4 : energy > 0.4 ? 8 : 16;
  };
  const choose = (energy: number, brightness: number) => {
    const idx = pickPreset(lib, { energy, brightness, percussive: an.bpm > 0 ? 0.35 + 0.55 * energy : 0.15 }, {
      recent: chosen.slice(-60),
      random: rnd,
      favoritesOnly: o.favoritesOnly,
      temperature: 1.1,
    });
    chosen.push(idx);
    return idx;
  };

  // scenes belong to sections: when the chorus comes back, so does what it looked like
  const scenes = new Map<string, number[]>();
  an.sections.forEach((s, si) => {
    const mine = scenes.get(s.label) ?? [];
    scenes.set(s.label, mine);
    let slot = 0;
    const sceneFor = () => {
      if (slot < mine.length) {
        chosen.push(mine[slot]);
        return mine[slot++];
      }
      const idx = choose(s.energy, s.brightness);
      mine.push(idx);
      slot++;
      return idx;
    };
    // section boundary
    if (si === 0) {
      plan.push({ t: 0, idx: sceneFor(), blend: 0, reason: 'start' });
    } else {
      // a jump in energy gets a cut; a chorus needs less of a jump than anything else
      const drop = o.hardCuts && s.jump > (s.role === 'chorus' ? 0.18 : 0.28);
      const blend = drop ? (o.style === 'smooth' ? 0.25 : 0.15) : Math.min(10, blendBeats(s.energy) * beat);
      // centre smooth blends on the bar line so the new scene "arrives" on the downbeat
      plan.push({ t: Math.max(0, s.t0 - (drop ? 0 : blend * 0.5)), idx: sceneFor(), blend, reason: drop ? 'drop' : s.jump < -0.28 ? 'break' : s.repeat > 0 ? 'return' : 'section' });
    }
    // phrase changes inside long sections
    const phraseBars = Math.max(4, Math.round((s.energy > 0.55 ? 8 : 16) / o.pace));
    const bars = downbeats.filter((d) => d > s.t0 + 0.5 && d < s.t1 - 8);
    for (let b = phraseBars; b < bars.length; b += phraseBars) {
      const blend = Math.min(10, blendBeats(s.energy) * beat);
      plan.push({ t: Math.max(0, bars[b] - blend * 0.5), idx: sceneFor(), blend, reason: 'phrase' });
    }
  });
  // no beat grid (ambient / speech): change every ~30 s with long blends
  if (an.beats.length < 8) {
    for (let t = 30 / o.pace; t < an.duration - 10; t += 30 / o.pace) plan.push({ t, idx: choose(0.3, 0.5), blend: 6, reason: 'time' });
  }
  plan.sort((a, b) => a.t - b.t);
  // drop overlaps: a blend must finish before the next one starts
  const out: PlanEntry[] = [];
  for (const e of plan) {
    const prev = out[out.length - 1];
    if (prev && e.t < prev.t + prev.blend + 2 && e.reason === 'phrase') continue;
    if (prev && prev.idx === e.idx) continue;
    out.push(e);
  }
  return out;
}

export async function pickVideoCodec(width: number, height: number) {
  for (const c of ['avc', 'vp9', 'av1'] as const) {
    if (await canEncodeVideo(c, { width, height })) return c;
  }
  return null;
}

async function waitReady(engine: Engine, p: Prepared) {
  const t0 = performance.now();
  while (!engine.isReady(p) && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 4));
}

/**
 * Song file → MP4. Frame-exact: each video frame is rendered from the audio at its own timestamp,
 * with the offline beat grid (DP beat tracking) and a section-aware preset plan.
 */
export async function exportVideo(
  file: File,
  lib: Library,
  o: ExportOptions,
  onProgress: (p: ExportProgress) => void,
  signal: AbortSignal
): Promise<{ blob?: Blob; ext: string; savedTo?: string; plan: PlanEntry[]; analysis: TrackAnalysis; codec: string; audioCodec: string }> {
  // ---------- output target first (file picker needs the user gesture) ----------
  const vcodec = await pickVideoCodec(o.width, o.height);
  if (!vcodec) throw new Error(t('이 브라우저에서 사용할 수 있는 비디오 인코더가 없어요.'));
  // WebKit before macOS 26 has VideoEncoder but no AudioEncoder → uncompressed PCM in a .mov
  const acodec = (await canEncodeAudio('aac')) ? 'aac' : (await canEncodeAudio('opus')) ? 'opus' : 'pcm-s16';
  const pcm = acodec === 'pcm-s16';
  const useMp4 = !pcm && (vcodec === 'avc' || (vcodec === 'av1' && acodec === 'aac'));
  const ext = pcm ? 'mov' : useMp4 ? 'mp4' : 'webm';
  const mime = pcm ? 'video/quicktime' : useMp4 ? 'video/mp4' : 'video/webm';
  const baseName = file.name.replace(/\.[^.]+$/, '');
  let writable: FileSystemWritableFileStream | null = null;
  let savedTo: string | undefined;
  const picker = (window as any).showSaveFilePicker;
  if (o.saveToDisk && picker) {
    try {
      const handle = await picker({
        suggestedName: `${baseName} (Pulsedrop).${ext}`,
        types: [{ description: 'Video', accept: { [mime]: ['.' + ext] } }],
      });
      writable = await handle.createWritable();
      savedTo = handle.name;
    } catch (e: any) {
      if (e?.name === 'AbortError') throw e;
      writable = null;
    }
  }

  // ---------- decode ----------
  onProgress({ phase: 'decode', p: 0 });
  const ac = new AudioContext();
  const audio = await ac.decodeAudioData(await file.arrayBuffer());
  await ac.close();
  const sr = audio.sampleRate;
  const L = audio.getChannelData(0);
  const R = audio.numberOfChannels > 1 ? audio.getChannelData(1) : L;
  const mono = new Float32Array(L.length);
  let peak = 1e-4;
  for (let i = 0; i < L.length; i++) {
    mono[i] = 0.5 * (L[i] + R[i]);
    const a = Math.abs(mono[i]);
    if (a > peak) peak = a;
  }
  if (signal.aborted) throw new DOMException('cancelled', 'AbortError');

  // ---------- analyze ----------
  // Beat This! hears the whole track first when its model files are available; otherwise the built-in tracker does
  let learned: { beatAct: Float32Array; downAct: Float32Array } | undefined;
  try {
    await nn.load();
    learned = await nn.analyze(mono, sr, (p) => onProgress({ phase: 'analyze', p: 0.6 * p }));
  } catch {
    learned = undefined;
  }
  const analysis = await analyzeTrack(mono, sr, (p) => onProgress({ phase: 'analyze', p: learned ? 0.6 + 0.4 * p : p }), learned);
  const plan = planTimeline(analysis, lib, o);
  const drops = plan.filter((e) => e.reason === 'drop').map((e) => e.t);

  // ---------- render setup ----------
  const canvas = document.createElement('canvas');
  canvas.width = o.width;
  canvas.height = o.height;
  const engine = new Engine(canvas, { width: o.width, height: o.height, fixedFps: o.fps, meshWidth: 64, meshHeight: 48 });
  engine.loadImages(lib.images);
  engine.fx.boost = o.boost;

  const output = new Output({
    format: pcm
      ? new MovOutputFormat({ fastStart: writable ? false : 'in-memory' })
      : useMp4
        ? new Mp4OutputFormat({ fastStart: writable ? false : 'in-memory' })
        : new WebMOutputFormat(),
    target: writable ? new StreamTarget(writable as any, { chunked: true }) : new BufferTarget(),
  });
  const video = new CanvasSource(canvas, {
    codec: vcodec,
    bitrate: o.quality === 'very-high' ? QUALITY_VERY_HIGH : QUALITY_HIGH,
    keyFrameInterval: 2,
    latencyMode: 'quality',
  } as any);
  output.addVideoTrack(video, { frameRate: o.fps });
  const audioSrc = new AudioBufferSource(pcm ? { codec: 'pcm-s16' } : { codec: acodec, bitrate: acodec === 'aac' ? 256_000 : 192_000 });
  output.addAudioTrack(audioSrc);
  await output.start();

  const an = new MusicAnalyzer(sr);
  an.beatSource = analysis.grid;
  const frames = Math.ceil(analysis.duration * o.fps);
  const waveL = new Float32Array(1024), waveR = new Float32Array(1024);
  const gain = Math.max(1, Math.min(6, 0.6 / peak));

  let planPos = 0;
  let nextPrepared: Promise<Prepared> | null = null;
  const prepareAt = (k: number) => (k < plan.length ? engine.prepare(plan[k].idx, lib.preset(plan[k].idx)) : null);
  nextPrepared = prepareAt(0);
  let presetName = '';
  const t0 = performance.now();
  let audioAdded = false;
  let fed = 0;
  try {
    for (let f = 0; f < frames; f++) {
      if (signal.aborted) throw new DOMException('cancelled', 'AbortError');
      const t = f / o.fps;
      // preset changes due at this frame
      while (planPos < plan.length && plan[planPos].t <= t + 1e-6) {
        let pr = await nextPrepared!.catch(() => null);
        if (pr) await waitReady(engine, pr);
        if (pr && !engine.linkOk(pr)) {
          lib.markBroken(pr.idx);
          engine.discard(pr);
          pr = null;
        }
        for (let tries = 0; tries < 5 && (!pr || !engine.commit(pr, plan[planPos].blend)); tries++) {
          // substitute a working preset if this one fails to load
          if (pr) lib.markBroken(pr.idx);
          const alt = pickPreset(lib, { energy: 0.6, brightness: 0.5, percussive: 0.5 }, { random: Math.random });
          pr = await engine.prepare(alt, lib.preset(alt)).catch(() => null);
          if (pr) await waitReady(engine, pr);
        }
        if (pr) presetName = lib.info[pr.idx].name;
        planPos++;
        nextPrepared = prepareAt(planPos);
        if (f === 0 && o.songTitle) engine.songTitle(baseName);
      }
      // feed audio up to the end of this frame
      const end = Math.min(mono.length, Math.floor(((f + 1) / o.fps) * sr));
      if (end > fed) {
        an.push(mono.subarray(fed, end));
        fed = end;
      }
      const m = an.frameAt(t, o.levels);
      // offline knowledge: drops flash exactly on the cut
      let fl = 0;
      for (const d of drops) if (t >= d && t - d < 1.5) fl = Math.max(fl, Math.exp(-(t - d) / 0.35));
      m.flash = fl;
      const s0 = Math.max(0, end - 1024);
      waveL.fill(0);
      waveR.fill(0);
      waveL.set(L.subarray(s0, end), 1024 - (end - s0));
      waveR.set(R.subarray(s0, end), 1024 - (end - s0));
      engine.setWaveform(waveL, waveR, gain);
      let failed = false;
      engine.onError = () => (failed = true);
      engine.render(m, 1 / o.fps);
      if (failed) {
        // running preset crashed: cut to a replacement and redraw this frame
        const alt = pickPreset(lib, { energy: m.energy, brightness: m.brightness, percussive: m.percussive }, { random: Math.random });
        const pr = await engine.prepare(alt, lib.preset(alt));
        await waitReady(engine, pr);
        engine.commit(pr, 0);
        presetName = lib.info[alt].name;
        engine.render(m, 1 / o.fps);
      }
      await video.add(t, 1 / o.fps);
      if (!audioAdded && f > o.fps) {
        // add audio once video has started so the muxer interleaves cleanly
        audioAdded = true;
        await audioSrc.add(audio);
      }
      if (f % 15 === 0) {
        const el = (performance.now() - t0) / 1000;
        onProgress({ phase: 'render', p: f / frames, frame: f, frames, eta: f > 30 ? (el / f) * (frames - f) : undefined, preset: presetName });
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    if (!audioAdded) await audioSrc.add(audio);
    onProgress({ phase: 'finalize', p: 0 });
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    if (writable) await writable.abort().catch(() => {});
    throw e;
  } finally {
    engine.viz.loseGLContext?.();
  }
  onProgress({ phase: 'done', p: 1 });
  const codecLabel = vcodec === 'avc' ? 'H.264' : vcodec.toUpperCase();
  const audioLabel = acodec === 'aac' ? 'AAC' : acodec === 'opus' ? 'Opus' : 'PCM';
  if (writable) return { ext, savedTo, plan, analysis, codec: codecLabel, audioCodec: audioLabel };
  const buf = (output.target as BufferTarget).buffer!;
  return { blob: new Blob([buf], { type: mime }), ext, plan, analysis, codec: codecLabel, audioCodec: audioLabel };
}
