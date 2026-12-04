import { MusicAnalyzer, type BeatSource } from './music';
import { estimateTempo } from './beat';
import { NUM_LOG_BANDS } from './features';
import { estimateMeter, layoutBars, meterLabel, subdivision, ternaryRatio, type SlotFeatures, type BarLayout } from './meter';
import { segmentBars, normalise, type BarFeatures, type SectionRole } from './structure';

/** pulses slower than this are checked for being half the real beat rate */
export const DOUBLE_BELOW = 82;
export const DOUBLE_RATIO = 0.62;

export interface Section {
  t0: number;
  t1: number;
  energy: number; // 0..1 relative to the song
  brightness: number;
  jump: number; // energy change vs previous section (−1..1)
  /** same letter = same material coming back */
  label: string;
  role: SectionRole;
  /** how many times this label appeared before this section */
  repeat: number;
  /** time signature inside this section, relative to the tracked pulse ("4/4", "7/8"…) */
  meter: string;
  bars: number;
}

export interface TrackAnalysis {
  duration: number;
  bpm: number;
  /** the pulse the tracker tapped along to */
  pulses: Float64Array;
  /** beats as the visuals count them (group starts in asymmetric meters) */
  beats: Float64Array;
  /** position of each beat inside its bar (0 = downbeat) */
  beatInBar: Uint8Array;
  /** beats in the bar each beat belongs to */
  barLength: Uint8Array;
  /** downbeat times */
  bars: Float64Array;
  /** most common meter of the track */
  meter: string;
  meterConfidence: number;
  /** 'beat-this' when a learned model supplied the beats, otherwise 'dsp' */
  beatSource: 'beat-this' | 'dsp';
  /** onset strength halfway between pulses relative to on the pulse (before any doubling) */
  offbeat: number;
  sections: Section[];
  grid: BeatSource;
}

