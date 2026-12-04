/**
 * Song structure from bar-level features: where sections change, which sections are the same
 * material coming back (A B A B C B…), and a best guess at what each one is (verse, chorus, …).
 *
 * 1. Every bar gets a fingerprint: loudness, brightness, low-end share, onset density, a 12-band
 *    spectral envelope (timbre) and a 12-bin chroma vector (harmony).
 * 2. Boundaries: checkerboard-kernel novelty on the bar self-similarity matrix at two scales
 *    (4 and 8 bars), plus plain loudness steps, snapped to bar lines.
 * 3. Labels: sections whose average fingerprints match are the same letter.
 * 4. Roles: the loudest recurring letter is the chorus, other recurring letters are verses, and
 *    one-offs are intro / bridge / break / outro by position and energy.
 */

export type SectionRole = 'intro' | 'verse' | 'chorus' | 'bridge' | 'break' | 'outro' | 'section';

export interface BarFeatures {
  /** number of bars */
  n: number;
  /** loudness per bar (dB) */
  db: Float32Array;
  /** log2 spectral centroid per bar */
  bright: Float32Array;
  /** timbre part: n × T (already comparable across dims after normalise()) */
  timbre: Float32Array;
  T: number;
  /** harmony part: n × 12, L2-normalised */
  chroma: Float32Array;
}

export interface Segment {
  /** first bar (inclusive) and last bar (exclusive) */
  a: number;
  b: number;
  label: string; // 'A', 'B', …
  role: SectionRole;
  /** 0-based count of how many times this label has appeared before this section */
  repeat: number;
}

function cosine(x: Float32Array, xo: number, y: Float32Array, yo: number, d: number) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < d; i++) {
    const a = x[xo + i], b = y[yo + i];
    dot += a * b;
    na += a * a;
    nb += b * b;
  }
  return na > 1e-12 && nb > 1e-12 ? dot / Math.sqrt(na * nb) : 0;
}

/** z-score the timbre dims in place so no single one dominates */
export function normalise(f: BarFeatures) {
  const { n, T, timbre } = f;
  for (let d = 0; d < T; d++) {
    let m = 0, v = 0;
    for (let i = 0; i < n; i++) m += timbre[i * T + d];
    m /= Math.max(1, n);
    for (let i = 0; i < n; i++) v += (timbre[i * T + d] - m) ** 2;
    const s = Math.sqrt(v / Math.max(1, n)) || 1;
    for (let i = 0; i < n; i++) timbre[i * T + d] = (timbre[i * T + d] - m) / s;
  }
}

/** bar-to-bar similarity in −1..1: half timbre/energy, half harmony */
export function barSimilarity(f: BarFeatures, i: number, j: number) {
  const st = cosine(f.timbre, i * f.T, f.timbre, j * f.T, f.T);
  // chroma cosine sits in 0..1 and is high for anything in the same key → stretch it
  const sc = cosine(f.chroma, i * 12, f.chroma, j * 12, 12);
  return 0.5 * st + 0.5 * (2 * Math.max(0, (sc - 0.5) / 0.5) - 1);
}

/**
 * How different are the K bars after bar line i from the K bars before it? Averages over K bars, so a
 * chord loop or a drum fill inside a section doesn't register, only a change in what the loop *is*.
 */
function novelty(f: BarFeatures, K: number) {
  const B = f.n, T = f.T;
  const nov = new Float32Array(B);
  const mb = new Float32Array(T), ma = new Float32Array(T), cb = new Float32Array(12), ca = new Float32Array(12);
  for (let i = 2; i < B - 1; i++) {
    const k0 = Math.max(0, i - K), k1 = Math.min(B, i + K);
    if (i - k0 < 2 || k1 - i < 2) continue;
    mb.fill(0); ma.fill(0); cb.fill(0); ca.fill(0);
    for (let k = k0; k < i; k++) {
      for (let d = 0; d < T; d++) mb[d] += f.timbre[k * T + d] / (i - k0);
      for (let q = 0; q < 12; q++) cb[q] += f.chroma[k * 12 + q];
    }
    for (let k = i; k < k1; k++) {
      for (let d = 0; d < T; d++) ma[d] += f.timbre[k * T + d] / (k1 - i);
      for (let q = 0; q < 12; q++) ca[q] += f.chroma[k * 12 + q];
    }
    let d2 = 0;
    for (let d = 0; d < T; d++) d2 += (mb[d] - ma[d]) ** 2;
    nov[i] = Math.sqrt(d2 / T) + 2 * (1 - cosine(cb, 0, ca, 0, 12));
  }
  return nov;
}

