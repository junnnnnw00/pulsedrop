// Measured data for the "How Pulsedrop hears a song" page (site/how/). Everything on that page is drawn from
// what the analysis in src/audio actually produced: nothing is sketched by hand.
//   npx tsx scripts/how-data.ts "<steady song>" "<long, changing song>" ["<song with unusual meters>"]   →  site/how/data.json
// No audio leaves this script: only tempo curves, activations, similarity matrices and section lists.
import * as ort from 'onnxruntime-web';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { decode } from './analyze';
import { analyzeTrack, type TrackAnalysis } from '../src/audio/offline';
import { MusicAnalyzer } from '../src/audio/music';
import { estimateMeter, meterLabel, type SlotFeatures } from '../src/audio/meter';
import { loadBeatThis, beatThis, type BeatThisResult } from '../src/audio/beatthis';
import { synthForm } from '../src/dev/synth';

const M = 'public/models/';
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const sig = (v: number) => 1 / (1 + Math.exp(-v));

function levels(x: Float32Array, sr: number, t0: number, t1: number) {
  // what Milkdrop gives a preset: the bass level, hop by hop
  const a = new MusicAnalyzer(sr);
  const bass: number[] = [];
  a.onHop = () => {
    if (a.time >= t0 && a.time < t1) bass.push(r2(a.levels.val[0]));
  };
  const s0 = Math.max(0, Math.floor((t0 - 20) * sr));
  const base = s0 / sr;
  const b = new MusicAnalyzer(sr);
  const out: number[] = [];
  b.onHop = () => {
    const t = base + b.time;
    if (t >= t0 && t < t1) out.push(r2(b.levels.val[0]));
  };
  for (let i = s0; i < Math.min(x.length, Math.ceil(t1 * sr)); i += 512) b.push(x.subarray(i, i + 512));
  return { hopSec: b.hopSec, bass: out };
}

function rmsStrip(x: Float32Array, sr: number, step: number) {
  const out: number[] = [];
  for (let i = 0; i < x.length; i += step * sr) {
    let s = 0;
    const e = Math.min(x.length, i + step * sr);
    for (let k = i; k < e; k++) s += x[k] * x[k];
    out.push(Math.round(10 * Math.log10(s / (e - i) + 1e-12)));
  }
  return out;
}

function timeline(an: TrackAnalysis, x: Float32Array, sr: number) {
  return {
    duration: r2(an.duration),
    bpm: r2(an.bpm),
    meter: an.meter,
    tempos: an.tempos.map((t) => ({ t0: r2(t.t0), bpm: r2(t.bpm) })),
    sections: an.sections.map((s) => ({ t0: r2(s.t0), t1: r2(s.t1), label: s.label, role: s.role, energy: r2(s.energy), meter: s.meter, bars: s.bars })),
    bars: an.bars.length,
    beats: an.beats.length,
    db: rmsStrip(x, sr, 2),
  };
}

/** bar × bar similarity, at most `max` on a side, as one digit per cell */
function matrix(dbg: any, max: number) {
  const times: number[] = dbg.barTimes;
  const B = Math.round(Math.sqrt(dbg.S.length));
  const k = Math.max(1, Math.ceil(B / max));
  const n = Math.floor(B / k);
  let cells = '';
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    let s = 0;
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) s += dbg.S[(i * k + a) * B + j * k + b];
    cells += Math.max(0, Math.min(9, Math.round(((s / (k * k) + 1) / 2) * 9)));
  }
  const nov: number[] = [];
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let a = 0; a < k; a++) m = Math.max(m, dbg.novelty[i * k + a] ?? 0);
    nov.push(r2(m));
  }
  return { n, cells, novelty: nov, t: Array.from({ length: n + 1 }, (_, i) => r2(times[Math.min(times.length - 1, i * k)])) };
}

/**
 * A passage cut into half-beats, as the meter estimate sees it: onset strength per half-beat, and the score of
 * every bar length. `pulses` are the beats the tracker found; the passage runs from tA to tB.
 */
