/**
 * Song structure from bar-level features: where sections change, which sections are the same
 * material coming back (A B A B C B…), and a best guess at what each one is (verse, chorus, …).
 *
 * 1. Every bar gets a fingerprint: loudness, brightness, low-end share, onset density, a 12-band
 *    spectral envelope (timbre) and a 12-bin chroma vector (harmony).
 * 2. Boundaries: where the sound changes (checkerboard-kernel novelty on the bar self-similarity matrix at
 *    4 and 8 bars, plus loudness steps) and where the pattern of repetition changes (which other bars each
 *    bar repeats), at bar lines.
 * 3. Labels: two sections are the same letter when one can be laid over the other bar for bar; loudness is
 *    left out, and "the same" is measured against how alike a section is to itself a phrase later.
 * 4. Roles: the loudest recurring letter is the chorus, other recurring letters are verses, and
 *    one-offs are intro / bridge / break / outro by position and energy.
 */

export type SectionRole = 'intro' | 'verse' | 'chorus' | 'bridge' | 'break' | 'outro' | 'section' | 'silence';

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
/** weight of a change in the pattern of repetition next to a change in the sound */
const REP_WEIGHT = 0.5;
/** sections are the same material above this aligned kinship: relative to how alike a section is to itself, within limits */
const SAME_REL = 0.8, SAME_MIN = 0.45, SAME_MAX = 0.8;

export interface StructureDebug {
  S: Float32Array;
  novelty: Float32Array;
}

/**
 * Similarity of bar i and bar j as *what is being played*, not how loud: the loudness dimension is left out, so
 * a chorus played harder the last time round is still the chorus.
 */
function barKinship(f: BarFeatures, i: number, j: number) {
  const st = cosine(f.timbre, i * f.T + 1, f.timbre, j * f.T + 1, f.T - 1);
  const sc = cosine(f.chroma, i * 12, f.chroma, j * 12, 12);
  return 0.4 * st + 0.6 * (2 * Math.max(0, (sc - 0.5) / 0.5) - 1);
}

/**
 * Repetition. When a passage comes back, bar i matches bar j, bar i+1 matches bar j+1, and so on: a stripe
 * parallel to the diagonal of the bar-by-bar matrix. Averaging along that direction keeps the stripes and
 * removes chance resemblances between single bars.
 */
function stripes(K: Float32Array, B: number, w: number) {
  const E = new Float32Array(B * B);
  for (let i = 0; i < B; i++) for (let j = 0; j < B; j++) {
    let s = 0, c = 0;
    for (let k = -w; k <= w; k++) {
      const a = i + k, b = j + k;
      if (a < 0 || b < 0 || a >= B || b >= B) continue;
      s += K[a * B + b];
      c++;
    }
    E[i * B + j] = s / c;
  }
  return E;
}

/**
 * Where does the pattern of repetition change? For every bar: which earlier and later bars it repeats, as a
 * function of how far away they are (Serrà et al., "Unsupervised music structure annotation by time series
 * structure features and segment similarity", 2014). A verse and a chorus with the same instruments at the same
 * level differ in nothing but this.
 */
