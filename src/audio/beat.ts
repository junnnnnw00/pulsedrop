/**
 * Tempo + beat tracking.
 *  - estimateTempo(): autocorrelation of the onset envelope with a log-Gaussian tempo prior
 *    and harmonic reinforcement (lag + 2·lag) → robust against octave errors.
 *  - LiveBeatTracker: causal tracker. Every ~250 ms it re-estimates tempo and phase
 *    (comb correlation over the last 8 s) and steers a beat clock (PLL), so beats can be
 *    *predicted* — visuals land on the beat even with capture latency.
 */

export const MIN_BPM = 60;
export const MAX_BPM = 200;

export interface TempoEstimate {
  bpm: number;
  periodHops: number;
  confidence: number; // 0..1
}

export function estimateTempo(
  odf: Float32Array,
  len: number,
  start: number,
  hopSec: number,
  priorBpm = 120,
  priorWidthOct = 0.9
): TempoEstimate {
  // odf is a ring buffer; `start` = index of oldest sample; analyse `len` samples
  const n = len;
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = odf[(start + i) % odf.length];
  // light Gaussian smoothing (σ≈1.5 hops) so integer-lag quantisation doesn't favour the wrong octave
  const x = new Float32Array(n);
  const g = [0.06, 0.24, 0.4, 0.24, 0.06];
  let mean = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -2; k <= 2; k++) {
      const j = Math.min(n - 1, Math.max(0, i + k));
      s += g[k + 2] * raw[j];
    }
    x[i] = s;
    mean += s;
  }
  mean /= n;
  let energy = 0;
  for (let i = 0; i < n; i++) {
    x[i] -= mean;
    energy += x[i] * x[i];
  }
  if (energy < 1e-9) return { bpm: 0, periodHops: 0, confidence: 0 };

  const minLag = Math.max(2, Math.floor(60 / MAX_BPM / hopSec));
  const maxLag = Math.min(Math.floor(n / 2) - 1, Math.ceil(60 / MIN_BPM / hopSec));
  const ac = new Float32Array(2 * maxLag + 2);
  for (let lag = minLag; lag <= Math.min(2 * maxLag + 1, n - 1); lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += x[i] * x[i - lag];
    ac[lag] = s / (energy * (n - lag) / n);
  }
  let best = -Infinity;
  let bestLag = 0;
  const scores = new Float32Array(maxLag + 1);
  let sMean = 0, sCount = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = 60 / (lag * hopSec);
    const oct = Math.log2(bpm / priorBpm) / priorWidthOct;
    const prior = Math.exp(-0.5 * oct * oct);
    const pk = (l: number) => Math.max(ac[l - 1] || 0, ac[l] || 0, ac[l + 1] || 0);
    const harm = ac[lag] + 0.5 * pk(2 * lag) + 0.25 * pk(Math.round(lag / 2));
    const s = Math.max(0, harm) * (0.35 + 0.65 * prior);
    scores[lag] = s;
    sMean += s;
    sCount++;
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  if (bestLag === 0 || best <= 0) return { bpm: 0, periodHops: 0, confidence: 0 };
  sMean /= sCount;
  // parabolic refinement
  const a = scores[bestLag - 1] || 0, b = scores[bestLag], c = scores[bestLag + 1] || 0;
  const denom = a - 2 * b + c;
  const delta = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
  const lagF = bestLag + delta;
  const conf = Math.max(0, Math.min(1, (best / (sMean + 1e-9) - 1.4) / 2.2)) * Math.min(1, ac[bestLag] * 4);
  return { bpm: 60 / (lagF * hopSec), periodHops: lagF, confidence: conf };
}

class RunningStat {
  mean = 0;
  v = 1e-4;
  n = 0;
  z(x: number) {
    this.n++;
    const a = Math.max(0.05, 1 / this.n);
    const d = x - this.mean;
    this.mean += a * d;
    this.v += a * (d * d - this.v);
    return this.n < 4 ? 0 : d / Math.sqrt(this.v + 1e-9);
  }
}

export class LiveBeatTracker {
  private hopSec: number;
  private len: number;
  private odf: Float32Array;
  private low: Float32Array;
  private idx = 0;
  private filled = 0;
  private hopsSinceUpdate = 0;
  private now = 0;

  // beat clock
  period = 0.5; // seconds
  anchor = 0; // time of a beat (s)
  confidence = 0;
  bpm = 0;
  private pendingBpm = 0;
  private pendingCount = 0;
  private lastBeatIndex = -1;