function fold(x: Float32Array, sr: number, pulses: ArrayLike<number>, tA: number, tB: number) {
  const pad = 3;
  const s0 = Math.max(0, Math.floor((tA - pad) * sr)), s1 = Math.min(x.length, Math.ceil((tB + 1) * sr));
  const base = s0 / sr;
  const a = new MusicAnalyzer(sr);
  const odf: number[] = [], low: number[] = [], high: number[] = [], chroma: Float32Array[] = [];
  a.onHop = (f, _a, o, l, h) => { odf.push(o); low.push(l); high.push(h); chroma.push(Float32Array.from(f.chroma)); };
  for (let i = s0; i < s1; i += 512) a.push(x.subarray(i, Math.min(s1, i + 512)));
  const hop = (t: number) => (t - base + 1024 / sr) / a.hopSec - 1;
  const ps = Array.from(pulses).filter((t) => t >= tA && t <= tB);
  const slotT: number[] = [];
  for (let i = 0; i < ps.length; i++) { slotT.push(ps[i]); if (i + 1 < ps.length) slotT.push((ps[i] + ps[i + 1]) / 2); }
  const n = slotT.length - 1;
  const sl: SlotFeatures = { n, onset: new Float32Array(n), low: new Float32Array(n), high: new Float32Array(n), chroma: new Float32Array(n * 12) };
  const P = (ps[ps.length - 1] - ps[0]) / (ps.length - 1) / a.hopSec;
  for (let i = 0; i < n; i++) {
    const c = Math.round(hop(slotT[i])), w = Math.max(1, Math.round(P / 8));
    for (let k = c - w; k <= c + w; k++) if (k >= 0 && k < odf.length) {
      sl.onset[i] = Math.max(sl.onset[i], odf[k]); sl.low[i] = Math.max(sl.low[i], low[k]); sl.high[i] = Math.max(sl.high[i], high[k]);
    }
    const e = Math.min(odf.length, Math.max(c + 1, Math.round(hop(slotT[i + 1]))));
    for (let k = Math.max(0, c); k < e; k++) for (let q = 0; q < 12; q++) sl.chroma[i * 12 + q] += chroma[k][q];
  }
  const est = estimateMeter(sl);
  const slotSec = (P * a.hopSec) / 2;
  const sorted = Array.from(sl.onset).sort((p, q) => p - q);
  const top = sorted[Math.floor(sorted.length * 0.97)] || 1;
  const show = Math.min(n, 240);
  return {
    h: est.h, confidence: r2(est.confidence), label: meterLabel(est.h, slotSec), slotSec: r3(slotSec), start: r3(slotT[0]),
    scores: Object.fromEntries(Object.entries(est.scores).map(([k, v]) => [k, r3(v as number)])),
    onset: Array.from(sl.onset.subarray(0, show), (v) => r2(Math.min(1, v / top))),
    times: slotT.slice(0, show + 1).map(r2),
  };
}

async function song(file: string, bt: any) {
  const sr = 44100;
  const x = decode(file, sr);
  const raw: BeatThisResult = await beatThis(bt, x, sr);
  const dbg: any = {};
  (globalThis as any).__structDebug = dbg;
  const an = await analyzeTrack(x, sr, undefined, raw);
  (globalThis as any).__structDebug = undefined;
  return { x, sr, raw, an, dbg };
}

