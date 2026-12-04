// The learned beat models: front end parity and a streaming smoke test.
import * as ort from 'onnxruntime-web';
import { readFileSync } from 'node:fs';
import { synth } from '../src/dev/synth';
import { LogMel, Resampler22k } from '../src/audio/logmel';
import { MusicAnalyzer } from '../src/audio/music';
import { BeatThisLive } from '../src/audio/beatlive';
import { loadBeatThis, beatThis } from '../src/audio/beatthis';
import { analyzeTrack } from '../src/audio/offline';

const M = 'public/models/';
let fails = 0;
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); };

(async () => {
  console.log('--- models ---');
  const s = synth({ bpm: 120, seconds: 40, sr: 44100 });
  // 1. our streaming log-mel equals the reference mel graph
  const melS = await ort.InferenceSession.create(readFileSync(M + 'mel_spectrogram.onnx'));
  const rs = new Resampler22k(44100), lm = new LogMel();
  const x22: number[] = [], frames: Float32Array[] = [];
  for (let i = 0; i < 44100 * 8; i += 512) rs.push(s.x.subarray(i, i + 512), (v) => { x22.push(v); lm.push(v, (m) => frames.push(m)); });
  const ref = (await melS.run({ audio_pcm: new ort.Tensor('float32', Float32Array.from(x22), [1, x22.length]) })).mel_spectrogram.data as Float32Array;
  let maxd = 0;
  for (let t = 3; t < frames.length - 3; t++) for (let m = 0; m < 128; m++) maxd = Math.max(maxd, Math.abs(frames[t][m] - ref[t * 128 + m]));
  check(maxd < 1e-3, `log-mel front end matches the reference graph (max difference ${maxd.toExponential(1)})`);

  // 2. Beat This! Live drives the live clock
  const session = await ort.InferenceSession.create(readFileSync(M + 'beat_this_live.onnx'));
  const meta = JSON.parse(readFileSync(M + 'beat_this_live.json', 'utf8'));
  const a = new MusicAnalyzer(44100);
  const nn = new BeatThisLive(ort as any, session as any, meta, 44100);
  a.useLiveModel(nn);
  const beats: number[] = [];
  a.tracker.onBeat = (_i, t) => beats.push(t);
  for (let i = 0; i < s.x.length; i += 512) { a.push(s.x.subarray(i, i + 512)); await nn.idle(); }
  const late = beats.filter((t) => t > 15);
  const hit = late.filter((t) => s.beats.some((b) => Math.abs(b - t) < 0.07)).length / Math.max(1, late.length);
  check(Math.abs(a.tracker.bpm - 120) < 3 && hit > 0.9, `Beat This! Live: ${a.tracker.bpm.toFixed(1)} BPM (true 120), ${(hit * 100).toFixed(0)}% of beats within 70 ms, ${nn.msPerFrame.toFixed(1)} ms per frame`);

  // 3. Beat This! (whole track) feeds the offline analysis
  const bt = await loadBeatThis(ort as any, readFileSync(M + 'mel_spectrogram.onnx'), readFileSync(M + 'beat_this_small.onnx'));
  const r = await beatThis(bt, s.x, 44100);
  const an = await analyzeTrack(s.x, 44100, undefined, r);
  const down = Array.from(an.bars).filter((t) => t > 4);
  const dhit = down.filter((t) => s.downbeats.some((b) => Math.abs(b - t) < 0.07)).length / Math.max(1, down.length);
  check(an.beatSource === 'beat-this' && Math.abs(an.bpm - 120) < 3 && an.meter === '4/4' && dhit > 0.9, `Beat This! offline: ${an.bpm.toFixed(1)} BPM, ${an.meter}, ${(dhit * 100).toFixed(0)}% of bar lines within 70 ms`);
  console.log(fails ? `\n${fails} failing` : '\nall passed');
  if (fails) process.exit(1);
})();
