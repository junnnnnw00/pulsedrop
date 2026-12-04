import { MusicAnalyzer, type BeatSource } from './music';
import { estimateTempo } from './beat';
import { NUM_LOG_BANDS } from './features';

export interface Section {
  t0: number;
  t1: number;
  energy: number; // 0..1 relative to the song
  brightness: number;
  jump: number; // energy change vs previous section (−1..1)
}

export interface TrackAnalysis {
  duration: number;
  bpm: number;
  beats: Float64Array; // beat times (s)
  downbeatOffset: number; // beats[i] is a downbeat when (i - offset) % 4 === 0
  sections: Section[];
  grid: BeatSource;
}

/** Full-track analysis for export: global tempo, DP beat tracking (Ellis 2007), downbeats, sections. */
export async function analyzeTrack(
  mono: Float32Array,
  sampleRate: number,
  onProgress?: (p: number) => void
): Promise<TrackAnalysis> {
  const an = new MusicAnalyzer(sampleRate);
  const hopSec = an.hopSec;
  const nHops = Math.floor(mono.length / 512);
  const odf = new Float32Array(nHops);
  const low = new Float32Array(nHops);
  const dbA = new Float32Array(nHops);
  const cen = new Float32Array(nHops);
  const bassR = new Float32Array(nHops);
  const bands = new Float32Array(nHops * NUM_LOG_BANDS);
  const chroma = new Float32Array(nHops * 12);
  let h = 0;
  an.onHop = (f, _a, o, l) => {
    if (h >= nHops) return;
    odf[h] = o;
    low[h] = l;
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

  // ---------- tempo ----------
  // median of windowed estimates (robust to intros/outros), then refine globally
  const win = Math.round(12 / hopSec);
  const ests: number[] = [];
  for (let s = 0; s + win <= n; s += Math.round(win / 2)) {
    const e = estimateTempo(odf, win, s, hopSec);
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
    const e = estimateTempo(odf, n, 0, hopSec);
    if (e.bpm > 0) bpm = e.bpm;
  }
  const P = 60 / bpm / hopSec; // period in hops

  // ---------- DP beat tracking ----------
  let sd = 0;
  for (let i = 0; i < n; i++) sd += odf[i] * odf[i];
  sd = Math.sqrt(sd / Math.max(1, n)) || 1;
  const local = new Float32Array(n);
  const gw = Math.max(1, Math.round(P / 16));
  for (let i = 0; i < n; i++) {
    let s = 0, w = 0;
    for (let k = -2 * gw; k <= 2 * gw; k++) {
      const j = i + k;
      if (j < 0 || j >= n) continue;
      const g = Math.exp(-0.5 * (k / gw) ** 2);
      s += g * odf[j];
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
  const beats = Float64Array.from(beatHops, (b) => (b + 1) * hopSec - 1024 / sampleRate); // centre of analysis window

  // ---------- downbeats ----------
  const lowAt = (hop: number) => {
    let m = 0;
    for (let d = -3; d <= 3; d++) if (hop + d >= 0 && hop + d < n) m = Math.max(m, low[hop + d]);
    return m;
  };
  const meanChroma = (a: number, b: number) => {
    const m = new Float32Array(12);
    for (let k = a; k < b; k++) for (let q = 0; q < 12; q++) m[q] += chroma[k * 12 + q];
    return m;
  };
  const chg = (i: number) => {
    // harmonic change between the beat intervals before/after beat i
    if (i < 1 || i >= beatHops.length - 1) return 0;
    const x = meanChroma(beatHops[i - 1], beatHops[i]);
    const y = meanChroma(beatHops[i], beatHops[i + 1]);
    let dot = 0, na = 0, nb = 0;
    for (let q = 0; q < 12; q++) {
      dot += x[q] * y[q];
      na += x[q] * x[q];
      nb += y[q] * y[q];
    }
    return 1 - dot / (Math.sqrt(na * nb) + 1e-9);
  };
  let lowMeanB = 0;
  for (const b of beatHops) lowMeanB += lowAt(b);
  lowMeanB = lowMeanB / Math.max(1, beatHops.length) + 1e-6;
  const score = [0, 0, 0, 0];
  for (let i = 0; i < beatHops.length; i++) score[i % 4] += 0.5 * (lowAt(beatHops[i]) / lowMeanB) + 2 * chg(i);
  let downbeatOffset = 0;
  for (let k = 1; k < 4; k++) if (score[k] > score[downbeatOffset]) downbeatOffset = k;

  // ---------- sections (bar-level novelty) ----------
  onProgress?.(0.9);
  const bars: number[] = [];
  for (let i = downbeatOffset; i < beatHops.length; i += 4) bars.push(beatHops[i]);
  const sections: Section[] = [];
  const D = 4 + NUM_LOG_BANDS;
  const B = bars.length - 1;
  if (B >= 6) {
    const feat: number[][] = [];
    const barEnergy: number[] = [];
    const barBright: number[] = [];
    for (let b = 0; b < B; b++) {
      const a = bars[b], e = bars[b + 1];
      let db = 0, c = 0, br = 0, on = 0;
      const bandMean = new Array(NUM_LOG_BANDS).fill(0);
      for (let k = a; k < e; k++) {
        db += Math.pow(10, dbA[k] / 10);
        c += Math.log2(Math.max(50, cen[k]));
        br += bassR[k];
        on += odf[k];
        for (let q = 0; q < NUM_LOG_BANDS; q++) bandMean[q] += bands[k * NUM_LOG_BANDS + q];
      }
      const len = Math.max(1, e - a);
      const dB = 10 * Math.log10(db / len + 1e-12);
      feat.push([dB / 6, c / len, (br / len) * 4, (on / len / sd) * 2, ...bandMean.map((x) => x / len)]);
      barEnergy.push(dB);
      barBright.push(c / len);
    }
    // z-score each dim
    for (let d = 0; d < D; d++) {
      let m = 0, v = 0;
      for (const f of feat) m += f[d];
      m /= B;
      for (const f of feat) v += (f[d] - m) ** 2;
      const s = Math.sqrt(v / B) || 1;
      for (const f of feat) f[d] = (f[d] - m) / s;
    }
    const norm = feat.map((f) => Math.hypot(...f) || 1);
    const S = (i: number, j: number) => {
      let s = 0;
      for (let d = 0; d < D; d++) s += feat[i][d] * feat[j][d];
      return s / (norm[i] * norm[j]);
    };
    const K = 4;
    const nov = new Float32Array(B);
    for (let i = 0; i < B; i++) {
      let s = 0;
      for (let u = -K; u < K; u++) {
        for (let v = -K; v < K; v++) {
          const a = i + u, b = i + v;
          if (a < 0 || b < 0 || a >= B || b >= B) continue;
          const sign = (u < 0) === (v < 0) ? 1 : -1;
          const g = Math.exp(-((u + 0.5) ** 2 + (v + 0.5) ** 2) / (2 * (K * 0.6) ** 2));
          s += sign * g * S(a, b);
        }
      }
      nov[i] = s;
    }
    let nm = 0, nv = 0;
    for (let i = 0; i < B; i++) nm += nov[i];
    nm /= B;
    for (let i = 0; i < B; i++) nv += (nov[i] - nm) ** 2;
    const nsd = Math.sqrt(nv / B);
    const bounds = [0];
    for (let i = 2; i < B - 1; i++) {
      let isMax = true;
      for (let k = -3; k <= 3; k++) if (k && i + k >= 0 && i + k < B && nov[i + k] > nov[i]) isMax = false;
      if (isMax && nov[i] > nm + 0.5 * nsd && i - bounds[bounds.length - 1] >= 4) bounds.push(i);
    }
    bounds.push(B);
    // energy normalisation across the song
    const sortedE = [...barEnergy].sort((a, b) => a - b);
    const p10 = sortedE[Math.floor(B * 0.1)], p95 = sortedE[Math.floor(B * 0.95)];
    const sortedC = [...barBright].sort((a, b) => a - b);
    const c10 = sortedC[Math.floor(B * 0.1)], c90 = sortedC[Math.floor(B * 0.9)];
    let prevE = -1;
    for (let s = 0; s < bounds.length - 1; s++) {
      const a = bounds[s], b = bounds[s + 1];
      let e = 0, c = 0;
      for (let k = a; k < b; k++) {
        e += barEnergy[k];
        c += barBright[k];
      }
      e /= b - a;
      c /= b - a;
      const rel = Math.max(0, Math.min(1, (e - p10) / Math.max(3, p95 - p10)));
      const absE = Math.max(0, Math.min(1, (e + 40) / 28));
      const energy = 0.55 * rel + 0.45 * absE;
      const brightness = Math.max(0, Math.min(1, (c - c10) / Math.max(0.3, c90 - c10)));
      sections.push({
        t0: s === 0 ? 0 : (bars[a] + 1) * hopSec,
        t1: s === bounds.length - 2 ? duration : (bars[b] + 1) * hopSec,
        energy,
        brightness,
        jump: prevE < 0 ? 0 : energy - prevE,
      });
      prevE = energy;
    }
  } else {
    sections.push({ t0: 0, t1: duration, energy: 0.5, brightness: 0.5, jump: 0 });
  }

  onProgress?.(1);
  const grid = makeGrid(beats, downbeatOffset, bpm);
  return { duration, bpm, beats, downbeatOffset, sections, grid };
}

function makeGrid(beats: Float64Array, downbeatOffset: number, bpm: number): BeatSource {
  const nb = beats.length;
  const P = 60 / bpm;
  return {
    bpm,
    confidence: nb > 8 ? 0.9 : 0,
    phaseAt(t: number) {
      if (nb < 2) return { beat: 0, phase: 0, since: 1e9, index: -1, barBeat: 0 };
      // binary search: last beat <= t
      let lo = 0, hi = nb - 1;
      if (t < beats[0]) {
        const x = (t - beats[0]) / P;
        const index = Math.floor(x);
        const phase = x - index;
        return { beat: x, phase, since: phase * P, index, barBeat: (((index - downbeatOffset) % 4) + 4) % 4 };
      }
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (beats[mid] <= t) lo = mid;
        else hi = mid - 1;
      }
      const b0 = beats[lo];
      const b1 = lo + 1 < nb ? beats[lo + 1] : b0 + P;
      const phase = Math.min(1, (t - b0) / (b1 - b0));
      return { beat: lo + phase, phase, since: t - b0, index: lo, barBeat: (((lo - downbeatOffset) % 4) + 4) % 4 };
    },
  };
}
