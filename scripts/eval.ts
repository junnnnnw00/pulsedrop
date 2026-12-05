// How well does the analysis follow a real song? One table per file, for the four ways the app listens:
//   offline (video export) with the built-in tracker and with Beat This!, and live with the built-in
//   tracker and with Beat This! Live.
//   npx tsx scripts/eval.ts song.mp3 [--bpm 144]      (--bpm: the true tempo when the song keeps one)
// Without --bpm the reference is the raw Beat This! beat list (median interval in 10 s windows).
import * as ort from 'onnxruntime-web';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { decode } from './analyze';
import { analyzeTrack, type TrackAnalysis } from '../src/audio/offline';
import { MusicAnalyzer } from '../src/audio/music';
import { BeatThisLive } from '../src/audio/beatlive';
import { loadBeatThis, beatThis } from '../src/audio/beatthis';

const M = 'public/models/';
const WIN = 10;
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);
/** same tempo, allowing the usual metrical levels */
const sameTempo = (a: number, b: number, tol = 0.04) => a > 0 && b > 0 && Math.abs(a / b - 1) < tol;
const level = (a: number, b: number) => [2, 0.5, 3, 1 / 3, 1.5, 2 / 3].some((q) => sameTempo(a, b * q));

/** tempo in each window from a beat list (0 where there are too few beats) */
function windowTempo(beats: ArrayLike<number>, duration: number) {
  const out: number[] = [];
  for (let t0 = 0; t0 < duration; t0 += WIN) {
    const iv: number[] = [];
    for (let i = 1; i < beats.length; i++) if (beats[i] >= t0 && beats[i] < t0 + WIN) iv.push(beats[i] - beats[i - 1]);
    out.push(iv.length >= 4 ? 60 / median(iv) : 0);
  }
  return out;
}
/** RMS level in each window, dB */
function windowDb(x: Float32Array, sr: number) {
  const out: number[] = [];
  for (let i = 0; i < x.length; i += WIN * sr) {
    let s = 0;
    const e = Math.min(x.length, i + WIN * sr);
    for (let k = i; k < e; k++) s += x[k] * x[k];
    out.push(10 * Math.log10(s / (e - i) + 1e-12));
  }
  return out;
}

function score(name: string, tempo: number[], ref: number[], db: number[], extra: string) {
  let ok = 0, lvl = 0, n = 0, inSilence = 0, silent = 0;
  for (let w = 0; w < ref.length; w++) {
    if (db[w] < -60) {
      silent++;
      if (tempo[w] > 0) inSilence++;
      continue;
    }
    if (!(ref[w] > 0)) continue;
    n++;
    if (sameTempo(tempo[w], ref[w])) ok++;
    else if (level(tempo[w], ref[w])) lvl++;
  }
  const changes = tempo.filter((v, i) => i > 0 && v > 0 && tempo[i - 1] > 0 && !sameTempo(v, tempo[i - 1])).length;
  console.log(`  ${name.padEnd(16)} tempo right ${String(Math.round((100 * ok) / Math.max(1, n))).padStart(3)}%  other level ${String(Math.round((100 * lvl) / Math.max(1, n))).padStart(3)}%  tempo changes ${String(changes).padStart(3)}  beats in silence ${inSilence}/${silent} windows  ${extra}`);
}

const offlineExtra = (an: TrackAnalysis) => `${an.bpm.toFixed(1)} BPM ${an.meter}, ${an.tempos.length} tempo runs, ${an.sections.length} sections / ${new Set(an.sections.map((s) => s.label)).size} labels, meters ${[...new Set(an.sections.map((s) => s.meter))].join(' ')}`;

/** every how many seconds the audio heard so far is read again by the whole-song model, and how long that takes */
const GUIDE_EVERY = 25, GUIDE_COST = 0.11, GUIDE_SPAN = 90; // as in src/audio/heard.ts

