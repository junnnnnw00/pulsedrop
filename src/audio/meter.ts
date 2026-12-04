/**
 * Meter (time signature) estimation.
 *
 * Works on a grid of *half-pulses*: the tracked pulse (what the beat tracker tapped along to) and the
 * points halfway between. A bar is `h` half-pulses long:
 *   h = 6 → 3 pulses (3/4)     h = 8 → 4 (4/4)     h = 10 → 5 (5/4)    h = 12 → 6    h = 14 → 7 (7/4)
 *   h = 5, 7, 9, 11, 13 → asymmetric meters counted in the faster unit (5/8, 7/8, 9/8, 11/8, 13/8)
 *
 * Evidence: music repeats bar by bar. The accent pattern (onset strength, kick strength) and the
 * harmony (chroma) of half-pulse i look like those of half-pulse i + h, i + 2h, … more than like any
 * other offset. So we measure self-similarity at every lag and ask which bar length explains the peaks.
 * The bar line is then placed where harmony changes and the low end hits, and for asymmetric meters
 * the accent profile decides the grouping (2+2+3 vs 3+2+2 …).
 */

export const METER_CANDIDATES = [3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14] as const;
const PRIOR: Record<number, number> = { 8: 0.06, 6: 0.03, 12: 0.02, 10: 0.01, 14: 0.01 };

export interface SlotFeatures {
  n: number;
  /** onset strength at each half-pulse */
  onset: Float32Array;
  /** low-band (kick/bass) onset strength at each half-pulse */
  low: Float32Array;
  /** high-band (snare/hat) onset strength at each half-pulse */
  high: Float32Array;
  /** mean chroma of the interval [slot i, slot i+1), n × 12 */
  chroma: Float32Array;
  /** downbeat activation from a learned model at each half-pulse (0..1), when one is running */
  down?: Float32Array;
}

export interface MeterEstimate {
  /** bar length in half-pulses (see header) */
  h: number;
  /** 0..1: how clearly this bar length beats the alternatives */
  confidence: number;
  /** score per candidate, for debugging / display */
  scores: Record<number, number>;
}

export interface BarLayout {
  h: number;
  /** slot index (mod h) where bars start */
  offset: number;
  /** mean accent at each position of the bar, 0..1 (position 0 = downbeat) */
  accent: Float32Array;
  /** positions (in half-pulses from the bar line) where beats fall, e.g. [0,2,4,6] or [0,2,4] for 2+2+3 */
  beats: number[];
}

function zscore(x: Float32Array, n: number) {
  let m = 0;
  for (let i = 0; i < n; i++) m += x[i];
  m /= Math.max(1, n);
  let v = 0;
  for (let i = 0; i < n; i++) v += (x[i] - m) ** 2;
  const s = Math.sqrt(v / Math.max(1, n)) || 1;
  const z = new Float32Array(n);
  for (let i = 0; i < n; i++) z[i] = (x[i] - m) / s;
  return z;
}

/** harmonic change at each slot: chroma of the two slots before vs the two after */
function chromaChange(f: SlotFeatures, from: number, to: number) {
  const n = to - from;
  const chg = new Float32Array(n);
  for (let i = 2; i < n - 1; i++) {
    let dot = 0, na = 0, nb = 0;
    for (let q = 0; q < 12; q++) {
      const a = f.chroma[(from + i - 2) * 12 + q] + f.chroma[(from + i - 1) * 12 + q];
      const b = f.chroma[(from + i) * 12 + q] + f.chroma[(from + i + 1) * 12 + q];
      dot += a * b;
      na += a * a;
      nb += b * b;
    }
    chg[i] = na > 1e-9 && nb > 1e-9 ? 1 - dot / Math.sqrt(na * nb) : 0;
  }
  return chg;
}

function autocorr(z: Float32Array, n: number, maxLag: number) {
  const r = new Float32Array(maxLag + 1);
  for (let L = 1; L <= maxLag && L < n - 2; L++) {
    let s = 0;
    for (let i = 0; i + L < n; i++) s += z[i] * z[i + L];
    r[L] = s / (n - L);
  }
  return r;
}