(async () => {
  // the third song, if given, is where the examples of unusual bar lengths come from (else the long one)
  const [steady, long, odd] = process.argv.slice(2);
  const bt = await loadBeatThis(ort as any, readFileSync(M + 'mel_spectrogram.onnx'), readFileSync(M + 'beat_this_small.onnx'));
  const out: any = {};
  let longSong: Awaited<ReturnType<typeof song>> | null = null;

  // ---------------------------------------------------------------- the steady song
  {
    const s = await song(steady, bt);
    const t0 = 96, t1 = 112;
    const lv = levels(s.x, s.sr, t0, t1);
    const act = Array.from(s.raw.beatAct.subarray(t0 * 50, t1 * 50), (v) => r2(sig(v)));
    const down = Array.from(s.raw.downAct.subarray(t0 * 50, t1 * 50), (v) => r2(sig(v)));
    // tempo of a 12 s window of the model's marks, read two ways
    // Which level is the beat? Strength on the model's beats and halfway between them, heard two ways:
    // as onset strength (strummed eighths are as strong as the beats) and as the model's own marks.
    const a2 = new MusicAnalyzer(s.sr);
    const odfH: number[] = [];
    a2.onHop = (_f, _a, o) => { odfH.push(o); };
    for (let i = 0; i < s.x.length; i += 512) a2.push(s.x.subarray(i, i + 512));
    const hopOf = (t: number) => Math.round((t + 1024 / s.sr) / a2.hopSec - 1);
    const pk = (arr: ArrayLike<number>, c: number, w: number) => { let m = 0; for (let k = c - w; k <= c + w; k++) if (k >= 0 && k < arr.length && arr[k] > m) m = arr[k]; return m; };
    const actS = Float32Array.from(s.raw.beatAct, sig);
    let dOn = 0, dOff = 0, mOn = 0, mOff = 0, cnt = 0;
    const ps = Array.from(s.an.pulses);
    for (let i = 0; i + 1 < ps.length; i++) {
      const mid = (ps[i] + ps[i + 1]) / 2;
      dOn += pk(odfH, hopOf(ps[i]), 4); dOff += pk(odfH, hopOf(mid), 4);
      mOn += pk(actS, Math.round(ps[i] * 50), 2); mOff += pk(actS, Math.round(mid * 50), 2);
      cnt++;
    }
    const levelDecision = { onsetOn: r3(dOn / cnt), onsetOff: r3(dOff / cnt), onsetRatio: r2(dOff / dOn), modelOn: r3(mOn / cnt), modelOff: r3(mOff / cnt), modelRatio: r2(mOff / mOn), bpm: r2(s.an.bpm) };
    console.log('level decision', levelDecision);
    out.steady = {
      excerpt: { t0, t1, hopSec: r3(lv.hopSec * 1000) / 1000, bass: lv.bass, act, down, beats: Array.from(s.an.beats).filter((t) => t >= t0 && t < t1).map(r3), bars: Array.from(s.an.bars).filter((t) => t >= t0 && t < t1).map(r3) },
      level: levelDecision,
      timeline: timeline(s.an, s.x, s.sr),
      matrix: matrix(s.dbg, 200),
    };
  }

  // ---------------------------------------------------------------- the long, changing song
  {
    const s = await song(long, bt);
    out.long = { timeline: timeline(s.an, s.x, s.sr), matrix: matrix(s.dbg, 180) };
    longSong = s;
  }

  // ---------------------------------------------------------------- bars that are not four
  // one synthetic song whose answer is known, then passages of the long song where another bar length was found
  {
    const s = synthForm([{ bars: 44, groups: [2, 2, 3], unitBpm: 240 }]);
    const an = await analyzeTrack(s.x, s.sr);
    out.folds = [{ id: 'synth', known: '7/8', meter: an.meter, t0: 0, t1: 0, audio: 'seven.m4a', ...fold(s.x, s.sr, an.pulses, 2, s.duration - 2) }];
    // the test song itself, to listen to beside the figure (it is ours: made by src/dev/synth.ts)
    const cut = s.x.subarray(0, Math.min(s.x.length, 34 * s.sr));
    const enc = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(s.sr), '-ac', '1', '-i', '-', '-c:a', 'aac', '-b:a', '64k', 'site/how/seven.m4a'], { input: Buffer.from(cut.buffer, cut.byteOffset, cut.byteLength) });
    if (enc.status !== 0) console.warn('could not write seven.m4a:', String(enc.stderr));
    const L = odd ? await song(odd, bt) : longSong!;
    const title = (odd ?? long).split('/').pop()!.replace(/\.[^.]+$/, '').replace(/^Dream Theater - /, '').replace(/ \(Audio\)$/, '');
    const found: any[] = [];
    for (const q of L.an.sections) {
      if (q.role === 'silence' || q.bars < 5) continue;
      const f = fold(L.x, L.sr, L.an.pulses, q.t0, q.t1);
      console.log(`fold ${q.t0.toFixed(0)}-${q.t1.toFixed(0)} s: section says ${q.meter}, this passage alone ${f.label} (h ${f.h}, conf ${f.confidence})`);
      // only passages where the passage alone gives the bar length the whole analysis gave
      if (f.label !== q.meter || f.confidence < 0.15) continue;
      // a second reading of the same passage: the bars the model marked itself, and how many of our beats each holds
      const downs = Array.from(L.raw.downbeats).filter((t) => t >= q.t0 - 0.1 && t <= q.t1 + 0.1);
      const per: Record<number, number> = {};
      for (let i = 0; i + 1 < downs.length; i++) {
        const k = Array.from(L.an.beats).filter((b) => b >= downs[i] - 0.06 && b < downs[i + 1] - 0.06).length;
        per[k] = (per[k] ?? 0) + 1;
      }
      const top = Object.entries(per).sort((a, b) => b[1] - a[1])[0];
      const bpmAt = [...L.an.tempos].reverse().find((t) => t.t0 <= q.t0 + 1)?.bpm ?? L.an.bpm;
      found.push({ id: `long-${Math.round(q.t0)}`, title, meter: q.meter, t0: r2(q.t0), t1: r2(q.t1), bars: q.bars, bpm: r2(bpmAt), model: top ? { beats: +top[0], bars: top[1], of: Math.max(0, downs.length - 1) } : null, ...f });
    }
    // per bar length, the passage that shows it best; the clearest unusual one first, the test song last
    const best = new Map<string, any>();
    for (const f of found) if (!best.has(f.meter) || f.confidence * Math.min(f.bars, 12) > best.get(f.meter).confidence * Math.min(best.get(f.meter).bars, 12)) best.set(f.meter, f);
    const real = [...best.values()].sort((p, q) => Number(p.h === 8) - Number(q.h === 8) || q.confidence - p.confidence);
    out.folds = [...real, ...out.folds];
  }

  writeFileSync('site/how/data.json', JSON.stringify(out));
  console.log('site/how/data.json', (JSON.stringify(out).length / 1024).toFixed(0), 'kB');
})();