  // downbeat (bar) estimation — 4/4
  private barScore = new Float32Array(4);
  downbeatOffset = 0;
  private octaveDisagree = 0;
  // timbre change per beat interval (chord changes mark bar lines)
  private timbreAcc: Float32Array | null = null;
  private timbreN = 0;
  private prevTimbre: Float32Array | null = null;
  private lowStat = new RunningStat();
  private chStat = new RunningStat();

  onBeat?: (index: number, time: number, isDownbeat: boolean) => void;

  constructor(hopSec: number, seconds = 8) {
    this.hopSec = hopSec;
    this.len = Math.round(seconds / hopSec);
    this.odf = new Float32Array(this.len);
    this.low = new Float32Array(this.len);
  }

  /** odf: onset strength for this hop; low: low-band onset strength; t: stream time of hop end */
  push(odf: number, low: number, t: number, timbre?: Float32Array) {
    this.now = t;
    if (timbre) {
      if (!this.timbreAcc) this.timbreAcc = new Float32Array(timbre.length);
      for (let i = 0; i < timbre.length; i++) this.timbreAcc[i] += timbre[i];
      this.timbreN++;
    }
    this.odf[this.idx] = odf;
    this.low[this.idx] = low;
    this.idx = (this.idx + 1) % this.len;
    this.filled = Math.min(this.len, this.filled + 1);

    if (++this.hopsSinceUpdate >= Math.round(0.25 / this.hopSec) && this.filled > 3 / this.hopSec) {
      this.hopsSinceUpdate = 0;
      this.reestimate();
    }

    // emit beats whose predicted time has passed
    if (this.confidence > 0.12 && this.bpm > 0) {
      const idx = Math.floor((t - this.anchor) / this.period);
      if (this.lastBeatIndex - idx > 2) this.lastBeatIndex = idx; // clock was re-based
      if (idx > this.lastBeatIndex) {
        // score the *previous* beat's kick strength (its onset has fully arrived by now)
        const prevT = this.anchor + (idx - 1) * this.period;
        const slotPrev = (((idx - 1) % 4) + 4) % 4;
        for (let i = 0; i < 4; i++) this.barScore[i] *= 0.97;
        // evidence for "beat idx-1 starts a bar": kick strength + harmonic (chroma) change, both z-scored
        const lowV = this.lowNear(prevT);
        let zc = 0;
        if (this.timbreAcc && this.timbreN > 0) {
          const cur = this.timbreAcc.map((v) => v / this.timbreN);
          if (this.prevTimbre) {
            let dot = 0, na = 0, nb = 0;
            for (let i = 0; i < cur.length; i++) {
              dot += cur[i] * this.prevTimbre[i];
              na += cur[i] * cur[i];
              nb += this.prevTimbre[i] * this.prevTimbre[i];
            }
            const ch = 1 - dot / (Math.sqrt(na * nb) + 1e-9);
            zc = this.chStat.z(ch);
          }
          this.prevTimbre = cur;
          this.timbreAcc.fill(0);
          this.timbreN = 0;
        }
        const zl = this.lowStat.z(lowV);
        this.barScore[slotPrev] += Math.max(-2, Math.min(3, zl)) * 0.6 + Math.max(-2, Math.min(3, zc));
        let best = 0;
        for (let i = 1; i < 4; i++) if (this.barScore[i] > this.barScore[best]) best = i;
        // hysteresis: only move the bar line if clearly better
        if (best !== this.downbeatOffset && this.barScore[best] - this.barScore[this.downbeatOffset] > 2) {
          this.downbeatOffset = best;
        }
        this.lastBeatIndex = idx;
        const slot = ((idx % 4) + 4) % 4;
        this.onBeat?.(idx, this.anchor + idx * this.period, slot === this.downbeatOffset);
      }
    }
  }

  private lowNear(time: number) {
    const back = (this.now - time) / this.hopSec;
    let m = 0;
    for (let d = -4; d <= 4; d++) {
      const b = Math.round(back + d);
      if (b < 0 || b >= this.filled) continue;
      m = Math.max(m, this.low[(((this.idx - 1 - b) % this.len) + this.len) % this.len]);
    }
    return m;
  }

