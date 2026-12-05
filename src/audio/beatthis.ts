/**
 * Beat This! (Foscarin, Schlüter, Widmer; ISMIR 2024): a transformer that marks beats and downbeats
 * in a log-mel spectrogram. We run the published "small" model (2.1 M parameters, ~10 MB ONNX, MIT)
 * with onnxruntime. It sees the whole song, so it is used wherever the audio is known in advance:
 * files in the playlist and video export. Live capture keeps the causal tracker in beat.ts.
 *
 * Pipeline, as in the reference implementation: mono 22.05 kHz → log-mel (128 bands, 50 frames/s)
 * → model on 30 s chunks → peaks of the two activations → downbeats snapped to beats.
 */

/** the subset of onnxruntime's API we use (onnxruntime-web in the app, any build in tests) */
export interface OrtLike {
  InferenceSession: { create(model: string | Uint8Array | ArrayBuffer, opts?: any): Promise<OrtSession> };
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => any;
}
export interface OrtSession {
  run(feeds: Record<string, any>): Promise<Record<string, { data: Float32Array; dims: number[] }>>;
}

export interface BeatThisModel {
  ort: OrtLike;
  mel: OrtSession;
  net: OrtSession;
}

export interface BeatThisResult {
  /** seconds */
  beats: Float64Array;
  downbeats: Float64Array;
  /** raw activations (logits), 50 per second: frame f is at f / 50 s */
  beatAct: Float32Array;
  downAct: Float32Array;
}

export const BT_SR = 22050;
const FPS = 50;
const CHUNK = 1500;
const BORDER = 6;

export async function loadBeatThis(ort: OrtLike, melModel: string | Uint8Array | ArrayBuffer, netModel: string | Uint8Array | ArrayBuffer, opts?: any): Promise<BeatThisModel> {
  const [mel, net] = await Promise.all([ort.InferenceSession.create(melModel, opts), ort.InferenceSession.create(netModel, opts)]);
  return { ort, mel, net };
}

/** windowed-sinc resampling to 22.05 kHz (any input rate) */
export function resampleTo22k(x: Float32Array, sr: number): Float32Array {
  if (sr === BT_SR) return x;
  const ratio = BT_SR / sr;
  const n = Math.floor(x.length * ratio);
  const y = new Float32Array(n);
  const cutoff = Math.min(1, ratio) * 0.94; // relative to the input Nyquist
  const half = 16; // taps each side, in input samples at cutoff 1
  const width = half / cutoff;
  // The kernel (sinc × Hann) from a table, 512 steps per input sample with linear interpolation: computing a
  // sine and a cosine for every tap made this the slowest step of analysing a song in the browser.
  const STEPS = 512;
  const table = new Float32Array(Math.ceil(width * STEPS) + 2);
  for (let j = 0; j < table.length; j++) {
    const u = j / STEPS; // distance in input samples
    if (u >= width) break;
    const d = u * cutoff;
    table[j] = (d === 0 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos((Math.PI * u) / width)) * cutoff;
  }
  for (let i = 0; i < n; i++) {
    const c = i / ratio;
    const k0 = Math.max(0, Math.ceil(c - width)), k1 = Math.min(x.length - 1, Math.floor(c + width));
    let s = 0;
    for (let k = k0; k <= k1; k++) {
      const p = Math.abs(k - c) * STEPS;
      const j = p | 0;
      s += x[k] * (table[j] + (table[j + 1] - table[j]) * (p - j));
    }
    y[i] = s;
  }
  return y;
}

