// usage: npx tsx scripts/song.mts file [dsp]  — the live path as the app runs it, with a fake engine for the director
import * as ort from 'onnxruntime-web';
import { readFileSync } from 'node:fs';
import { decode } from './analyze';
import { MusicAnalyzer } from '../src/audio/music';
import { BeatThisLive } from '../src/audio/beatlive';
import { Director } from '../src/director/director';
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const index = JSON.parse(readFileSync('src/presets/index.json', 'utf8'));
const prof = JSON.parse(readFileSync('src/presets/profile.json', 'utf8'));
const info = index.map((x: any, i: number) => { const p = prof[x.n]; return { i, name: x.n, motion: p?.[0] ?? .5, lum: p?.[1] ?? .5, sat: p?.[2] ?? .5, detail: p?.[3] ?? .5, react: p?.[4] ?? .5, hue: p?.[5] ?? .5 }; });
const lib: any = { size: info.length, info, profiled: true, eligible: (i: number) => prof[index[i].n]?.[6] !== 1, isFav: () => false, isBanned: () => false, markBroken() {}, preset: (i: number) => i };
const engine: any = { prepare: async (idx: number) => ({ idx, preset: {} }), isReady: () => true, linkOk: () => true, commit: () => true, discard() {} };
const sr = 44100;
const x = decode(process.argv[2], sr);
const a = new MusicAnalyzer(sr);
let nn: BeatThisLive | null = null;
if (process.argv[3] !== 'dsp') {
  const session = await ort.InferenceSession.create(readFileSync('public/models/beat_this_live.onnx'));
  nn = new BeatThisLive(ort as any, session as any, JSON.parse(readFileSync('public/models/beat_this_live.json', 'utf8')), sr);
  a.useLiveModel(nn);
}
const d = new Director(lib, engine);
let frame: any, started = false, next = 0, nextRow = 0;
const beats: number[] = [];
const hook = () => (a.tracker.onBeat = (_i: number, t: number) => beats.push(t));
d.onChange = (_i: number, inf: any, reason: string) => console.log(`  ${mmss(frame?.t ?? 0)} SCENE ${reason}  (motion ${inf.motion.toFixed(2)} lum ${inf.lum.toFixed(2)}; music energy ${frame?.energy.toFixed(2)})`);
let tr = a.tracker; hook();
for (let i = 0; i < x.length; i += 512) {
  a.push(x.subarray(i, i + 512));
  if (nn) await nn.idle();
  if (a.tracker !== tr) { tr = a.tracker; hook(); }
  const t = i / sr;
  if (t < next) continue; next = t + 1 / 30;
  frame = a.frameAt(t, 'enhanced');
  const ev = a.drainEvents();
  for (const e of ev) console.log(`  ${mmss(e.t)} event ${e.type}${e.label ? ' ' + e.label : ''}${e.coarse ? ' (coarse)' : ''} ${e.strength.toFixed(2)}`);
  if (!started) { started = true; await d.start(frame); }
  d.update(frame, ev);
  await null; await null; await null;
  if (t >= nextRow) {
    const rb = beats.filter((b) => b > t - 10);
    const iv = rb.slice(1).map((b, k) => b - rb[k]).sort((p, q) => p - q);
    const med = iv[iv.length >> 1] || 0;
    const jit = iv.length ? iv.filter((v) => Math.abs(v - med) > 0.08 * med).length / iv.length : 0;
    console.log(`${mmss(t).padStart(6)}  ${frame.bpm.toFixed(0).padStart(4)} BPM  ${frame.meter.padEnd(5)} conf ${frame.beatConf.toFixed(2)}  irregular ${(jit * 100).toFixed(0).padStart(3)}%  energy ${frame.energy.toFixed(2)} ${'#'.repeat(Math.round(frame.energy * 20)).padEnd(20)} sec ${frame.section}${frame.silence ? '  (silence)' : ''}`);
    nextRow += 10;
  }
}