/** novelty is in units of 'standard deviations of the bar features', so one threshold fits all songs */
const THRESH = 0.45;

export interface StructureDebug {
  S: Float32Array;
  novelty: Float32Array;
}

export function segmentBars(f: BarFeatures, debug?: Partial<StructureDebug>): Segment[] {
  const B = f.n;
  if (B < 8) return [{ a: 0, b: B, label: 'A', role: 'section', repeat: 0 }];
  const S = new Float32Array(B * B);
  for (let i = 0; i < B; i++) for (let j = i; j < B; j++) S[i * B + j] = S[j * B + i] = barSimilarity(f, i, j);

  // ---------- boundaries ----------
  const n4 = novelty(f, 4);
  const n8 = B >= 24 ? novelty(f, 8) : n4;
  const nov = new Float32Array(B);
  for (let i = 0; i < B; i++) nov[i] = 0.6 * n4[i] + 0.4 * n8[i];
  // loudness step: mean of the 2 bars after vs the 2 before
  const step = new Float32Array(B);
  for (let i = 2; i < B - 1; i++) step[i] = Math.abs((f.db[i] + f.db[Math.min(B - 1, i + 1)]) / 2 - (f.db[i - 1] + f.db[i - 2]) / 2);
  for (let i = 0; i < B; i++) nov[i] += Math.max(0, step[i] - 2.5) * 0.1;
  if (debug) {
    debug.S = S;
    debug.novelty = nov;
  }
  // threshold: above the track's own novelty floor (busy music changes a little all the time)
  const sortedNov = Array.from(nov.subarray(2, B - 1)).sort((x, y) => x - y);
  const floor = sortedNov[Math.floor(sortedNov.length * 0.2)] ?? 0;
  const thr = Math.max(THRESH, 1.3 * floor + 0.25);
  const cand: { i: number; v: number }[] = [];
  for (let i = 3; i < B - 1; i++) {
    let isMax = true, lo = nov[i];
    for (let k = -2; k <= 2; k++) if (k && i + k >= 0 && i + k < B && nov[i + k] > nov[i]) isMax = false;
    for (let k = -4; k <= 4; k++) if (i + k >= 2 && i + k < B - 1) lo = Math.min(lo, nov[i + k]);
    // a peak has to stand out from its surroundings, not just sit on a high plateau
    if (!isMax || nov[i] <= thr || nov[i] - lo < 0.2) continue;
    // flat-topped peak → its middle
    let l = i, r = i;
    while (l > 2 && nov[l - 1] >= nov[i] * 0.97) l--;
    while (r < B - 2 && nov[r + 1] >= nov[i] * 0.97) r++;
    const mid = Math.round((l + r) / 2);
    if (!cand.some((c) => c.i === mid)) cand.push({ i: mid, v: nov[i] });
  }
  // strongest first; ordinary changes at least 4 bars apart, unmistakable ones may sit 2 bars apart
  cand.sort((x, y) => y.v - x.v);
  const bounds = [0, B];
  for (const c of cand) {
    const gap = c.v > 1.6 * thr ? 2 : 4;
    if (bounds.every((b) => Math.abs(b - c.i) >= gap)) bounds.push(c.i);
  }
  bounds.sort((x, y) => x - y);

  // ---------- labels ----------
  const nSeg = bounds.length - 1;
  const D = f.T + 12;
  const mean = new Float32Array(nSeg * D);
  const segDb = new Float32Array(nSeg);
  for (let s = 0; s < nSeg; s++) {
    const a = bounds[s], b = bounds[s + 1];
    for (let i = a; i < b; i++) {
      for (let d = 0; d < f.T; d++) mean[s * D + d] += f.timbre[i * f.T + d] / (b - a);
      for (let q = 0; q < 12; q++) mean[s * D + f.T + q] += f.chroma[i * 12 + q] / (b - a);
      segDb[s] += f.db[i] / (b - a);
    }
  }
  // similarity of two sections: average bar-to-bar similarity across them (uses the same measure as the SSM)
  const cross = (s: number, t: number) => {
    let acc = 0, c = 0;
    for (let i = bounds[s]; i < bounds[s + 1]; i++) for (let j = bounds[t]; j < bounds[t + 1]; j++) {
      acc += S[i * B + j];
      c++;
    }
    return c ? acc / c : 0;
  };
  const self = (s: number) => {
    let acc = 0, c = 0;
    for (let i = bounds[s]; i < bounds[s + 1]; i++) for (let j = bounds[s]; j < bounds[s + 1]; j++) if (i !== j) {
      acc += S[i * B + j];
      c++;
    }
    return c ? acc / c : 1;
  };
  const labelOf = new Int32Array(nSeg).fill(-1);
  const members: number[][] = [];
  for (let s = 0; s < nSeg; s++) {
    let best = -1, bestSim = -Infinity;
    for (let l = 0; l < members.length; l++) {
      let sim = 0;
      for (const t of members[l]) sim += cross(s, t) / Math.sqrt(Math.max(0.05, self(s)) * Math.max(0.05, self(t)));
      sim /= members[l].length;
      if (sim > bestSim) {
        bestSim = sim;
        best = l;
      }
    }
    // "the same material": about as similar to that section as each is to itself, and about as loud
    const loudOk = best >= 0 && Math.abs(segDb[s] - members[best].reduce((x, t) => x + segDb[t], 0) / members[best].length) < 4;
    if (best >= 0 && bestSim > 0.72 && loudOk) {
      labelOf[s] = best;
      members[best].push(s);
    } else {
      labelOf[s] = members.length;
      members.push([s]);
    }
  }

  // ---------- roles ----------
  const sortedDb = Array.from(f.db).sort((x, y) => x - y);
  const medDb = sortedDb[Math.floor(B / 2)];
  const labelEnergy = members.map((m) => m.reduce((x, s) => x + segDb[s], 0) / m.length);
  const recurring = members.map((m, l) => ({ l, count: m.length, bars: m.reduce((x, s) => x + bounds[s + 1] - bounds[s], 0), e: labelEnergy[l] })).filter((x) => x.count >= 2);
  let chorus = -1;
  if (recurring.length >= 2) {
    recurring.sort((x, y) => y.e - x.e);
    chorus = recurring[0].l;
  } else if (recurring.length === 1 && members.length > 1) {
    // a single recurring part: it is the chorus if it is the loud one, otherwise the verse
    const others = labelEnergy.filter((_, l) => l !== recurring[0].l);
    if (recurring[0].e >= Math.max(...others) - 1) chorus = recurring[0].l;
  }
  const seen = new Map<number, number>();
  const out: Segment[] = [];
  for (let s = 0; s < nSeg; s++) {
    const l = labelOf[s];
    const rep = seen.get(l) ?? 0;
    seen.set(l, rep + 1);
    let role: SectionRole = 'section';
    if (members.length === 1) role = 'section';
    else if (l === chorus) role = 'chorus';
    else if (members[l].length >= 2) role = 'verse';
    else if (s === 0) role = 'intro';
    else if (s === nSeg - 1) role = 'outro';
    else if (segDb[s] < medDb - 4 && segDb[s] < segDb[s - 1] - 3) role = 'break';
    else role = 'bridge';
    out.push({ a: bounds[s], b: bounds[s + 1], label: String.fromCharCode(65 + Math.min(25, l)), role, repeat: rep });
  }
  return out;
}
