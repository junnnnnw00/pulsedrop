// Music that is only heard (src/audio/heard.ts), end to end, without the app:
//   pass 1: the song plays through once; every 25 s what was heard is read by the whole-song model and the
//           live clock is checked against it; at the end the analysis is kept.
//   pass 2: the song plays again, from somewhere in the middle, a little quieter, with noise, and with the
//           player's position reported wrong by half a second. Is the place found, and how exact are the beats?
//   npx tsx scripts/eval-heard.ts <song> [--from 37]
import * as ort from 'onnxruntime-web';
import { readFileSync } from 'node:fs';
import { decode } from './analyze';
import { analyzeTrack, withGrid, type TrackAnalysis } from '../src/audio/offline';
import { MusicAnalyzer } from '../src/audio/music';
import { loadBeatThis, beatThis } from '../src/audio/beatthis';
import { BeatThisLive } from '../src/audio/beatlive';
import { HeardSession, type HeardRecord } from '../src/audio/heard';

const M = 'public/models/';
const args = process.argv.slice(2);
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--from')!;
const from = args.includes('--from') ? +args[args.indexOf('--from') + 1] : 37;

(async () => {
  const sr = 44100;
  const x = decode(file, sr);
  const dur = x.length / sr;
  const bt = await loadBeatThis(ort as any, readFileSync(M + 'mel_spectrogram.onnx'), readFileSync(M + 'beat_this_small.onnx'));
  const whole = await analyzeTrack(x, sr, undefined, await beatThis(bt, x, sr));
  const kept = new Map<string, HeardRecord>();
  // analyses take time in the app; here each is held back for as long as it would take there
  let clock = () => 0;
  let gate: Promise<void> = Promise.resolve();
  let idle: () => Promise<unknown> = async () => undefined;
  const pending: { at: number; done: () => void }[] = [];
  const session = () => new HeardSession({
    analyse: async (mono, s) => {
      // one model at a time here (in the app they run in two workers)
      let open!: () => void;
      gate = new Promise<void>((r) => (open = r));
      await idle();
      const a = await analyzeTrack(mono, s, undefined, await beatThis(bt, mono, s));
      open();
      await new Promise<void>((done) => pending.push({ at: clock() + 2 + 0.11 * (mono.length / s), done }));
      return a;
    },
    load: async (k) => kept.get(k),
    save: async (r) => void kept.set(r.key, r),
    revive: withGrid,
    strip: ({ grid: _g, ...d }) => d,
  });
  const meta = { title: 'song', artist: 'artist', duration: dur };
  const liveModel = async (a: MusicAnalyzer) => {
    const s = await ort.InferenceSession.create(readFileSync(M + 'beat_this_live.onnx'));
    const nn = new BeatThisLive(ort as any, s as any, JSON.parse(readFileSync(M + 'beat_this_live.json', 'utf8')), sr);
    a.useLiveModel(nn);
    return nn;
  };
  const tick = async () => {
    for (let i = pending.length - 1; i >= 0; i--) if (clock() >= pending[i].at) pending.splice(i, 1)[0].done();
    await new Promise((r) => setImmediate(r));
  };

  // ---------------- pass 1
  {
    const a = new MusicAnalyzer(sr);
    const nn = await liveModel(a);
    idle = () => nn.idle();
    const hs = session();
    clock = () => a.time;
    hs.attach(a, sr);
    hs.song(meta, 0);
    for (let i = 0; i < x.length; i += 512) {
      await gate;
      a.push(x.subarray(i, i + 512));
      await nn.idle();
      if (i % (512 * 40) === 0) await tick();
    }
    hs.song({ title: 'next', artist: 'artist', duration: 200 }, 0.2);
    idle = async () => undefined;
    for (let k = 0; k < 6000 && !kept.size; k++) { clock = () => Infinity; await tick(); await new Promise((r) => setTimeout(r, 50)); }
    const g = a.tracker.guided;
    console.log(`pass 1: ${hs.stats.readings} readings of the heard audio; corrections to the live clock: level ${g.level}, half-beat ${g.phase}, bar line ${g.bar}; kept: ${kept.size ? `${kept.values().next().value!.seconds.toFixed(0)} s, ${(kept.values().next().value!.env.length / 1024).toFixed(0)} kB of onsets` : 'NOTHING'}`);
  }
  if (!kept.size) return;

  // ---------------- pass 2
  {
    const a = new MusicAnalyzer(sr);
    const hs = session();
    clock = () => a.time;
    hs.attach(a, sr);
    // the same recording as another capture would hear it: from a different sample, quieter, with noise
    const start = Math.round(from * sr) + 137;
    let seed = 7;
    const noise = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 0.004;
    const y = Float32Array.from(x.subarray(start), (v) => 0.6 * v + noise());
    hs.song(meta, from + 0.5); // the player says half a second later than it is
    await tick();
    let foundAt = -1;
    const err: number[] = [];
    let wrongBar = 0, n = 0;
    const beats = whole.beats, bars = Array.from(whole.bars);
    for (let i = 0; i < y.length; i += 512) {
      await gate;
      a.push(y.subarray(i, i + 512));
      if (i % (512 * 20) === 0) await tick();
      if (i % (512 * 86) === 0) hs.position(from + 0.5 + a.time, true);
      const k = hs.frame(a.time);
      if (!k) continue;
      if (foundAt < 0) foundAt = a.time;
      // where the kept analysis says we are in the song, against where we really are
      const truth = start / sr + a.time;
      err.push(k.songTime(a.time) - truth);
      // and the beat it shows against the whole-song analysis of the original
      const p = k.phaseAt(a.time);
      let j = 0;
      while (j + 1 < beats.length && beats[j + 1] <= truth) j++;
      if (truth > beats[0] && j + 1 < beats.length) {
        n++;
        const isBar = bars.some((b) => Math.abs(b - beats[j]) < 0.02);
        if ((p.barBeat === 0) !== isBar && p.phase > 0.2 && p.phase < 0.8) wrongBar++;
      }
    }
    const abs = err.map(Math.abs).sort((p, q) => p - q);
    const q = (f: number) => (abs.length ? (1000 * abs[Math.min(abs.length - 1, Math.floor(abs.length * f))]).toFixed(0) : '-');
    console.log(`pass 2 (from ${from} s, position reported 0.5 s late): place found after ${foundAt < 0 ? 'NEVER' : foundAt.toFixed(1) + ' s'}; followed ${((100 * err.length * 512) / y.length).toFixed(0)}% of the rest`);
    console.log(`        position error: median ${q(0.5)} ms, 95% under ${q(0.95)} ms, worst ${q(1)} ms; first beat of the bar shown wrongly ${n ? ((100 * wrongBar) / n).toFixed(1) : '-'}% of the time`);
  }
})();