  private reestimate() {
    const start = (this.idx - this.filled + this.len) % this.len;
    const est = estimateTempo(this.odf, this.filled, start, this.hopSec);
    if (est.bpm <= 0) {
      this.confidence *= 0.85;
      return;
    }
    let bpm = est.bpm;
    // continuity: snap octave jumps back to the current tempo family, unless the new octave
    // persists (~2.5 s) and sits closer to the 120 BPM prior
    if (this.bpm > 0) {
      let snapped = false;
      for (const f of [2, 0.5, 1.5, 2 / 3]) {
        if (Math.abs(bpm * f - this.bpm) / this.bpm < 0.04) {
          snapped = true;
          const closer = Math.abs(Math.log2(bpm / 120)) < Math.abs(Math.log2(this.bpm / 120));
          this.octaveDisagree = closer ? this.octaveDisagree + 1 : 0;
          if (this.octaveDisagree >= 10) {
            this.octaveDisagree = 0;
            this.bpm = bpm;
            this.confidence *= 0.5; // forces a re-base below
          } else bpm = bpm * f;
          break;
        }
      }
      if (!snapped) this.octaveDisagree = 0;
    }
    if (this.bpm === 0 || this.confidence < 0.15) {
      this.bpm = bpm;
    } else {
      const rel = Math.abs(bpm - this.bpm) / this.bpm;
      if (rel < 0.03) {
        this.bpm += 0.25 * (bpm - this.bpm);
        this.pendingCount = 0;
      } else if (Math.abs(bpm - this.pendingBpm) / bpm < 0.03) {
        if (++this.pendingCount >= 6) {
          this.bpm = bpm; // sustained new tempo (~1.5 s)
          this.pendingCount = 0;
        }
      } else {
        this.pendingBpm = bpm;
        this.pendingCount = 1;
      }
    }
    const P = 60 / this.bpm;
    const Ph = P / this.hopSec;

    // phase via comb correlation against the (smoothed) onset envelope, recent beats weighted more
    const n = this.filled;
    const steps = Math.max(8, Math.round(Ph));
    let bestS = -1, bestPhi = 0, sumS = 0;
    for (let s = 0; s < steps; s++) {
      const phi = (s / steps) * Ph; // hops back from now
      let acc = 0, w = 1;
      for (let j = 0; ; j++) {
        const back = phi + j * Ph;
        if (back >= n - 2) break;
        acc += w * this.sampleBack(back);
        w *= 0.88;
      }
      sumS += acc;
      if (acc > bestS) {
        bestS = acc;
        bestPhi = phi;
      }
    }
    const meanS = sumS / steps;
    const sharp = meanS > 0 ? bestS / meanS : 1;
    const lastBeat = this.now - bestPhi * this.hopSec;

    const conf = Math.max(0, Math.min(1, est.confidence * 0.6 + Math.max(0, Math.min(1, (sharp - 1.15) / 1.2)) * 0.6));
    const wasConfident = this.confidence > 0.3;
    this.confidence += 0.3 * (conf - this.confidence);

    if (this.period <= 0 || !wasConfident || Math.abs(P - this.period) / this.period > 0.08) {
      // re-base, keeping beat numbering roughly continuous
      const k = this.lastBeatIndex >= 0 ? Math.round((lastBeat - this.anchor) / this.period) : 0;
      this.period = P;
      this.anchor = lastBeat - k * P;
    } else {
      // PLL: steer phase toward the measured beat grid
      const k = Math.round((lastBeat - this.anchor) / this.period);
      const predicted = this.anchor + k * this.period;
      const err = lastBeat - predicted;
      this.period += 0.15 * (P - this.period);
      this.anchor = predicted + 0.35 * err - k * this.period;
    }
  }

  private sampleBack(back: number) {
    // linear interpolation back in the ring, with a small 3-tap smoothing
    const pos = this.idx - 1 - back;
    const i0 = Math.floor(pos);
    const fr = pos - i0;
    const g = (i: number) => this.odf[((i % this.len) + this.len) % this.len];
    const v0 = 0.25 * g(i0 - 1) + 0.5 * g(i0) + 0.25 * g(i0 + 1);
    const v1 = 0.25 * g(i0) + 0.5 * g(i0 + 1) + 0.25 * g(i0 + 2);
    return v0 * (1 - fr) + v1 * fr;
  }

  /** beat phase info at an arbitrary (possibly future) time */
  phaseAt(t: number) {
    if (this.bpm <= 0) return { beat: 0, phase: 0, since: 1e9, index: -1, barBeat: 0 };
    const x = (t - this.anchor) / this.period;
    const index = Math.floor(x);
    const phase = x - index;
    const barBeat = (((index - this.downbeatOffset) % 4) + 4) % 4;
    return { beat: x, phase, since: phase * this.period, index, barBeat };
  }
}