function repetitionNovelty(E: Float32Array, B: number) {
  const nov = new Float32Array(B);
  if (B < 16) return nov;
  // each bar keeps its closest matches (not itself or its neighbours)
  const keep = Math.max(2, Math.round(0.06 * B));
  const R = new Float32Array(B * B); // R[i][lag]: bar i matches bar (i + lag) mod B
  const row: number[] = [];
  for (let i = 0; i < B; i++) {
    row.length = 0;
    for (let j = 0; j < B; j++) if (Math.abs(i - j) >= 3) row.push(E[i * B + j]);
    row.sort((x, y) => y - x);
    const thr = Math.max(0.35, row[Math.min(row.length - 1, keep)] ?? 1);
    for (let j = 0; j < B; j++) if (Math.abs(i - j) >= 3 && E[i * B + j] >= thr) R[i * B + ((j - i + B) % B)] = 1;
  }
  // smooth over lag (±1) and compare the 4 bars before with the 4 bars after
  const K = 4;
  const before = new Float32Array(B), after = new Float32Array(B);
  for (let i = 2; i < B - 1; i++) {
    const k0 = Math.max(0, i - K), k1 = Math.min(B, i + K);
    before.fill(0);
    after.fill(0);
    for (let k = k0; k < i; k++) for (let l = 0; l < B; l++) before[l] += R[k * B + l] / (i - k0);
    for (let k = i; k < k1; k++) for (let l = 0; l < B; l++) after[l] += R[k * B + l] / (k1 - i);
    let d = 0;
    for (let l = 0; l < B; l++) {
      const x = (before[(l + B - 1) % B] + 2 * before[l] + before[(l + 1) % B]) / 4;
      const y = (after[(l + B - 1) % B] + 2 * after[l] + after[(l + 1) % B]) / 4;
      d += (x - y) ** 2;
    }
    nov[i] = Math.sqrt(d);
  }
  return nov;
}

