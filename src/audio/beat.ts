/**
 * Tempo + beat tracking.
 *  - estimateTempo(): autocorrelation of the onset envelope with a log-Gaussian tempo prior
 *    and harmonic reinforcement (lag + 2·lag) → robust against octave errors.
 *  - LiveBeatTracker: causal tracker. Every ~250 ms it re-estimates tempo and phase
 *    (comb correlation over the last 8 s) and steers a beat clock (PLL), so beats can be
 *    *predicted* — visuals land on the beat even with capture latency.
 */

import { estimateMeter, layoutBars, meterLabel, subdivision, ternaryRatio, type BarLayout, type SlotFeatures } from './meter';

export const MIN_BPM = 60;
export const MAX_BPM = 200;

export interface TempoEstimate {
  bpm: number;
  periodHops: number;
  confidence: number; // 0..1
  /** score of the winning tempo, and of any other tempo for comparison */
  best: number;
  scoreAt(bpm: number): number;
}

export function estimateTempo(
  odf: Float32Array,
  len: number,
  start: number,
  hopSec: number,
  priorBpm = 120,
  priorWidthOct = 0.9,
  /**
   * The input is a learned beat activation: a train of peaks on the beats a listener taps. Its period is
   * then the shortest lag at which the train matches itself, with no prior towards 120 BPM. (The prior and
   * the harmonic terms are for onset strength, where every subdivision has a peak and the level has to be
   * guessed; applied to a model's beats they counted a 71 BPM song at 143.)
   */
  pulseTrain = false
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
  if (energy < 1e-9) return { bpm: 0, periodHops: 0, confidence: 0, best: 0, scoreAt: () => 0 };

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
    const s = pulseTrain ? Math.max(0, ac[lag]) : Math.max(0, harm) * (0.35 + 0.65 * prior);
    scores[lag] = s;
    sMean += s;
    sCount++;
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  if (bestLag === 0 || best <= 0) return { bpm: 0, periodHops: 0, confidence: 0, best: 0, scoreAt: () => 0 };
  if (pulseTrain) {
    // every multiple of the period matches as well as the period itself: take the first peak that is nearly as high
    for (let lag = minLag + 1; lag < bestLag; lag++) {
      if (scores[lag] >= 0.8 * best && scores[lag] >= scores[lag - 1] && scores[lag] >= scores[lag + 1]) {
        bestLag = lag;
        best = scores[lag];
        break;
      }
    }
  }
  sMean /= sCount;
  // parabolic refinement
  const a = scores[bestLag - 1] || 0, b = scores[bestLag], c = scores[bestLag + 1] || 0;
  const denom = a - 2 * b + c;
  const delta = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
  const lagF = bestLag + delta;
  const conf = Math.max(0, Math.min(1, (best / (sMean + 1e-9) - 1.4) / 2.2)) * Math.min(1, ac[bestLag] * 4);
  const scoreAt = (bpm: number) => {
    const l = Math.round(60 / bpm / hopSec);
    return Math.max(scores[l - 1] || 0, scores[l] || 0, scores[l + 1] || 0);
  };
  return { bpm: 60 / (lagF * hopSec), periodHops: lagF, confidence: conf, best, scoreAt };
}

const SLOT_RING = 192;

const HIST = 512; // beats remembered (several minutes)

export class LiveBeatTracker {
  private hopSec: number;
  private len: number;
  private odf: Float32Array;
  private low: Float32Array;
  private high: Float32Array;
  private acc: Float32Array;
  private dn: Float32Array;
  /** true when the pulse comes from a learned model: its tempo level is taken as given */
  learned = false;
  private idx = 0;
  private filled = 0;
  private hopsSinceUpdate = 0;
  private now = 0;

  // beat clock (the pulse)
  period = 0.5; // seconds
  anchor = 0; // time of a pulse (s)
  confidence = 0;
  bpm = 0;
  private pendingBpm = 0;
  private pendingCount = 0;
  private octaveDisagree = 0;

