import { RealFFT } from './fft';

export const FFT_SIZE = 2048;
export const HOP = 512;
export const NUM_LOG_BANDS = 12;

/** Per-hop spectral features. One instance is reused; copy fields you need to keep. */
export interface HopFrame {
  t: number; // stream time (s) at the end of this hop
  rms: number;
  bass: number; // Milkdrop band sums (20–320 / 320–2800 / 2800–11025 Hz), equalized like Milkdrop
  mid: number;
  treb: number;
  flux: number; // log-magnitude spectral flux, 30 Hz–16 kHz
  fluxLow: number; // 30–150 Hz (kick)
  fluxMid: number; // 150–2 kHz (snare body, chords)
  fluxHigh: number; // 2–16 kHz (hats, snare noise)
  centroid: number; // Hz
  bassRatio: number; // low energy share (0..1)
  logBands: Float32Array; // NUM_LOG_BANDS log energies (timbre fingerprint for novelty)
  chroma: Float32Array; // 12 pitch classes, L2-normalised (harmonic change → bar lines)
}

/**
 * Streaming spectral analyzer: push mono PCM, get one HopFrame per 512 samples.
 * Shared by live mode and offline export so both react identically.
 */
export class HopAnalyzer {
  readonly sr: number;
  readonly hopSec: number;
  private fft = new RealFFT(FFT_SIZE);
  private ring = new Float32Array(FFT_SIZE);
  private frame = new Float32Array(FFT_SIZE);
  private mag = new Float32Array(FFT_SIZE / 2 + 1);
  private prevLog = new Float32Array(FFT_SIZE / 2 + 1);
  private curLog = new Float32Array(FFT_SIZE / 2 + 1);
  private eq = new Float32Array(FFT_SIZE / 2 + 1);
  private writePos = 0;
  private sinceHop = 0;
  private samples = 0;
  private bin: (hz: number) => number;
  private bandEdges: number[];
  private logEdges: number[];
  private pc!: Int8Array;
  readonly out: HopFrame;

  constructor(sampleRate: number) {
    this.sr = sampleRate;
    this.hopSec = HOP / sampleRate;
    const binHz = sampleRate / FFT_SIZE;
    const nyq = FFT_SIZE / 2;
    this.bin = (hz: number) => Math.max(1, Math.min(nyq, Math.round(hz / binHz)));
    // Milkdrop's equalization curve (-0.02*ln((N-i)/N) over its 512 output bins), mapped onto our bins by frequency
    for (let k = 0; k <= nyq; k++) {
      const hz = k * binHz;
      const i = Math.min(511, (hz / 22050) * 512);
      this.eq[k] = -0.02 * Math.log((512 - i) / 512) + 0.004; // small floor so the lowest bins still count
    }
    this.bandEdges = [20, 320, 2800, 11025].map(this.bin);
    // log-spaced edges 40 Hz .. 16 kHz
    this.logEdges = [];
    for (let i = 0; i <= NUM_LOG_BANDS; i++) this.logEdges.push(this.bin(40 * Math.pow(400, i / NUM_LOG_BANDS)));
    this.out = {
      t: 0, rms: 0, bass: 0, mid: 0, treb: 0, flux: 0, fluxLow: 0, fluxMid: 0, fluxHigh: 0,
      centroid: 0, bassRatio: 0, logBands: new Float32Array(NUM_LOG_BANDS),
      chroma: new Float32Array(12),
    };
    // pitch class per bin (110 Hz – 2.5 kHz), −1 = unused
    this.pc = new Int8Array(nyq + 1).fill(-1);
    for (let k = 1; k <= nyq; k++) {
      const hz = k * binHz;
      if (hz >= 110 && hz <= 2500) this.pc[k] = ((Math.round(12 * Math.log2(hz / 440)) % 12) + 12) % 12;
    }
  }

  /** Feed mono samples. Calls onHop for every completed hop (the HopFrame object is reused). */
  push(samples: Float32Array, onHop: (f: HopFrame) => void) {
    const ring = this.ring;
    for (let i = 0; i < samples.length; i++) {
      ring[this.writePos] = samples[i];
      this.writePos = (this.writePos + 1) & (FFT_SIZE - 1);
      this.samples++;
      if (++this.sinceHop === HOP) {
        this.sinceHop = 0;
        this.analyze();
        onHop(this.out);
      }
    }
  }