export function segmentBars(f: BarFeatures, debug?: Partial<StructureDebug>): Segment[] {
  const B = f.n;
  if (B < 8) return [{ a: 0, b: B, label: 'A', role: 'section', repeat: 0 }];
  const S = new Float32Array(B * B);
  const Kin = new Float32Array(B * B);
  for (let i = 0; i < B; i++) for (let j = i; j < B; j++) {
    S[i * B + j] = S[j * B + i] = barSimilarity(f, i, j);
    Kin[i * B + j] = Kin[j * B + i] = barKinship(f, i, j);
  }
  const E = stripes(Kin, B, 2);

  // ---------- boundaries ----------
  const n4 = novelty(f, 4);
  const n8 = B >= 24 ? novelty(f, 8) : n4;
  const nov = new Float32Array(B);
  for (let i = 0; i < B; i++) nov[i] = 0.6 * n4[i] + 0.4 * n8[i];
  // loudness step: mean of the 2 bars after vs the 2 before
  const step = new Float32Array(B);
  for (let i = 2; i < B - 1; i++) step[i] = Math.abs((f.db[i] + f.db[Math.min(B - 1, i + 1)]) / 2 - (f.db[i - 1] + f.db[i - 2]) / 2);
  for (let i = 0; i < B; i++) nov[i] += Math.max(0, step[i] - 2.5) * 0.1;
  // …and where the pattern of repetition changes, on the scale of the sound novelty (its strong peaks count as much)
  const rep = repetitionNovelty(E, B);
  {
    const sr = Array.from(rep).sort((x, y) => x - y);
    const hi = sr[Math.floor(sr.length * 0.95)] || 0;
    const med = sr[Math.floor(sr.length * 0.5)] || 0;
    if (hi - med > 1e-6) for (let i = 0; i < B; i++) nov[i] += REP_WEIGHT * Math.max(0, (rep[i] - med) / (hi - med));
  }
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
  const segDb = new Float32Array(nSeg);
  for (let s = 0; s < nSeg; s++) {
    const a = bounds[s], b = bounds[s + 1];
    for (let i = a; i < b; i++) segDb[s] += f.db[i] / (b - a);
  }
  // Two sections are the same material when one can be laid over the other bar for bar: the best average
  // kinship over all the ways of sliding the shorter along the longer. (An average over all pairs of bars, as
  // before, cannot tell a verse from a chorus on the same four chords in another order.)
  const aligned = (s: number, t: number) => {
    let a = bounds[s], la = bounds[s + 1] - a, b = bounds[t], lb = bounds[t + 1] - b;
    if (la > lb) [a, la, b, lb] = [b, lb, a, la];
    const need = Math.min(la, 8); // bars that have to overlap
    let best = -1;
    for (let d = -(la - need); d <= lb - need; d++) {
      let acc = 0, c = 0;
      for (let k = 0; k < la; k++) {
        const j = d + k;
        if (j < 0 || j >= lb) continue;
        acc += Kin[(a + k) * B + b + j];
        c++;
      }
      if (c >= need && acc / c > best) best = acc / c;
    }
    return best;
  };
  // how well a section matches itself one phrase later: what "the same" looks like inside this song
  const selfRep = (s: number) => {
    const a = bounds[s], n = bounds[s + 1] - a;
    let best = -1;
    for (const lag of [4, 8, 2]) {
      if (n < 2 * lag) continue;
      let acc = 0;
      for (let k = 0; k + lag < n; k++) acc += Kin[(a + k) * B + a + k + lag];
      best = Math.max(best, acc / (n - lag));
    }
    return best;
  };
  const selfs = Array.from({ length: nSeg }, (_, s) => selfRep(s)).filter((v) => v > 0).sort((x, y) => x - y);
  const typical = selfs.length ? selfs[selfs.length >> 1] : 0.8;
  // "the same" = nearly as alike as a section is to itself a phrase later
  const same = Math.max(SAME_MIN, Math.min(SAME_MAX, SAME_REL * typical));
  // average-linkage clustering of the sections (order does not matter, unlike naming them one after the other)
  const groups: number[][] = Array.from({ length: nSeg }, (_, s) => [s]);
  const aff = new Float32Array(nSeg * nSeg);
  for (let s = 0; s < nSeg; s++) for (let t = s + 1; t < nSeg; t++) aff[s * nSeg + t] = aff[t * nSeg + s] = aligned(s, t);
  const link = (x: number[], y: number[]) => {
    let acc = 0;
    for (const s of x) for (const t of y) acc += aff[s * nSeg + t];
    return acc / (x.length * y.length);
  };
  const dbOf = (x: number[]) => x.reduce((q, s) => q + segDb[s], 0) / x.length;
  for (;;) {
    let bi = -1, bj = -1, bv = same;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      // a quiet breakdown over the chorus chords is not the chorus: within 8 dB
      if (Math.abs(dbOf(groups[i]) - dbOf(groups[j])) > 8) continue;
      const v = link(groups[i], groups[j]);
      if (v > bv) {
        bv = v;
        bi = i;
        bj = j;
      }
    }
    if (bi < 0) break;
    groups[bi].push(...groups[bj]);
    groups.splice(bj, 1);
  }
  // letters in order of first appearance
  groups.forEach((g) => g.sort((x, y) => x - y));
  groups.sort((x, y) => x[0] - y[0]);
  const labelOf = new Int32Array(nSeg).fill(-1);
  const members: number[][] = groups;
  members.forEach((g, l) => g.forEach((s) => (labelOf[s] = l)));
  // (Neighbours with the same letter stay two sections. Joining them cost a quarter of the boundaries that
  // people mark on real recordings: a verse sung twice is two verses to a listener, scripts/eval-real.ts form.
  // Moving boundaries onto a four-bar grid was tried too and made them slightly worse.)
  const nSegF = bounds.length - 1;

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
  for (let s = 0; s < nSegF; s++) {
    const l = labelOf[s];
    const rep = seen.get(l) ?? 0;
    seen.set(l, rep + 1);
    let role: SectionRole = 'section';
    if (members.length === 1) role = 'section';
    else if (l === chorus) role = 'chorus';
    else if (members[l].length >= 2) role = 'verse';
    else if (s === 0) role = 'intro';
    else if (s === nSegF - 1) role = 'outro';
    else if (segDb[s] < medDb - 4 && segDb[s] < segDb[s - 1] - 3) role = 'break';
    else role = 'bridge';
    out.push({ a: bounds[s], b: bounds[s + 1], label: String.fromCharCode(65 + Math.min(25, l)), role, repeat: rep });
  }
  return out;
}