  // half-pulse slots → meter and bar line (see meter.ts)
  private slotT = new Float64Array(SLOT_RING);
  private slots: SlotFeatures = { n: 0, onset: new Float32Array(SLOT_RING), low: new Float32Array(SLOT_RING), high: new Float32Array(SLOT_RING), chroma: new Float32Array(SLOT_RING * 12), down: new Float32Array(SLOT_RING) };
  private chromaAcc = new Float32Array(12);
  private lastSlotTime = -1e9;
  private slotsSinceMeter = 0;
  /** bar layout in use */
  layout: BarLayout = { h: 8, offset: 0, accent: new Float32Array(8), beats: [0, 2, 4, 6] };
  meterConfidence = 0;
  private barAnchor = NaN; // absolute time of a bar line
  private doubleCount = 0;
  private levelLock = 0;
  private pendingH = 8;
  private pendingHCount = 0;
  private pendingOff = -1;
  private pendingOffCount = 0;
  // beat numbering for consumers
  private beatCount = -1;
  private lastBeatTime = -1e9;

  onBeat?: (index: number, time: number, isDownbeat: boolean) => void;

  // the beats this clock gave out, to compare with a later, better reading of the same audio (see guide())
  private histT = new Float64Array(HIST);
  private histDown = new Uint8Array(HIST);
  private histN = 0;
  /** tempo level a whole-song reading of what was heard settled on, and until when that is believed */
  private guideBpm = 0;
  private guideUntil = -1e9;
  private guideBar = false; // the bar line was checked too
  /** how many times a guide corrected the level, the half-beat phase and the bar line (for tests and logs) */
  guided = { level: 0, phase: 0, bar: 0 };

  constructor(hopSec: number, seconds = 8) {
    this.hopSec = hopSec;
    this.len = Math.round(seconds / hopSec);
    this.odf = new Float32Array(this.len);
    this.low = new Float32Array(this.len);
    this.high = new Float32Array(this.len);
    this.acc = new Float32Array(this.len);
    this.dn = new Float32Array(this.len);
  }

  /** "4/4", "3/4", "7/8" … relative to the tracked pulse */
  get meter() {
    return meterLabel(this.layout.h, this.period / 2, { compound: this.compound, accent: this.layout.accent });
  }

  /** the pulse divides in three (6/8, 12/8, shuffle) */
  compound = false;
  private ternary = 1; // smoothed thirds-to-halves ratio

  private updateSubdivision() {
    const n = this.filled, P = this.period;
    if (n < 4 / this.hopSec || this.bpm <= 0) return;
    const start = (this.idx - n + this.len) % this.len;
    const t0 = this.now - (n - 1) * this.hopSec;
    const pulses: number[] = [];
    for (let t = this.anchor + Math.ceil((t0 - this.anchor) / P) * P; t < this.now; t += P) pulses.push(t);
    const r = ternaryRatio(subdivision((i) => this.acc[(start + i) % this.len], n, this.hopSec, t0, pulses));
    if (r > 0) this.ternary += 0.15 * (Math.min(4, r) - this.ternary);
    else this.ternary += 0.05 * (1 - this.ternary);
    // hysteresis: a few triplet fills do not make a 12/8
    if (!this.compound && this.ternary > 1.6) this.compound = true;
    else if (this.compound && this.ternary < 1.15) this.compound = false;
  }

  /** odf: onset strength for this hop; low: low-band onset strength; t: stream time of hop end */
  /**
   * odf: what the tempo and phase are read from (onset strength, or a learned beat activation);
   * accent: onset strength for the accent pattern (defaults to odf); down: learned downbeat activation
   */
  push(odf: number, low: number, t: number, chroma?: Float32Array, high = 0, accent = odf, down = 0) {
    this.now = t;
    if (chroma) for (let i = 0; i < 12; i++) this.chromaAcc[i] += chroma[i];
    this.odf[this.idx] = odf;
    this.low[this.idx] = low;
    this.high[this.idx] = high;
    this.acc[this.idx] = accent;
    this.dn[this.idx] = down;
    this.idx = (this.idx + 1) % this.len;
    this.filled = Math.min(this.len, this.filled + 1);

    if (++this.hopsSinceUpdate >= Math.round(0.25 / this.hopSec) && this.filled > 3 / this.hopSec) {
      this.hopsSinceUpdate = 0;
      this.reestimate();
    }
    if (this.bpm <= 0) return;

    // close each half-pulse slot shortly after it passed (its onset has fully arrived by then)
    const half = this.period / 2;
    const margin = Math.max(2, Math.round(this.period / 8 / this.hopSec) + 1) * this.hopSec;
    const cand = this.anchor + Math.floor((t - margin - this.anchor) / half) * half;
    if (cand > this.lastSlotTime + 0.5 * half) {
      if (cand - this.lastSlotTime > 1.5 * half && cand - this.lastSlotTime < 2.5 * half) this.closeSlot(cand - half);
      this.closeSlot(cand);
      this.lastSlotTime = cand;
    }

    // emit beats whose (predicted) time has passed
    if (this.confidence > 0.12) {
      const ph = this.phaseAt(t);
      const beatTime = t - ph.since;
      if (beatTime > this.lastBeatTime + 0.3 * this.period) {
        this.lastBeatTime = beatTime;
        this.beatCount++;
        const r = this.histN++ % HIST;
        this.histT[r] = beatTime;
        this.histDown[r] = ph.barBeat === 0 ? 1 : 0;
        this.onBeat?.(this.beatCount, beatTime, ph.barBeat === 0);
      }
    }
  }

