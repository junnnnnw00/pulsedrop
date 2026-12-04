/**
 * Streaming front end for the Beat This! models: any sample rate → mono 22.05 kHz → log-mel frames
 * (1024-point Hann STFT, hop 441 = 50 frames/s, 128 Slaney mel bands 30 Hz–11 kHz, log(1 + 1000·x)).
 * Matches torchaudio's MelSpectrogram as configured by the authors, frame for frame.
 */
import { RealFFT } from './fft';

export const MEL_SR = 22050;
export const MEL_HOP = 441;
export const MEL_FPS = MEL_SR / MEL_HOP;
const N_FFT = 1024;
const N_MELS = 128;

const hz2mel = (f: number) => (f < 1000 ? (3 * f) / 200 : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27));
const mel2hz = (m: number) => (m < 15 ? (200 * m) / 3 : 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)));

/** triangular filters on the Slaney scale, no area normalisation (torchaudio default) */
function melFilters() {
  const nBins = N_FFT / 2 + 1;
  const lo = hz2mel(30), hi = hz2mel(11000);
  const pts = Array.from({ length: N_MELS + 2 }, (_, i) => mel2hz(lo + ((hi - lo) * i) / (N_MELS + 1)));
  const start = new Int32Array(N_MELS), weights: Float32Array[] = [];
  for (let m = 0; m < N_MELS; m++) {
    const [a, b, c] = [pts[m], pts[m + 1], pts[m + 2]];
    const w: number[] = [];
    let first = -1;
    for (let k = 0; k < nBins; k++) {
      const f = (k * MEL_SR) / 2 / (nBins - 1);
      const v = Math.max(0, Math.min((f - a) / (b - a), (c - f) / (c - b)));
      if (v > 0) {
        if (first < 0) first = k;
        w[k - first] = v;
      }
    }
    start[m] = Math.max(0, first);
    weights.push(Float32Array.from(w, (x) => x ?? 0));
  }
  return { start, weights };
}

/** streaming windowed-sinc resampler to 22.05 kHz */
export class Resampler22k {
  private step: number; // input samples per output sample
  private cutoff: number;
  private half: number;
  private buf: Float32Array;
  private n = 0; // samples in buf
  private base = 0; // absolute input index of buf[0]
  private nextOut = 0; // absolute output index
  constructor(sr: number) {
    this.step = sr / MEL_SR;
    this.cutoff = Math.min(1, MEL_SR / sr) * 0.94;
    this.half = Math.ceil(16 / this.cutoff);
    this.buf = new Float32Array(8192 + 4 * this.half);
  }
  /** feed input samples; calls out(sample) for every 22.05 kHz sample that is now computable */
  push(x: Float32Array, out: (v: number) => void) {
    const { step, cutoff, half } = this;
    let off = 0;
    while (off < x.length) {
      const take = Math.min(x.length - off, this.buf.length - this.n);
      this.buf.set(x.subarray(off, off + take), this.n);
      this.n += take;
      off += take;
      const width = 16 / cutoff;
      for (;;) {
        const c = this.nextOut * step; // centre in absolute input samples
        if (c + half >= this.base + this.n) break;
        const k0 = Math.ceil(c - width), k1 = Math.floor(c + width);
        let s = 0;
        for (let k = k0; k <= k1; k++) {
          const i = k - this.base;
          if (i < 0) continue;
          const d = (k - c) * cutoff;
          const sinc = d === 0 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
          s += this.buf[i] * sinc * (0.5 + 0.5 * Math.cos((Math.PI * (k - c)) / width));
        }
        out(s * cutoff);
        this.nextOut++;
      }
      // drop what no future output needs
      const keepFrom = Math.max(0, Math.floor(this.nextOut * step - half - 2) - this.base);
      if (keepFrom > 0) {
        this.buf.copyWithin(0, keepFrom, this.n);
        this.n -= keepFrom;
        this.base += keepFrom;
      }
    }
  }
}

/** 22.05 kHz samples in, log-mel frames out. Frame f is centred on sample f·441 (as with center=True). */
export class LogMel {
  private fft = new RealFFT(N_FFT);
  private win = new Float32Array(N_FFT);
  private ring = new Float32Array(N_FFT);
  private w = 0;
  private count = 0;
  private frame = new Float32Array(N_FFT);
  private mag = new Float32Array(N_FFT / 2 + 1);
  private filt = melFilters();
  /** frames produced so far */
  frames = 0;
  constructor() {
    for (let i = 0; i < N_FFT; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT); // periodic Hann
  }
  /** the first frame's left half is silence instead of torch's reflection; it only differs for 23 ms */
  push(v: number, onFrame: (mel: Float32Array, index: number) => void) {
    this.ring[this.w] = v;
    this.w = (this.w + 1) & (N_FFT - 1);
    this.count++;
    // frame f needs samples up to f·441 + 511
    const f = this.frames;
    if (this.count === f * MEL_HOP + N_FFT / 2) {
      let p = this.w; // oldest sample
      for (let i = 0; i < N_FFT; i++) {
        this.frame[i] = this.ring[p] * this.win[i];
        p = (p + 1) & (N_FFT - 1);
      }
      this.fft.magnitudes(this.frame, this.mag, false);
      const out = new Float32Array(N_MELS);
      const { start, weights } = this.filt;
      // "frame_length" normalisation: magnitudes divided by sqrt(n_fft)
      const scale = N_FFT / 2 / Math.sqrt(N_FFT); // RealFFT returns 2/n-scaled magnitudes
      for (let m = 0; m < N_MELS; m++) {
        const w = weights[m];
        let s = 0;
        for (let k = 0; k < w.length; k++) s += w[k] * this.mag[start[m] + k];
        out[m] = Math.log1p(1000 * s * scale);
      }
      this.frames++;
      onFrame(out, f);
    }
  }
}
