import {
  Output, Mp4OutputFormat, MovOutputFormat, WebMOutputFormat, BufferTarget, StreamTarget, CanvasSource, AudioBufferSource,
  canEncodeAudio, canEncodeVideo, 
} from 'mediabunny';
import { t } from '../i18n';
import { nn } from '../audio/nn';
import { analyzeTrack, type TrackAnalysis } from '../audio/offline';
import { native } from '../platform';
import { MusicAnalyzer, type LevelsMode } from '../audio/music';
import { Engine, type Prepared } from '../engine/engine';
import { pickPreset, type TransitionStyle } from '../director/director';
import { planTimeline, type PlanEntry } from './plan';
export { planTimeline, type PlanEntry };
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
  saveToDisk: boolean; // write the file while rendering: File System Access API in the browser, a native file in the app
}

/** bits per second of the video track (Milkdrop pictures are close to noise for an encoder: streaming bitrates smear them) */
export function videoBitrate(o: Pick<ExportOptions, 'width' | 'height' | 'fps' | 'quality'>) {
  // 24 / 40 Mbit/s at 1080p60, scaled gently with frame size and rate
  return Math.round((o.quality === 'very-high' ? 40e6 : 24e6) * Math.pow((o.width * o.height) / (1920 * 1080), 0.75) * Math.sqrt(o.fps / 60));
}

/**
 * What an export of `duration` seconds costs, in bytes. The whole song is held decoded (stereo and
 * mono, 32-bit float), so memory grows with its length; a video that is not written to disk while
 * rendering is held too, and once more when it is saved.
 */
export function estimateExport(duration: number, o: Pick<ExportOptions, 'width' | 'height' | 'fps' | 'quality'>, toDisk: boolean) {
  const file = (duration * (videoBitrate(o) + 256e3)) / 8;
  const audio = duration * 48000 * 4 * 3.5; // stereo + mono + the 22 kHz copy the beat model reads
  return { file, memory: 0.5e9 + audio + (toDisk ? 0 : 2 * file) };
}

export interface ExportProgress {
  phase: 'decode' | 'analyze' | 'render' | 'finalize' | 'done';
  p: number; // 0..1 within phase
  frame?: number;
  frames?: number;
  eta?: number; // seconds
  preset?: string;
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
  // where the file goes while rendering: a stream to write to, and a way to throw the file away
  let writable: WritableStream | null = null;
  let discard: (() => Promise<unknown>) | null = null;
  let savedTo: string | undefined;
  const picker = (window as any).showSaveFilePicker;
  if (o.saveToDisk && native) {
    // the app: a native file, written at the positions the muxer asks for
    const path = await native.exportOpen(`${baseName} (Pulsedrop).${ext}`);
    if (!path) throw new DOMException('cancelled', 'AbortError');
    savedTo = path;
    let open = true;
    const close = (keep: boolean) => (open ? ((open = false), native!.exportClose(keep)) : Promise.resolve());
    writable = new WritableStream({
      write: (c: { data: Uint8Array; position: number }) => native!.exportWrite(c.position, c.data),
      close: () => close(true),
      abort: () => close(false),
    });
    discard = () => close(false);
  } else if (o.saveToDisk && picker) {
    try {
      const handle = await picker({
        suggestedName: `${baseName} (Pulsedrop).${ext}`,
        types: [{ description: 'Video', accept: { [mime]: ['.' + ext] } }],
      });
      const w: FileSystemWritableFileStream = await handle.createWritable();
      writable = w;
      discard = () => w.abort();
      savedTo = handle.name;
    } catch (e: any) {
      if (e?.name === 'AbortError') throw e;
      writable = null;
    }
  }

  // ---------- decode ----------
  onProgress({ phase: 'decode', p: 0 });
  const ac = new AudioContext();
  let audio: AudioBuffer;
  try {
    audio = await ac.decodeAudioData(await file.arrayBuffer());
  } catch (e) {
    await discard?.().catch(() => {});
    throw e;
  } finally {
    await ac.close();
  }
  const sr = audio.sampleRate;
  const L = audio.getChannelData(0);
  const R = audio.numberOfChannels > 1 ? audio.getChannelData(1) : L;
  let mono: Float32Array = new Float32Array(L.length);
  let peak = 1e-4;
  for (let i = 0; i < L.length; i++) {
    mono[i] = 0.5 * (L[i] + R[i]);
    const a = Math.abs(mono[i]);
    if (a > peak) peak = a;
  }
  if (signal.aborted) {
    await discard?.().catch(() => {});
    throw new DOMException('cancelled', 'AbortError');
  }

  // ---------- analyze ----------
  // Beat This! hears the whole track first when its model files are available; otherwise the built-in tracker does
  let analysis: TrackAnalysis | undefined;
  try {
    await nn.load();
    // the samples are lent to the worker (no second copy of the song) and come back with the result
    const r = await nn.track(mono, sr, (p) => onProgress({ phase: 'analyze', p }));
    mono = r.mono;
    analysis = r.analysis;
  } catch {
    analysis = undefined;
  }
  if (mono.length !== L.length) {
    // the worker died holding them: mix down again
    mono = new Float32Array(L.length);
    for (let i = 0; i < L.length; i++) mono[i] = 0.5 * (L[i] + R[i]);
  }
  if (signal.aborted) {
    await discard?.().catch(() => {});
    throw new DOMException('cancelled', 'AbortError');
  }
  // no worker (the single HTML file opened from disk): the built-in tracker, here
  analysis ??= await analyzeTrack(mono, sr, (p) => onProgress({ phase: 'analyze', p }));
  const plan = planTimeline(analysis, lib, o);
  const drops = plan.filter((e) => e.reason === 'drop').map((e) => e.t);

  // ---------- render setup ----------
  const canvas = document.createElement('canvas');
  canvas.width = o.width;
  canvas.height = o.height;
  // a finer warp mesh than the live view, laid along the long side of the frame (a 64×48 mesh on a portrait frame
  // leaves cells 40 px tall, which shows as stair steps)
  const long = 96, short = Math.max(36, 2 * Math.round((long * Math.min(o.width, o.height)) / Math.max(o.width, o.height) / 2));
  const engine = new Engine(canvas, { width: o.width, height: o.height, fixedFps: o.fps, meshWidth: o.width >= o.height ? long : short, meshHeight: o.width >= o.height ? short : long });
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
    bitrate: videoBitrate(o),
    bitrateMode: 'variable',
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
    await discard?.().catch(() => {});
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