  get time() {
    return this.samples / this.sr;
  }

  private analyze() {
    const { ring, frame, mag, fft } = this;
    let p = this.writePos;
    let sumSq = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const v = ring[p];
      frame[i] = v;
      p = (p + 1) & (FFT_SIZE - 1);
    }
    for (let i = FFT_SIZE - HOP; i < FFT_SIZE; i++) sumSq += frame[i] * frame[i];
    fft.magnitudes(frame, mag, true);

    const o = this.out;
    o.t = this.samples / this.sr;
    o.rms = Math.sqrt(sumSq / HOP);

    // Milkdrop bands
    const [b0, b1, b2, b3] = this.bandEdges;
    let bass = 0, mid = 0, treb = 0;
    for (let k = b0; k < b1; k++) bass += mag[k] * this.eq[k];
    for (let k = b1; k < b2; k++) mid += mag[k] * this.eq[k];
    for (let k = b2; k < b3; k++) treb += mag[k] * this.eq[k];
    // scale so values land near butterchurn's magnitudes (only ratios matter downstream)
    o.bass = bass * 600; o.mid = mid * 600; o.treb = treb * 600;

    // log compression + flux
    const lo = this.bin(30), k150 = this.bin(150), k2k = this.bin(2000), hi = this.bin(16000);
    const cur = this.curLog, prev = this.prevLog;
    let flux = 0, fluxLow = 0, fluxMid = 0, fluxHigh = 0;
    let wSum = 0, mSum = 0, lowE = 0, totE = 0;
    for (let k = lo; k < hi; k++) {
      const m = mag[k];
      const y = Math.log1p(1000 * m);
      cur[k] = y;
      // max-filter previous frame across neighbouring bins (SuperFlux-style vibrato suppression)
      const pm = Math.max(prev[k - 1] || 0, prev[k], prev[k + 1] || 0);
      const d = y - pm;
      if (d > 0) {
        flux += d;
        if (k < k150) fluxLow += d;
        else if (k < k2k) fluxMid += d;
        else fluxHigh += d;
      }
      const e = m * m;
      totE += e;
      if (k < k150) lowE += e;
      wSum += m * k;
      mSum += m;
    }
    this.prevLog = cur;
    this.curLog = prev;
    o.flux = flux / (hi - lo);
    o.fluxLow = fluxLow / Math.max(1, k150 - lo);
    o.fluxMid = fluxMid / Math.max(1, k2k - k150);
    o.fluxHigh = fluxHigh / Math.max(1, hi - k2k);
    o.centroid = mSum > 1e-9 ? (wSum / mSum) * (this.sr / FFT_SIZE) : 0;
    o.bassRatio = totE > 1e-12 ? lowE / totE : 0;

    const le = this.logEdges;
    for (let b = 0; b < NUM_LOG_BANDS; b++) {
      let s = 0;
      for (let k = le[b]; k < Math.max(le[b] + 1, le[b + 1]); k++) s += mag[k] * mag[k];
      o.logBands[b] = Math.log10(s + 1e-10);
    }
    const ch = o.chroma;
    ch.fill(0);
    for (let k = 0; k < this.pc.length; k++) {
      const c = this.pc[k];
      if (c >= 0) ch[c] += mag[k] * mag[k];
    }
    let nrm = 0;
    for (let i = 0; i < 12; i++) nrm += ch[i] * ch[i];
    nrm = Math.sqrt(nrm) || 1;
    for (let i = 0; i < 12; i++) ch[i] /= nrm;
  }
}

/**
 * Milkdrop-compatible bass/mid/treb (+_att) levels.
 * classic  = Milkdrop's own math (imm / long-term average, asymmetric attack/release)
 * enhanced = classic + per-band onset pulses, so hits are crisp spikes and sustained notes don't "stick"
 * Values keep Milkdrop's scale (≈1 on average) so presets behave as their authors intended.
 */