/** similarity of the feature sequence with itself at each lag (in half-pulses) */
export function lagSimilarity(f: SlotFeatures, from = 0, to = f.n, maxLag = 42) {
  const n = to - from;
  maxLag = Math.min(maxLag, Math.floor(n / 2));
  const zo = zscore(f.onset.subarray(from, to), n);
  const zl = zscore(f.low.subarray(from, to), n);
  const rO = autocorr(zo, n, maxLag);
  const rL = autocorr(zl, n, maxLag);
  const rT = autocorr(zscore(f.high.subarray(from, to), n), n, maxLag);
  // harmony: cosine between chroma vectors L slots apart, as a deviation from the lag trend
  const rC = new Float32Array(maxLag + 1);
  let cm = 0, cnt = 0;
  for (let L = 1; L <= maxLag; L++) {
    let s = 0, c = 0;
    for (let i = from; i + L < to; i++) {
      let dot = 0, na = 0, nb = 0;
      const a = i * 12, b = (i + L) * 12;
      for (let q = 0; q < 12; q++) {
        const x = f.chroma[a + q], y = f.chroma[b + q];
        dot += x * y;
        na += x * x;
        nb += y * y;
      }
      if (na > 1e-9 && nb > 1e-9) {
        s += dot / Math.sqrt(na * nb);
        c++;
      }
    }
    rC[L] = c ? s / c : 0;
    cm += rC[L];
    cnt++;
  }
  cm /= Math.max(1, cnt);
  let cv = 0;
  for (let L = 1; L <= maxLag; L++) cv += (rC[L] - cm) ** 2;
  const cs = Math.sqrt(cv / Math.max(1, cnt)) || 1;
  // where the harmony *changes* is periodic too (a chord per bar → a peak every bar)
  const rH = autocorr(zscore(chromaChange(f, from, to), n), n, maxLag);
  // a learned downbeat activation, when there is one, is the best single cue for the bar length
  const hasDown = !!f.down && f.down.subarray(from, to).some((v) => v > 0.05);
  const rD = hasDown ? autocorr(zscore(f.down!.subarray(from, to), n), n, maxLag) : null;
  const r = new Float32Array(maxLag + 1);
  for (let L = 1; L <= maxLag; L++) {
    r[L] = (rD ? 0.3 * rD[L] : 0) + 0.25 * rO[L] + 0.2 * rL[L] + 0.2 * rT[L] + 0.35 * rH[L] + 0.1 * Math.max(-2, Math.min(2, (rC[L] - cm) / cs));
  }
  // rhythm only (accents and where chords change, not which notes sound): decides between a bar and its double
  const rr = new Float32Array(maxLag + 1);
  for (let L = 1; L <= maxLag; L++) rr[L] = 0.35 * rO[L] + 0.3 * rT[L] + 0.35 * rH[L] + (rD ? 0.3 * rD[L] : 0);
  return { r, rr, maxLag };
}

/** Which bar length explains the self-similarity peaks? */
export function estimateMeter(f: SlotFeatures, from = 0, to = f.n): MeterEstimate {
  const n = to - from;
  const scores: Record<number, number> = {};
  if (n < 24) return { h: 8, confidence: 0, scores };
  const { r, rr, maxLag } = lagSimilarity(f, from, to);
  let base = 0;
  for (let L = 2; L <= maxLag; L++) base += r[L];
  base /= Math.max(1, maxLag - 1);
  let best = 8, bestS = -Infinity, second = -Infinity;
  for (const h of METER_CANDIDATES) {
    if (2 * h > maxLag) continue;
    // comb: multiples of the bar should all be similar; what lies between should not
    let on = 0, k = 0;
    for (let L = h; L <= maxLag; L += h) {
      on += r[L] / Math.sqrt(k + 1); // nearer repeats count more
      k++;
    }
    let wsum = 0;
    for (let j = 0; j < k; j++) wsum += 1 / Math.sqrt(j + 1);
    on /= wsum;
    // off-comb: lags of the same kind that are not multiples of the bar. For bars made of whole pulses
    // only whole-pulse lags are compared (every beat resembles every other beat far more than it
    // resembles an off-beat, which says nothing about the bar length).
    let off = 0, m = 0;
    const stepL = h % 2 === 0 ? 2 : 1;
    for (let L = 2; L <= maxLag; L += stepL) {
      if (L % h !== 0) {
        off += r[L];
        m++;
      }
    }
    off = m ? off / m : base;
    scores[h] = on - off + (PRIOR[h] ?? 0);
  }
  // parsimony: a longer bar only beats the shorter one it is a multiple of when the shorter one's other
  // multiples are *not* rhythmic peaks. Otherwise a two- or four-bar loop (chords, fills) would pass
  // for one long bar. Judged on rhythm alone, because harmony is exactly what loops over several bars.
  const orig: Record<number, number> = { ...scores };
  const rival = new Map<number, number>(); // h → the shorter bar it has to beat
  for (const h of [6, 10, 12, 14]) {
    let d = h / 2;
    while (rival.has(d) && rival.get(d)! > 0) d = rival.get(d)!; // its half already lost to something shorter
    if (scores[h] === undefined || scores[d] === undefined) continue;
    let o = 0, m = 0;
    for (let L = 2; L <= maxLag; L++) if (L % d !== 0) {
      o += rr[L];
      m++;
    }
    o = m ? o / m : 0;
    let between = 0, bn = 0, on = 0, n2 = 0;
    for (let L = d; L <= maxLag; L += d) {
      if (L % h) {
        between += rr[L];
        bn++;
      } else {
        on += rr[L];
        n2++;
      }
    }
    between = bn ? between / bn - o : 0;
    on = n2 ? on / n2 - o : 0;
    if (between > 0.5 * on && between > 0.05) rival.set(h, d);
    else {
      scores[d] = Math.min(scores[d], scores[h] - 0.001);
      rival.set(h, 0);
    }
  }
  // a short bar that won inherits the best score in its family (3 that beat 6 and 12 is as good as 12 looked)
  for (const [h, d] of rival) if (d > 0) scores[d] = Math.max(scores[d], orig[h]);
  for (const [h, d] of rival) if (d > 0) scores[h] = Math.min(scores[h], scores[d] - 0.001);
  for (const h of METER_CANDIDATES) {
    const s = scores[h];
    if (s !== undefined && s > bestS) {
      bestS = s;
      best = h;
    }
  }
  // runner-up, ignoring the same bar counted twice as long or half as long
  for (const h of METER_CANDIDATES) {
    const s = scores[h];
    if (s === undefined || h === best || h === 2 * best || 2 * h === best) continue;
    if (s > second) second = s;
  }
  const confidence = Math.max(0, Math.min(1, (bestS - Math.max(0, second)) / 0.25)) * Math.max(0, Math.min(1, bestS / 0.2));
  return { h: best, confidence, scores };
}