/** log-mel spectrogram, frames × 128, computed in ~60 s pieces so memory stays flat */
async function melSpectrogram(m: BeatThisModel, x: Float32Array, onProgress?: (p: number) => void) {
  const HOP = 441;
  const frames = Math.floor(x.length / HOP) + 1;
  const out = new Float32Array(frames * 128);
  const piece = 3000; // frames per piece
  const pad = 8; // frames of context on each side (the STFT window is ~2.3 hops)
  for (let f0 = 0; f0 < frames; f0 += piece) {
    const a = Math.max(0, f0 - pad), b = Math.min(frames, f0 + piece + pad);
    const s0 = a * HOP, s1 = Math.min(x.length, (b - 1) * HOP + 1);
    const seg = x.subarray(s0, Math.max(s0 + 1, s1));
    const r = (await m.mel.run({ audio_pcm: new m.ort.Tensor('float32', seg.slice(), [1, seg.length]) })).mel_spectrogram;
    const got = r.dims[1];
    const skip = f0 - a;
    const take = Math.min(piece, frames - f0, got - skip);
    out.set(r.data.subarray(skip * 128, (skip + take) * 128), f0 * 128);
    onProgress?.(Math.min(1, (f0 + piece) / frames));
    await new Promise((res) => setTimeout(res, 0));
  }
  return { spect: out, frames };
}

function peaks(logit: Float32Array) {
  const n = logit.length;
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    if (logit[i] <= 0) continue;
    let isMax = true;
    for (let k = -3; k <= 3; k++) if (k && i + k >= 0 && i + k < n && logit[i + k] > logit[i]) isMax = false;
    if (isMax) idx.push(i);
  }
  // adjacent frames that both peaked (equal values) → one peak in the middle
  const out: number[] = [];
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1] - idx[j] <= 1) j++;
    out.push((idx[i] + idx[j]) / 2);
    i = j + 1;
  }
  return out;
}

export async function beatThis(m: BeatThisModel, mono: Float32Array, sampleRate: number, onProgress?: (p: number) => void): Promise<BeatThisResult> {
  const x = resampleTo22k(mono, sampleRate);
  const { spect, frames } = await melSpectrogram(m, x, (p) => onProgress?.(0.15 * p));
  const beat = new Float32Array(frames).fill(-1000);
  const down = new Float32Array(frames).fill(-1000);
  // chunk starts as in the reference: overlap by 2×border, last chunk pulled back so it is full
  const starts: number[] = [];
  for (let s = -BORDER; s < frames - BORDER; s += CHUNK - 2 * BORDER) starts.push(s);
  if (frames > CHUNK - 2 * BORDER && starts.length) starts[starts.length - 1] = frames - (CHUNK - BORDER);
  // later chunks first, so that earlier ones win where they overlap ("keep first")
  for (let c = starts.length - 1; c >= 0; c--) {
    const s = starts[c];
    // zero padding: `border` frames before the start of the piece, and at most `border` after its end
    const a = Math.max(0, s), b = Math.min(frames, s + CHUNK);
    const left = a - s;
    const right = Math.max(0, Math.min(BORDER, s + CHUNK - frames));
    const len = left + (b - a) + right;
    const buf = new Float32Array(len * 128);
    buf.set(spect.subarray(a * 128, b * 128), left * 128);
    const r = await m.net.run({ spectrogram: new m.ort.Tensor('float32', buf, [1, len, 128]) });
    for (let i = BORDER; i < len - BORDER; i++) {
      const f = s + i;
      if (f < 0 || f >= frames) continue;
      beat[f] = r.beat.data[i];
      down[f] = r.downbeat.data[i];
    }
    onProgress?.(0.15 + 0.85 * ((starts.length - c) / starts.length));
    await new Promise((res) => setTimeout(res, 0));
  }
  const bt = peaks(beat).map((f) => f / FPS);
  // a downbeat is a beat: snap each to the nearest beat and drop duplicates
  const dset = new Set<number>();
  for (const f of peaks(down)) {
    const t = f / FPS;
    let best = -1, bd = Infinity;
    for (let i = 0; i < bt.length; i++) {
      const d = Math.abs(bt[i] - t);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best >= 0 && bd < 0.2) dset.add(best);
  }
  const db = [...dset].sort((p, q) => p - q).map((i) => bt[i]);
  return { beats: Float64Array.from(bt), downbeats: Float64Array.from(db), beatAct: beat, downAct: down };
}