  /**
   * A better reading of the audio heard so far has arrived: the whole-song model run over everything since the
   * song began (it sees what follows each moment, which this clock cannot). It ends some seconds in the past,
   * so it cannot say where the next beat is; it can say whether the beats this clock gave out over the same
   * stretch were at the right level, on the beat and not between beats, and counted from the right bar line.
   * `beats` are on this clock's time, `pos` is each beat's place in its bar (0 = first), `perBar` the bar length.
   */
  guide(beats: ArrayLike<number>, pos: ArrayLike<number>, perBar: ArrayLike<number>) {
    const nb = beats.length;
    if (nb < 12 || this.bpm <= 0 || this.histN < 12) return;
    // the last seconds of an analysis have nothing after them to lean on: leave them out
    const t1 = beats[nb - 1] - 2, t0 = t1 - 24;
    const g: number[] = [];
    for (let i = 0; i < nb; i++) if (beats[i] >= t0 && beats[i] <= t1) g.push(i);
    const mine: number[] = []; // history slots, oldest first
    for (let k = Math.max(0, this.histN - HIST); k < this.histN; k++) if (this.histT[k % HIST] >= t0 && this.histT[k % HIST] <= t1) mine.push(k);
    if (g.length < 8 || mine.length < 6) return;
    const median = (a: number[]) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    const gP = median(g.slice(1).map((i, k) => beats[i] - beats[g[k]]));
    const mP = median(mine.slice(1).map((k, q) => this.histT[k % HIST] - this.histT[mine[q] % HIST]));
    // this clock has moved on since (a tempo change, a re-base): what it did then says nothing about now
    if (!(gP > 0.2 && gP < 2) || Math.abs(mP / this.period - 1) > 0.08) return;
    const nearest = (t: number) => {
      let lo = 0, hi = nb - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (beats[mid] < t) lo = mid + 1;
        else hi = mid;
      }
      return lo > 0 && t - beats[lo - 1] < beats[lo] - t ? lo - 1 : lo;
    };
    const ratio = mP / gP;
    const resetBars = () => {
      this.guideBar = false;
      this.slots.n = 0;
      this.ternary = 1;
      this.compound = false;
      this.barAnchor = NaN;
      this.layout = { h: 8, offset: 0, accent: new Float32Array(8), beats: [0, 2, 4, 6] };
    };
    if (Math.abs(ratio - 0.5) < 0.06) {
      // twice too fast: every other beat of ours is a beat. Which ones?
      let even = 0, odd = 0;
      for (const k of mine) {
        const t = this.histT[k % HIST];
        const d = Math.abs(t - beats[nearest(t)]);
        const q = Math.round((t - this.anchor) / this.period);
        if (d < 0.2 * gP) q & 1 ? odd++ : even++;
      }
      if (odd > even) this.anchor += this.period;
      this.period *= 2;
      this.bpm /= 2;
      this.levelLock = 0;
      this.octaveDisagree = 0;
      resetBars();
      this.guided.level++;
    } else if (Math.abs(ratio - 2) < 0.24) {
      // half speed: there is a beat between each two of ours
      this.period /= 2;
      this.bpm *= 2;
      this.octaveDisagree = 0;
      resetBars();
      this.guided.level++;
    } else if (Math.abs(ratio - 1) < 0.06) {
      // right level. On the beats, or halfway between them?
      const off = median(mine.map((k) => {
        const t = this.histT[k % HIST];
        return (t - beats[nearest(t)]) / gP;
      }).map(Math.abs));
      if (off > 0.3) {
        this.anchor += this.period / 2;
        resetBars();
        this.guided.phase++;
      } else {
        // …and counted from the right bar line? Where in the guide's bars did our first beats fall
        const L = median(g.map((i) => perBar[i]));
        const votes = new Array(Math.max(1, L)).fill(0);
        let downs = 0;
        for (const k of mine) {
          if (!this.histDown[k % HIST]) continue;
          const i = nearest(this.histT[k % HIST]);
          if (perBar[i] !== L || Math.abs(this.histT[k % HIST] - beats[i]) > 0.2 * gP) continue;
          votes[pos[i] % L]++;
          downs++;
        }
        const best = votes.indexOf(Math.max(...votes));
        this.guideBar = downs >= 3 && votes[best] >= 0.6 * downs;
        const even = this.layout.beats.length === L && this.layout.beats.every((b, q) => b === (q * this.layout.h) / L);
        // only for bars of equal beats (3/4, 4/4, 6/8 …); 7/8 and its kind keep the bar line this clock found
        const wrongLength = this.layout.beats.length !== L && L >= 2 && L <= 7 && this.layout.h % 2 === 0;
        if ((even && downs >= 3 && best !== 0 && votes[best] >= 0.6 * downs) || wrongLength) {
          // the newest beat of ours that the guide calls a first beat, counted forward to today
          let from = -1;
          for (let q = mine.length - 1; q >= 0 && from < 0; q--) {
            const i = nearest(this.histT[mine[q] % HIST]);
            if (pos[i] === 0 && perBar[i] === L && Math.abs(this.histT[mine[q] % HIST] - beats[i]) < 0.2 * gP) from = mine[q];
          }
          if (from >= 0) {
            const last = this.histN - 1;
            const k = last - ((last - from) % L);
            if (wrongLength) this.layout = { h: 2 * L, offset: 0, accent: new Float32Array(2 * L), beats: Array.from({ length: L }, (_, q) => 2 * q) };
            this.barAnchor = this.histT[k % HIST];
            this.pendingOffCount = 0;
            this.pendingOff = -1;
            this.pendingHCount = 0;
            this.guided.bar++;
            this.guideBar = true;
          }
        }
      }
    } else return; // some other tempo: not the same music any more
    // hold what was just checked until the next reading can be expected
    this.guideBpm = this.bpm;
    this.guideUntil = this.now + 50;
  }

  /** true while a guide's reading of level and bar line is recent enough to be held */
  private get held() {
    return this.now < this.guideUntil && this.guideBpm > 0 && Math.abs(this.bpm / this.guideBpm - 1) < 0.08;
  }

  private ringSlots(count: number): { f: SlotFeatures; t0: number } {
    // unroll the last `count` slots into contiguous arrays
    const n = Math.min(count, this.slots.n, SLOT_RING);
    const f: SlotFeatures = { n, onset: new Float32Array(n), low: new Float32Array(n), high: new Float32Array(n), chroma: new Float32Array(n * 12), down: new Float32Array(n) };
    const start = this.slots.n - n;
    for (let i = 0; i < n; i++) {
      const r = (start + i) % SLOT_RING;
      f.onset[i] = this.slots.onset[r];
      f.low[i] = this.slots.low[r];
      f.high[i] = this.slots.high[r];
      f.down![i] = this.slots.down![r];
      for (let q = 0; q < 12; q++) f.chroma[i * 12 + q] = this.slots.chroma[r * 12 + q];
    }
    return { f, t0: start };
  }

  private closeSlot(slotTime: number) {
    const r = this.slots.n % SLOT_RING;
    const w = Math.max(1, Math.round(this.period / 8 / this.hopSec));
    const back = Math.round((this.now - slotTime) / this.hopSec);
    let mo = 0, ml = 0, mh = 0, md = 0;
    for (let d = -w; d <= w; d++) {
      const b = back + d;
      if (b < 0 || b >= this.filled) continue;
      const i = (((this.idx - 1 - b) % this.len) + this.len) % this.len;
      if (this.acc[i] > mo) mo = this.acc[i];
      if (this.dn[i] > md) md = this.dn[i];
      if (this.low[i] > ml) ml = this.low[i];
      if (this.high[i] > mh) mh = this.high[i];
    }
    this.slots.onset[r] = mo;
    this.slots.low[r] = ml;
    this.slots.high[r] = mh;
    this.slots.down![r] = md;
    // chroma accumulated since the previous slot closed describes the interval that *ended* here,
    // i.e. it belongs to the previous slot
    if (this.slots.n > 0) {
      const p = (this.slots.n - 1) % SLOT_RING;
      for (let q = 0; q < 12; q++) this.slots.chroma[p * 12 + q] = this.chromaAcc[q];
    }
    for (let q = 0; q < 12; q++) this.slots.chroma[r * 12 + q] = this.chromaAcc[q];
    this.chromaAcc.fill(0);
    this.slotT[r] = slotTime;
    this.slots.n++;

    if (++this.slotsSinceMeter >= 4 && this.slots.n >= 16) {
      this.slotsSinceMeter = 0;
      this.updateMeter();
    }
  }

  /**
   * Is the pulse really half the beat? When a slow pulse has its halfway points hit about as hard as
   * the pulse itself (a fast waltz, drum'n'bass), tap at twice the rate.
   */
  private checkLevel(f: SlotFeatures) {
    if (this.learned || this.held || this.bpm <= 0 || this.bpm >= 82) {
      this.doubleCount = 0;
      return;
    }
    // slots alternate pulse / halfway; which is which depends on the bar line → take the weaker half
    let a = 0, b = 0;
    for (let i = 0; i + 1 < f.n; i += 2) {
      a += f.onset[i];
      b += f.onset[i + 1];
    }
    const ratio = Math.max(a, b) > 0 ? Math.min(a, b) / Math.max(a, b) : 0;
    const need = 0.3 + 0.32 * Math.max(0, Math.min(1, (this.bpm - 68) / 10));
    this.doubleCount = ratio > need ? this.doubleCount + 1 : 0;
    if (this.doubleCount >= 6) {
      this.doubleCount = 0;
      this.bpm *= 2;
      this.period /= 2;
      this.levelLock = this.bpm; // don't fall back to the slow level while this tempo lasts
      this.slots.n = 0; // the grid changed; start the bar analysis over
      this.ternary = 1;
      this.compound = false;
      this.barAnchor = NaN;
      this.layout = { h: 8, offset: 0, accent: new Float32Array(8), beats: [0, 2, 4, 6] };
    }
  }

  private updateMeter() {
    this.updateSubdivision();
    // about 24 s of music, whatever the tempo
    const { f, t0 } = this.ringSlots(Math.max(64, Math.min(SLOT_RING - 8, Math.round(24 / (this.period / 2)))));
    let h = this.layout.h;
    if (f.n >= 40) {
      const est = estimateMeter(f);
      this.meterConfidence += 0.3 * ((est.h === h ? est.confidence : 0) - this.meterConfidence);
      // unusual meters need more evidence, for longer, than a switch between 3 and 4
      const common = est.h === 8 || est.h === 6 || est.h === 3;
      if (this.held && this.guideBar && est.h !== h) this.pendingHCount = 0;
      else if (est.h !== h && est.confidence > (common ? 0.35 : 0.6)) {
        if (est.h === this.pendingH) this.pendingHCount++;
        else {
          this.pendingH = est.h;
          this.pendingHCount = 1;
        }
        if (this.pendingHCount >= (common ? 4 : 7)) {
          h = est.h;
          this.pendingHCount = 0;
          this.pendingOffCount = 99; // take the new bar line at once
        }
      } else if (est.h === h) this.pendingHCount = 0;
      else this.pendingHCount = Math.max(0, this.pendingHCount - 1);
      this.checkLevel(f);
    }
    if (f.n < 2 * h) return;
    const lay = layoutBars(f, h, 0, f.n, this.period / 2);
    const absOff = lay.offset; // position within the unrolled window where bars start
    let lastBar = f.n - 1 - ((((f.n - 1 - absOff) % h) + h) % h);
    if (lastBar < 0) lastBar += h;
    const barTime = this.slotT[(t0 + lastBar) % SLOT_RING];
    const half = this.period / 2;
    const cur = Number.isNaN(this.barAnchor) ? NaN : Math.round((barTime - this.barAnchor) / half);
    const same = !Number.isNaN(cur) && h === this.layout.h && ((cur % h) + h) % h === 0;
    if (same) {
      this.pendingOffCount = 0;
      this.barAnchor = barTime;
      this.layout = { ...lay, offset: 0 };
    } else {
      const key = Number.isNaN(cur) ? 0 : ((cur % h) + h) % h;
      if (key === this.pendingOff) this.pendingOffCount++;
      else {
        this.pendingOff = key;
        this.pendingOffCount = Math.max(1, this.pendingOffCount > 50 ? this.pendingOffCount : 1);
      }
      // hysteresis: move the bar line only when the new position keeps winning
      if (Number.isNaN(this.barAnchor) || (this.pendingOffCount >= 3 && !(this.held && this.guideBar))) {
        this.barAnchor = barTime;
        this.layout = { ...lay, offset: 0 };
        this.pendingOffCount = 0;
        this.pendingOff = -1;
      }
    }
  }

  private reestimate() {
    const start = (this.idx - this.filled + this.len) % this.len;
    const est = estimateTempo(this.odf, this.filled, start, this.hopSec, 120, 0.9, this.learned);
    if (est.bpm <= 0) {
      this.confidence *= 0.85;
      return;
    }
    let bpm = est.bpm;
    if (this.levelLock > 0) {
      if (Math.abs(bpm * 2 - this.levelLock) / this.levelLock < 0.06) bpm *= 2;
      else if (Math.abs(bpm - this.levelLock) / this.levelLock > 0.12) this.levelLock = 0; // tempo really changed
    }
    // continuity: snap octave jumps back to the current tempo family, unless the new octave
    // persists (~2.5 s) and sits closer to the 120 BPM prior
    if (this.bpm > 0) {
      let snapped = false;
      for (const f of [2, 0.5, 1.5, 2 / 3]) {
        if (Math.abs(bpm * f - this.bpm) / this.bpm < 0.04) {
          snapped = true;
          // with a learned pulse, the level the model keeps reporting wins; otherwise the one nearer 120 BPM
          const closer = this.learned || Math.abs(Math.log2(bpm / 120)) < Math.abs(Math.log2(this.bpm / 120));
          this.octaveDisagree = closer ? this.octaveDisagree + 1 : 0;
          // A model half-marks the eighths for a few bars now and then (a busy fill, a strummed passage): going
          // up a level takes about 15 s of it, coming back down 6 s. Onset strength switches in 2.5 s.
          if (this.held) this.octaveDisagree = 0; // the level was checked against the whole song so far
          if (this.octaveDisagree >= (this.learned ? (bpm > this.bpm ? 60 : 24) : 10)) {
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
      } else if (est.best < 1.2 * est.scoreAt(this.bpm) && this.confidence > 0.3) {
        // the tempo we are on still explains the last seconds nearly as well: stay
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
    // asymmetric meters (7/8 …) have no steady pulse at this level: lock the phase to the faster unit instead
    const comb = this.layout.h % 2 ? P / 2 : P;
    const Ph = comb / this.hopSec;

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
      this.period = P;
      this.anchor = lastBeat;
    } else {
      // PLL: steer phase toward the measured grid
      const k = Math.round((lastBeat - this.anchor) / comb);
      const predicted = this.anchor + k * comb;
      let err = lastBeat - predicted;
      // the measured phase sometimes lands half a pulse away (off-beat accents, bars with an odd number
      // of half-pulses). That is a different beat on the same grid, not a timing error: don't steer into it.
      if (Math.abs(err) > comb / 4 + comb / 16) err -= Math.sign(err) * (comb / 2);
      this.period += 0.15 * (P - this.period);
      this.anchor = predicted + 0.35 * err;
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
    const lay = this.layout;
    const nb = lay.beats.length;
    if (this.bpm <= 0) return { beat: 0, phase: 0, since: 1e9, index: -1, barBeat: 0, beatsPerBar: nb };
    const half = this.period / 2;
    // bar line snapped onto the current half-pulse grid, so beat times stay as precise as the clock
    let bar = Number.isNaN(this.barAnchor) ? this.anchor : this.barAnchor;
    bar = this.anchor + Math.round((bar - this.anchor) / half) * half;
    const u = (t - bar) / half; // half-pulses since a bar line
    const inBar = ((u % lay.h) + lay.h) % lay.h;
    let j = 0;
    for (let q = 0; q < nb; q++) if (lay.beats[q] <= inBar + 1e-9) j = q;
    const start = lay.beats[j];
    const end = j + 1 < nb ? lay.beats[j + 1] : lay.h;
    const phase = (inBar - start) / (end - start);
    const since = (inBar - start) * half;
    const index = t - since > this.lastBeatTime + 0.3 * this.period ? this.beatCount + 1 : this.beatCount;
    return { beat: index + phase, phase, since, index, barBeat: j, beatsPerBar: nb };
  }
}