/** all ways to split h half-pulses into groups of 2 and 3, as lists of group start positions */
function groupings(h: number): number[][] {
  const out: number[][] = [];
  const rec = (pos: number, acc: number[]) => {
    if (pos === h) {
      out.push(acc);
      return;
    }
    if (pos + 2 <= h) rec(pos + 2, [...acc, pos]);
    if (pos + 3 <= h) rec(pos + 3, [...acc, pos]);
  };
  rec(0, []);
  return out;
}

/** Where does the bar start, and where do the beats fall inside it? */
/**
 * @param slotSec duration of a half-pulse. Odd bar lengths are ambiguous on paper (5 slow units = 5/4,
 *   5 fast units = 5/8): when the unit is slow enough to be felt as a beat (≤ 180 per minute) each one
 *   is counted, otherwise they are grouped in twos and threes.
 */
export function layoutBars(f: SlotFeatures, h: number, from = 0, to = f.n, slotSec = 0.25): BarLayout {
  const n = to - from;
  const zo = zscore(f.onset.subarray(from, to), n);
  const zl = zscore(f.low.subarray(from, to), n);
  const chg = chromaChange(f, from, to);
  const zc = zscore(chg, n);
  const zd = f.down ? zscore(f.down.subarray(from, to), n) : null;
  const acc = new Float32Array(h), lowP = new Float32Array(h), chP = new Float32Array(h), cnt = new Float32Array(h), dnP = new Float32Array(h);
  for (let i = 0; i < n; i++) {
    const p = (from + i) % h;
    acc[p] += Math.max(-2, Math.min(3, zo[i]));
    lowP[p] += Math.max(-2, Math.min(3, zl[i]));
    chP[p] += Math.max(-2, Math.min(3, zc[i]));
    if (zd) dnP[p] += Math.max(-2, Math.min(4, zd[i]));
    cnt[p]++;
  }
  let offset = 0, bestS = -Infinity;
  for (let p = 0; p < h; p++) {
    const c = Math.max(1, cnt[p]);
    acc[p] /= c;
    lowP[p] /= c;
    chP[p] /= c;
    const s = 1.0 * chP[p] + 0.6 * lowP[p] + 0.3 * acc[p] + 2.5 * (dnP[p] / c);
    if (s > bestS) {
      bestS = s;
      offset = p;
    }
  }
  // accent profile relative to the bar line, 0..1
  const accent = new Float32Array(h);
  let lo = Infinity, hi = -Infinity;
  for (let p = 0; p < h; p++) {
    const v = acc[(offset + p) % h] + 0.5 * lowP[(offset + p) % h];
    accent[p] = v;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  for (let p = 0; p < h; p++) accent[p] = hi > lo ? (accent[p] - lo) / (hi - lo) : 0;
  let beats: number[];
  if (h % 2 === 0) {
    beats = [];
    for (let p = 0; p < h; p += 2) beats.push(p);
  } else if (unitIsBeat(h, slotSec)) {
    beats = [];
    for (let p = 0; p < h; p++) beats.push(p);
  } else {
    // asymmetric: the grouping whose group starts carry the most accent
    let bestG: number[] = [0], bg = -Infinity;
    for (const g of groupings(h)) {
      let s = 0;
      for (const p of g) s += accent[p];
      s /= g.length;
      if (s > bg + 1e-6) {
        bg = s;
        bestG = g;
      }
    }
    beats = bestG;
  }
  return { h, offset, accent, beats };
}

/** odd bar lengths: is the half-pulse itself the beat? (see layoutBars) */
export function unitIsBeat(h: number, slotSec: number) {
  return h % 2 === 1 && (h === 3 || slotSec >= 60 / 180);
}

/** How the pulse divides: mean onset strength on the pulse, halfway, at the thirds and at the quarters. */
export interface Subdivision {
  on: number;
  binary: number;
  ternary: number;
  quarter: number;
  n: number;
}

/**
 * Sample an onset envelope between consecutive pulses. `env(i)` is the envelope at hop i, hop i ending at
 * `t0 + i * hopSec`; `count` hops are available.
 */
export function subdivision(env: (i: number) => number, count: number, hopSec: number, t0: number, pulses: ArrayLike<number>): Subdivision {
  const r: Subdivision = { on: 0, binary: 0, ternary: 0, quarter: 0, n: 0 };
  const at = (t: number, w: number) => {
    const a = Math.max(0, Math.round((t - w - t0) / hopSec)), b = Math.min(count - 1, Math.round((t + w - t0) / hopSec));
    let m = 0;
    for (let i = a; i <= b; i++) if (env(i) > m) m = env(i);
    return m;
  };
  for (let k = 0; k + 1 < pulses.length; k++) {
    const a = pulses[k], P = pulses[k + 1] - a;
    if (!(P > 0.2 && P < 1.5) || a < t0 || a + P > t0 + (count - 1) * hopSec) continue;
    const w = Math.max(hopSec * 0.6, P / 26);
    r.on += at(a, w);
    r.binary += at(a + P / 2, w);
    r.ternary += (at(a + P / 3, w) + at(a + (2 * P) / 3, w)) / 2;
    r.quarter += (at(a + P / 4, w) + at(a + (3 * P) / 4, w)) / 2;
    r.n++;
  }
  if (r.n) {
    r.on /= r.n;
    r.binary /= r.n;
    r.ternary /= r.n;
    r.quarter /= r.n;
  }
  return r;
}

/** > 1: the pulse divides in three (6/8, 9/8, 12/8, shuffle); < 1: in two */
export function ternaryRatio(s: Subdivision) {
  if (s.n < 8 || s.ternary < 0.05 * s.on) return 0;
  return s.ternary / (Math.max(s.binary, s.quarter) + 0.03 * s.on + 1e-9);
}

export interface MeterHints {
  /** the pulse divides in three */
  compound?: boolean;
  /** mean accent at each half-pulse of the bar (BarLayout.accent) */
  accent?: Float32Array;
}

/** "4/4", "7/8", "12/8" … as a musician would most likely write it */
export function meterLabel(h: number, slotSec = 0.25, hints?: MeterHints) {
  if (h % 2 === 0) {
    // each pulse is a dotted quarter: 2 pulses → 6/8, 3 → 9/8, 4 → 12/8
    if (hints?.compound && h >= 4 && h <= 8) return `${(3 * h) / 2}/8`;
    const a = hints?.accent;
    // six eighths accented 1 · · 4 · · rather than 1 · 3 · 5 ·
    if (a && h === 6 && a[3] > 1.25 * Math.max(a[2], a[4])) return '6/8';
    if (a && h === 12 && (a[3] + a[6] + a[9]) / 3 > 1.25 * Math.max(a[2], a[4], a[8], a[10])) return '12/8';
    return `${h / 2}/4`;
  }
  return unitIsBeat(h, slotSec) ? `${h}/4` : `${h}/8`;
}

/** beats per bar as the visuals count them (groups for asymmetric meters) */
export function beatsPerBar(layout: BarLayout) {
  return layout.beats.length;
}