/** Full-track analysis for export: global tempo, DP beat tracking (Ellis 2007), downbeats, sections. */
export async function analyzeTrack(
  mono: Float32Array,
  sampleRate: number,
  onProgress?: (p: number) => void,
  /**
   * Activations from a learned model (Beat This!), 50 per second. They take the place of the onset
   * function: tempo, the beat grid and the bar line are then read from what the network heard, with
   * the same regularising steps as before (the raw peaks of the small model skip beats and change
   * metrical level mid-song too often to be used as they are).
   */
  learned?: { beatAct: Float32Array; downAct: Float32Array }
): Promise<TrackAnalysis> {
  const an = new MusicAnalyzer(sampleRate);
  const hopSec = an.hopSec;
  const nHops = Math.floor(mono.length / 512);
  const odf = new Float32Array(nHops);
  const low = new Float32Array(nHops);
  const high = new Float32Array(nHops);
  const dbA = new Float32Array(nHops);
  const cen = new Float32Array(nHops);
  const bassR = new Float32Array(nHops);
  const bands = new Float32Array(nHops * NUM_LOG_BANDS);
  const chroma = new Float32Array(nHops * 12);
  let h = 0;
  an.onHop = (f, _a, o, l, hi) => {
    if (h >= nHops) return;
    odf[h] = o;
    low[h] = l;
    high[h] = hi;
    dbA[h] = 20 * Math.log10(f.rms + 1e-9);
    cen[h] = f.centroid;
    bassR[h] = f.bassRatio;
    bands.set(f.logBands, h * NUM_LOG_BANDS);
    chroma.set(f.chroma, h * 12);
    h++;
  };
  const chunk = 512 * 256;
  for (let i = 0; i < mono.length; i += chunk) {
    an.push(mono.subarray(i, Math.min(mono.length, i + chunk)));
    onProgress?.(Math.min(1, i / mono.length) * 0.8);
    if ((i / chunk) % 8 === 7) await new Promise((r) => setTimeout(r, 0));
  }
  const n = h;
  const duration = mono.length / sampleRate;

  // ---------- learned activations on the hop grid ----------
  let downHop: Float32Array | null = null;
  let odfT = odf; // what tempo and beats are read from
  if (learned && learned.beatAct.length > 100) {
    const sig = (v: number) => 1 / (1 + Math.exp(-v));
    const at = (a: Float32Array, hopI: number) => {
      const f = Math.max(0, ((hopI + 1) * hopSec - 1024 / sampleRate) * 50);
      const i = Math.min(a.length - 1, Math.floor(f)), j = Math.min(a.length - 1, i + 1);
      return sig(a[i]) + (sig(a[j]) - sig(a[i])) * (f - i);
    };
    odfT = new Float32Array(n);
    downHop = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      odfT[i] = at(learned.beatAct, i);
      downHop[i] = at(learned.downAct, i);
    }
  }

  // ---------- tempo ----------
  // median of windowed estimates (robust to intros/outros), then refine globally
  const win = Math.round(12 / hopSec);
  const ests: number[] = [];
  for (let s = 0; s + win <= n; s += Math.round(win / 2)) {
    const e = estimateTempo(odfT, win, s, hopSec);
    if (e.bpm > 0 && e.confidence > 0.1) ests.push(e.bpm);
  }
  let bpm = 120;
  if (ests.length) {
    // cluster with octave folding into the most common tempo family
    const fold = (b: number) => {
      while (b < 78) b *= 2;
      while (b > 165) b /= 2;
      return b;
    };
    const folded = ests.map(fold).sort((a, b) => a - b);
    const family = folded[Math.floor(folded.length / 2)];
    // which octave of that family did the windows actually report? (majority vote)
    const votes = new Map<number, number>();
    for (const e of ests) {
      const f = fold(e);
      if (Math.abs(f - family) / family > 0.04) continue;
      const o = Math.round(Math.log2(e / f));
      votes.set(o, (votes.get(o) ?? 0) + 1);
    }
    let bestO = 0, bestV = -1;
    for (const [o, v] of votes) if (v > bestV || (v === bestV && Math.abs(o) < Math.abs(bestO))) { bestO = o; bestV = v; }
    bpm = family * Math.pow(2, bestO);
  } else if (n > 64) {
    const e = estimateTempo(odfT, n, 0, hopSec);
    if (e.bpm > 0) bpm = e.bpm;
  }
  let P = 60 / bpm / hopSec; // period in hops

  // ---------- DP beat tracking ----------
  let sd = 0;
  for (let i = 0; i < n; i++) sd += odfT[i] * odfT[i];
  sd = Math.sqrt(sd / Math.max(1, n)) || 1;
  const local = new Float32Array(n);
  const gw = Math.max(1, Math.round(P / 16));
  for (let i = 0; i < n; i++) {
    let s = 0, w = 0;
    for (let k = -2 * gw; k <= 2 * gw; k++) {
      const j = i + k;
      if (j < 0 || j >= n) continue;
      const g = Math.exp(-0.5 * (k / gw) ** 2);
      s += g * odfT[j];
      w += g;
    }
    local[i] = s / w / sd;
  }
  const tight = 100;
  const C = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  const lo = Math.round(P / 2), hi = Math.round(2 * P);
  for (let t = 0; t < n; t++) {
    let best = -Infinity, arg = -1;
    for (let tau = t - hi; tau <= t - lo; tau++) {
      if (tau < 0) continue;
      const l = Math.log((t - tau) / P);
      const s = C[tau] - tight * l * l;
      if (s > best) {
        best = s;
        arg = tau;
      }
    }
    C[t] = local[t] + (arg >= 0 ? Math.max(0, best) : 0);
    back[t] = best > 0 ? arg : -1;
  }
  let end = n - 1, bestEnd = -Infinity;
  for (let t = Math.max(0, n - Math.round(P)); t < n; t++) {
    if (C[t] > bestEnd) {
      bestEnd = C[t];
      end = t;
    }
  }
  const beatHops: number[] = [];
  for (let t = end; t >= 0; t = back[t]) beatHops.push(t);
  beatHops.reverse();
  // trim weak beats at the edges (silence)
  const thr = 0.1;
  while (beatHops.length > 2 && local[beatHops[0]] < thr) beatHops.shift();
  while (beatHops.length > 2 && local[beatHops[beatHops.length - 1]] < thr) beatHops.pop();
  const hopTime = (hf: number) => (hf + 1) * hopSec - 1024 / sampleRate; // centre of the analysis window
  let pulses = Float64Array.from(beatHops, hopTime);

  // ---------- half-pulse grid: the pulse and the points halfway between ----------
  let nSlots = 0;
  let slotHop = new Float32Array(1);
  let slots: SlotFeatures = { n: 0, onset: new Float32Array(0), low: new Float32Array(0), high: new Float32Array(0), chroma: new Float32Array(0) };
  const buildSlots = () => {
    nSlots = Math.max(0, beatHops.length * 2 - 1);
    slotHop = new Float32Array(nSlots + 1);
    for (let i = 0; i < beatHops.length; i++) {
      slotHop[2 * i] = beatHops[i];
      if (i + 1 < beatHops.length) slotHop[2 * i + 1] = (beatHops[i] + beatHops[i + 1]) / 2;
    }
    slotHop[nSlots] = beatHops.length ? beatHops[beatHops.length - 1] + P / 2 : 0;
    slots = { n: nSlots, onset: new Float32Array(nSlots), low: new Float32Array(nSlots), high: new Float32Array(nSlots), chroma: new Float32Array(nSlots * 12) };
    if (downHop) slots.down = new Float32Array(nSlots);
    for (let i = 0; i < nSlots; i++) {
      const c = slotHop[i];
      const w = Math.max(1, Math.round(P / 8));
      let mo = 0, ml = 0, mh = 0;
      for (let k = Math.round(c) - w; k <= Math.round(c) + w; k++) {
        if (k < 0 || k >= n) continue;
        if (odf[k] > mo) mo = odf[k];
        if (low[k] > ml) ml = low[k];
        if (high[k] > mh) mh = high[k];
        if (downHop && downHop[k] > slots.down![i]) slots.down![i] = downHop[k];
      }
      slots.onset[i] = mo;
      slots.low[i] = ml;
      slots.high[i] = mh;
      const a = Math.max(0, Math.round(c)), b = Math.min(n, Math.max(a + 1, Math.round(slotHop[i + 1])));
      for (let k = a; k < b; k++) for (let q = 0; q < 12; q++) slots.chroma[i * 12 + q] += chroma[k * 12 + q];
    }
  };
  buildSlots();

  // ---------- which level is the beat? ----------
  // A slow pulse whose halfway points are hit about as hard as the pulse itself is really a beat at twice
  // the rate (a 150 BPM waltz or 136 BPM drum'n'bass tracked at half speed). Tap at the faster level.
  let offbeat = 0;
  {
    let on = 0, off = 0;
    for (let i = 0; i + 1 < nSlots; i += 2) {
      on += slots.onset[i];
      off += slots.onset[i + 1];
    }
    offbeat = on > 0 ? off / on : 0;
    // the slower the pulse, the less it takes
    const need = 0.3 + (DOUBLE_RATIO - 0.3) * Math.max(0, Math.min(1, (bpm - 68) / 10));
    if (bpm < DOUBLE_BELOW && offbeat > need && beatHops.length > 8) {
      const dbl: number[] = [];
      for (let i = 0; i < beatHops.length; i++) {
        dbl.push(beatHops[i]);
        if (i + 1 < beatHops.length) dbl.push(Math.round((beatHops[i] + beatHops[i + 1]) / 2));
      }
      beatHops.splice(0, beatHops.length, ...dbl);
      bpm *= 2;
      P /= 2;
      pulses = Float64Array.from(beatHops, hopTime);
      buildSlots();
    }
  }

  // ---------- meter: whole track first ----------
  onProgress?.(0.85);
  const global = estimateMeter(slots);
  const slotSec = (P * hopSec) / 2;
  const globalLayout = layoutBars(slots, global.h, 0, nSlots, slotSec);
  // does the pulse divide in three between these times? (6/8, 9/8, 12/8)
  const compoundIn = (ta: number, tb: number) => {
    const ps = Array.from(pulses).filter((q) => q >= ta && q <= tb);
    return ternaryRatio(subdivision((i) => odf[i], odf.length, hopSec, hopTime(0), ps)) > 1.5;
  };

  // ---------- sections on a provisional bar grid ----------
  const barFeatures = (barSlots: number[]): BarFeatures => {
    const B = barSlots.length - 1;
    const T = 4 + NUM_LOG_BANDS;
    const f: BarFeatures = { n: B, db: new Float32Array(B), bright: new Float32Array(B), timbre: new Float32Array(B * T), T, chroma: new Float32Array(B * 12) };
    for (let b = 0; b < B; b++) {
      const a = Math.max(0, Math.round(slotHop[barSlots[b]])), e = Math.min(n, Math.max(a + 1, Math.round(slotHop[barSlots[b + 1]])));
      let pw = 0, c = 0, br = 0, on = 0;
      for (let k = a; k < e; k++) {
        pw += Math.pow(10, dbA[k] / 10);
        c += Math.log2(Math.max(50, cen[k]));
        br += bassR[k];
        on += odf[k];
        for (let q = 0; q < NUM_LOG_BANDS; q++) f.timbre[b * T + 4 + q] += bands[k * NUM_LOG_BANDS + q];
        for (let q = 0; q < 12; q++) f.chroma[b * 12 + q] += chroma[k * 12 + q];
      }
      const len = e - a;
      f.db[b] = 10 * Math.log10(pw / len + 1e-12);
      f.bright[b] = c / len;
      f.timbre[b * T] = f.db[b];
      f.timbre[b * T + 1] = c / len;
      f.timbre[b * T + 2] = br / len;
      f.timbre[b * T + 3] = on / len / sd;
      for (let q = 0; q < NUM_LOG_BANDS; q++) f.timbre[b * T + 4 + q] /= len;
      // the band envelope minus its own mean = spectral shape, independent of loudness
      let bm = 0;
      for (let q = 0; q < NUM_LOG_BANDS; q++) bm += f.timbre[b * T + 4 + q];
      bm /= NUM_LOG_BANDS;
      for (let q = 0; q < NUM_LOG_BANDS; q++) f.timbre[b * T + 4 + q] -= bm;
    }
    normalise(f);
    // loudness and brightness are what a listener hears first → weight them up
    for (let b = 0; b < B; b++) {
      f.timbre[b * T] *= 2;
      f.timbre[b * T + 1] *= 1.5;
    }
    return f;
  };
  const provBars: number[] = [];
  for (let sI = globalLayout.offset; sI <= nSlots; sI += global.h) provBars.push(sI);
  if (provBars.length < 2) provBars.splice(0, provBars.length, 0, nSlots);
  const pf = barFeatures(provBars);
  const dbg = (globalThis as any).__structDebug as { S?: Float32Array; novelty?: Float32Array; barTimes?: number[] } | undefined;
  const segs = segmentBars(pf, dbg);
  if (dbg) dbg.barTimes = provBars.map((b) => hopTime(slotHop[Math.min(nSlots, b)]));

  // ---------- meter per section (a section may have its own time signature) ----------
  interface Sec { s0: number; s1: number; layout: BarLayout; conf: number; seg: (typeof segs)[number] }
  const secs: Sec[] = segs.map((seg, i) => {
    const s0 = i === 0 ? 0 : provBars[seg.a];
    const s1 = i === segs.length - 1 ? nSlots : provBars[seg.b];
    let h = global.h, conf = global.confidence;
    if (s1 - s0 >= 48) {
      const local = estimateMeter(slots, s0, s1);
      // a section long enough to show its own bar length gets it
      if (local.h !== global.h && local.confidence > 0.3 && (local.scores[local.h] ?? 0) > (local.scores[global.h] ?? 0) + 0.08) {
        h = local.h;
        conf = local.confidence;
      }
    }
    // bar line: from the section itself when it is long enough, otherwise carried over
    const layout = s1 - s0 >= 4 * h ? layoutBars(slots, h, s0, s1, slotSec) : { ...globalLayout };
    if (h === global.h && s1 - s0 < 8 * h) layout.offset = globalLayout.offset;
    return { s0, s1, layout, conf, seg };
  });

  // ---------- final bars and beats ----------
  const barSlotsAll: number[] = [];
  const beatT: number[] = [], beatPos: number[] = [], beatLen: number[] = [], barT: number[] = [];
  const slotTime = (sI: number) => {
    const i0 = Math.max(0, Math.min(nSlots, Math.floor(sI)));
    const i1 = Math.min(nSlots, i0 + 1);
    return hopTime(slotHop[i0] + (slotHop[i1] - slotHop[i0]) * (sI - i0));
  };
  const secBarRange: [number, number][] = [];
  secs.forEach((sec, si) => {
    const { h, offset, beats: pos } = sec.layout;
    // first bar line at or after the section start
    const first = sec.s0 + ((((offset - sec.s0) % h) + h) % h);
    const barStart = barSlotsAll.length;
    if (first > sec.s0) {
      // an incomplete bar: the pickup before the first bar line, or the seam where the meter changes
      const gap = first - sec.s0;
      if (si > 0) {
        barSlotsAll.push(sec.s0);
        barT.push(slotTime(sec.s0));
      }
      const starts = si > 0 ? pos.filter((q) => q < gap).map((q) => sec.s0 + q) : pos.filter((q) => q >= h - gap).map((q) => first - h + q);
      const base = si > 0 ? 0 : pos.findIndex((q) => q >= h - gap);
      starts.forEach((sI, j) => {
        beatT.push(slotTime(sI));
        beatPos.push(base + j);
        beatLen.push(pos.length);
      });
    }
    for (let b = first; b < sec.s1 || (si === secs.length - 1 && b <= nSlots - 1); b += h) {
      if (b >= nSlots) break;
      barSlotsAll.push(b);
      barT.push(slotTime(b));
      for (let j = 0; j < pos.length; j++) {
        const sI = b + pos[j];
        if (sI >= nSlots || (sI >= sec.s1 && si < secs.length - 1)) break;
        beatT.push(slotTime(sI));
        beatPos.push(j);
        beatLen.push(pos.length);
      }
    }
    secBarRange.push([barStart, barSlotsAll.length]);
  });
  const beats = Float64Array.from(beatT);
  const bars = Float64Array.from(barT);

  // ---------- section descriptors ----------
  const sections: Section[] = [];
  const allBars = [...barSlotsAll, nSlots];
  const ff = allBars.length >= 3 ? barFeatures(allBars) : null;
  if (ff && ff.n >= 2) {
    const sortedE = Array.from(ff.db).sort((a, b) => a - b);
    const p10 = sortedE[Math.floor(ff.n * 0.1)], p95 = sortedE[Math.floor(ff.n * 0.95)];
    const sortedC = Array.from(ff.bright).sort((a, b) => a - b);
    const c10 = sortedC[Math.floor(ff.n * 0.1)], c90 = sortedC[Math.floor(ff.n * 0.9)];
    let prevE = -1;
    secs.forEach((sec, si) => {
      const [a, b] = secBarRange[si];
      if (b <= a) return;
      let e = 0, c = 0;
      for (let k = a; k < Math.min(b, ff.n); k++) {
        e += ff.db[k];
        c += ff.bright[k];
      }
      const cnt = Math.max(1, Math.min(b, ff.n) - a);
      e /= cnt;
      c /= cnt;
      const rel = Math.max(0, Math.min(1, (e - p10) / Math.max(3, p95 - p10)));
      const absE = Math.max(0, Math.min(1, (e + 40) / 28));
      const energy = 0.55 * rel + 0.45 * absE;
      const brightness = Math.max(0, Math.min(1, (c - c10) / Math.max(0.3, c90 - c10)));
      sections.push({
        t0: sections.length === 0 ? 0 : bars[a],
        t1: si === secs.length - 1 ? duration : slotTime(sec.s1),
        energy,
        brightness,
        jump: prevE < 0 ? 0 : energy - prevE,
        label: sec.seg.label,
        role: sec.seg.role,
        repeat: sec.seg.repeat,
        meter: meterLabel(sec.layout.h, slotSec, { compound: compoundIn(slotTime(sec.s0), slotTime(sec.s1)), accent: sec.layout.accent }),
        bars: b - a,
      });
      prevE = energy;
    });
    for (let i = 0; i + 1 < sections.length; i++) sections[i].t1 = sections[i + 1].t0;
  }
  if (!sections.length) sections.push({ t0: 0, t1: duration, energy: 0.5, brightness: 0.5, jump: 0, label: 'A', role: 'section', repeat: 0, meter: meterLabel(global.h, slotSec, { compound: compoundIn(0, duration), accent: globalLayout.accent }), bars: bars.length });

  // the track's meter = the one most bars are in
  const tally = new Map<string, number>();
  for (const s of sections) tally.set(s.meter, (tally.get(s.meter) ?? 0) + s.bars);
  let meter = meterLabel(global.h, slotSec, { compound: compoundIn(0, duration), accent: globalLayout.accent }), mb = -1;
  for (const [m, c] of tally) if (c > mb) {
    mb = c;
    meter = m;
  }

  onProgress?.(1);
  const grid = makeGrid(beats, beatPos, beatLen, bpm, sections);
  return { duration, bpm, pulses, beats, beatInBar: Uint8Array.from(beatPos), barLength: Uint8Array.from(beatLen), bars, meter, meterConfidence: global.confidence, beatSource: downHop ? 'beat-this' : 'dsp', offbeat, sections, grid };
}