async function live(x: Float32Array, sr: number, duration: number, withModel: boolean, guideWith?: (x: Float32Array) => Promise<TrackAnalysis>) {
  let nextGuide = 30, due = Infinity, ready: TrackAnalysis | null = null, from = 0;
  const downs: number[] = [];
  const a = new MusicAnalyzer(sr);
  const rawPeaks: number[] = [];
  let nn: BeatThisLive | null = null;
  if (withModel) {
    const session = await ort.InferenceSession.create(readFileSync(M + 'beat_this_live.onnx'));
    nn = new BeatThisLive(ort as any, session as any, JSON.parse(readFileSync(M + 'beat_this_live.json', 'utf8')), sr);
    a.useLiveModel(nn);
    // what the model itself marked, before the beat clock: peaks of its beat activation
    const inner = nn.onFrame!;
    let p1 = -9, p2 = -9, t1 = 0;
    nn.onFrame = (t, b, d) => {
      if (p1 > 0 && p1 >= p2 && p1 > b && (!rawPeaks.length || t1 - rawPeaks[rawPeaks.length - 1] > 0.2)) rawPeaks.push(t1);
      p2 = p1; p1 = b; t1 = t;
      inner(t, b, d);
    };
  }
  const beats: number[] = [];
  const onBeat = (_i: number, t: number, d: boolean) => { beats.push(t); if (d) downs.push(t); };
  a.tracker.onBeat = onBeat;
  let sections = 0;
  const idents = new Set<string>(), meters = new Set<string>();
  for (let i = 0; i < x.length; i += 512) {
    a.push(x.subarray(i, i + 512));
    if (nn) await nn.idle();
    const now = i / sr;
    if (guideWith && now >= nextGuide && !ready) {
      // as in the app: analyse what was heard, and have the answer some seconds later
      from = Math.max(0, i - GUIDE_SPAN * sr);
      ready = await guideWith(x.subarray(from, i));
      due = now + 2 + GUIDE_COST * ((i - from) / sr);
      nextGuide = Math.max(now + GUIDE_EVERY, due);
    }
    if (ready && now >= due) {
      a.guide(ready, from / sr);
      ready = null;
    }
    for (const e of a.drainEvents()) {
      if (e.type === 'section') sections++;
      if (e.type === 'ident' && e.label) idents.add(e.label);
    }
    if (a.tracker.confidence > 0.2) meters.add(a.tracker.meter);
  }
  return { beats, downs, guided: a.tracker.guided, raw: windowTempo(rawPeaks, duration), tempo: windowTempo(beats, duration), extra: `ends at ${a.tracker.bpm.toFixed(1)} BPM, ${sections} section changes / ${idents.size} labels, meters ${[...meters].join(' ')}` };
}

(async () => {
  const args = process.argv.slice(2);
  const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--bpm');
  const trueBpm = args.includes('--bpm') ? +args[args.indexOf('--bpm') + 1] : 0;
  const sr = 44100;
  const bt = await loadBeatThis(ort as any, readFileSync(M + 'mel_spectrogram.onnx'), readFileSync(M + 'beat_this_small.onnx'));
  for (const f of files) {
    const x = decode(f, sr);
    const duration = x.length / sr;
    const db = windowDb(x, sr);
    const raw = await beatThis(bt, x, sr);
    const ref = trueBpm ? db.map(() => trueBpm) : windowTempo(raw.beats, duration);
    console.log(`\n${basename(f)}  ${mmss(duration)}  reference: ${trueBpm ? `${trueBpm} BPM throughout` : 'raw Beat This! beats'}`);
    if (!trueBpm) console.log('  reference tempo per 10 s: ' + ref.map((v) => (v ? v.toFixed(0) : '-')).join(' '));
    const silent = db.map((v, i) => (v < -60 ? mmss(i * WIN) : '')).filter(Boolean);
    if (silent.length) console.log('  silent windows: ' + silent.join(' '));
    const dsp = await analyzeTrack(x, sr);
    score('offline, DSP', windowTempo(dsp.pulses, duration), ref, db, offlineExtra(dsp));
    const mod = await analyzeTrack(x, sr, undefined, raw);
    score('offline, model', windowTempo(mod.pulses, duration), ref, db, offlineExtra(mod));
    if (args.includes('--offline')) continue;
    if (!args.includes('--model-only')) {
      const l1 = await live(x, sr, duration, false);
      score('live, DSP', l1.tempo, ref, db, l1.extra);
    }
    const l2 = await live(x, sr, duration, true);
    score('live, model', l2.tempo, ref, db, l2.extra);
    score('  its raw peaks', l2.raw, ref, db, '(the live model alone, before our beat clock)');
    if (args.includes('--guided')) {
      const l3 = await live(x, sr, duration, true, async (part) => analyzeTrack(part, sr, undefined, await beatThis(bt, part, sr)));
      score('live, guided', l3.tempo, ref, db, `${l3.extra}; corrections: level ${l3.guided.level}, half-beat ${l3.guided.phase}, bar line ${l3.guided.bar}`);
      // beats and first beats against the whole-song analysis (the same family of model, seeing the whole song)
      const f = (est: number[], refT: ArrayLike<number>) => {
        const r = Array.from(refT).filter((t) => t > 12), e = est.filter((t) => t > 12);
        let hit = 0, j = 0;
        for (const t of e) {
          while (j < r.length && r[j] < t - 0.07) j++;
          if (j < r.length && Math.abs(r[j] - t) <= 0.07) { hit++; j++; }
        }
        return hit ? (2 * hit) / (e.length + r.length) : 0;
      };
      const pc = (v: number) => `${Math.round(100 * v)}%`;
      console.log(`  against the whole-song analysis: beats ${pc(f(l2.beats, mod.beats))} → ${pc(f(l3.beats, mod.beats))} guided, first beats ${pc(f(l2.downs, mod.bars))} → ${pc(f(l3.downs, mod.bars))} guided`);
      if (args.includes('--trace')) console.log('  guided clock per 10 s: ' + l3.tempo.map((v) => (v ? v.toFixed(0) : '-')).join(' '));
    }
    if (args.includes('--trace')) console.log('  live clock per 10 s: ' + l2.tempo.map((v) => (v ? v.toFixed(0) : '-')).join(' ') + '\n  raw peaks per 10 s:  ' + l2.raw.map((v) => (v ? v.toFixed(0) : '-')).join(' '));
  }
})();