export class MilkdropLevels {
  imm = new Float32Array(3);
  avg = new Float32Array([1, 1, 1]);
  longAvg = new Float32Array([1, 1, 1]);
  val = new Float32Array([1, 1, 1]);
  att = new Float32Array([1, 1, 1]);
  // enhanced
  env = new Float32Array(3);
  fluxMean = new Float32Array([0.01, 0.01, 0.01]);
  fluxVar = new Float32Array([1e-4, 1e-4, 1e-4]);
  enh = new Float32Array([1, 1, 1]);
  enhAtt = new Float32Array([1, 1, 1]);
  private hops = 0;
  private hopSec: number;

  constructor(hopSec: number) {
    this.hopSec = hopSec;
  }

  private r(rate30: number) {
    return Math.pow(rate30, this.hopSec * 30);
  }

  update(f: HopFrame) {
    this.hops++;
    this.imm[0] = f.bass; this.imm[1] = f.mid; this.imm[2] = f.treb;
    const fl = [f.fluxLow, f.fluxMid, f.fluxHigh];
    const warm = this.hops * this.hopSec < 1.7;
    for (let i = 0; i < 3; i++) {
      const imm = this.imm[i];
      const ra = this.r(imm > this.avg[i] ? 0.2 : 0.5);
      this.avg[i] = this.avg[i] * ra + imm * (1 - ra);
      const rl = this.r(warm ? 0.9 : 0.992);
      this.longAvg[i] = this.longAvg[i] * rl + imm * (1 - rl);
      if (this.longAvg[i] < 1e-4) {
        this.val[i] = 1; this.att[i] = 1;
      } else {
        this.val[i] = imm / this.longAvg[i];
        this.att[i] = this.avg[i] / this.longAvg[i];
      }

      // band onset → pulse envelope
      const x = fl[i];
      const a = 1 - Math.exp(-this.hopSec / 1.5);
      const dev = x - this.fluxMean[i];
      this.fluxMean[i] += a * dev;
      this.fluxVar[i] += a * (dev * dev - this.fluxVar[i]);
      const z = dev / Math.sqrt(this.fluxVar[i] + 1e-9);
      const decay = Math.exp(-this.hopSec / (i === 0 ? 0.11 : 0.08));
      this.env[i] *= decay;
      if (z > 1.2) this.env[i] = Math.max(this.env[i], Math.min(1, (z - 1.2) / 2.5));

      // enhanced value: faster, cleaner peaks
      const base = Math.min(this.val[i], 2.2);
      const e = 0.55 + 0.45 * base + 1.35 * this.env[i];
      this.enh[i] = Math.min(4, e);
      const re = this.r(this.enh[i] > this.enhAtt[i] ? 0.25 : 0.55);
      this.enhAtt[i] = this.enhAtt[i] * re + this.enh[i] * (1 - re);
    }
  }
}

/** how far the strongest band stands above the average band (log energies): low when the spectrum is full */
export function bandPeak(logBands: Float32Array) {
  let mx = -1e9, mean = 0;
  for (let i = 0; i < logBands.length; i++) {
    mean += logBands[i];
    if (logBands[i] > mx) mx = logBands[i];
  }
  return mx - mean / logBands.length;
}

/**
 * How intense music is, 0 (a solo piano, a string quartet) to 1 (disco, thrash metal), from what it is made of
 * and not from how loud it is: a quiet song is mastered as loud as any other, so level says nothing.
 *   drums: strength of onsets, and of those in the top band (snare, hats)
 *   full:  a spectrum filled from bottom to top (distorted guitars, a dense mix) against a few clear partials
 *   bright: spectral centroid
 * The ranges are what ten genres measure on GTZAN (scripts/eval-real.ts mood): jazz and classical come out
 * lowest, then blues and rock, then pop, hip-hop, metal and disco.
 */
export function arousal(odf: number, high: number, peak: number, centroidHz: number) {
  const c01 = (v: number) => Math.max(0, Math.min(1, v));
  const drums = 0.5 * c01((odf - 0.004) / 0.014) + 0.5 * c01(high / 0.012);
  const full = c01((2.1 - peak) / 1.0);
  const bright = c01((Math.log2(Math.max(50, centroidHz)) - 9.9) / 1.6);
  return { drums, full, bright, value: 0.4 * drums + 0.35 * full + 0.25 * bright };
}