function makeGrid(beats: Float64Array, pos: number[], len: number[], bpm: number, sections: Section[]): BeatSource & { meterAt(t: number): string; sectionAt(t: number): Section | undefined } {
  const nb = beats.length;
  const P = 60 / bpm;
  const sectionAt = (t: number) => sections.find((x) => t >= x.t0 && t < x.t1) ?? sections[sections.length - 1];
  return {
    bpm,
    confidence: nb > 8 ? 0.9 : 0,
    sectionAt,
    meterAt: (t: number) => sectionAt(t)?.meter ?? '4/4',
    phaseAt(t: number) {
      if (nb < 2) return { beat: 0, phase: 0, since: 1e9, index: -1, barBeat: 0, beatsPerBar: 4 };
      if (t < beats[0]) {
        const x = (t - beats[0]) / P;
        const index = Math.floor(x);
        const phase = x - index;
        const L = len[0] || 4;
        return { beat: x, phase, since: phase * P, index, barBeat: (((pos[0] + index) % L) + L) % L, beatsPerBar: L };
      }
      // binary search: last beat <= t
      let lo = 0, hi = nb - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (beats[mid] <= t) lo = mid;
        else hi = mid - 1;
      }
      const b0 = beats[lo];
      const b1 = lo + 1 < nb ? beats[lo + 1] : b0 + P;
      const phase = Math.min(1, (t - b0) / (b1 - b0));
      return { beat: lo + phase, phase, since: t - b0, index: lo, barBeat: pos[lo], beatsPerBar: len[lo] };
    },
  };
}
