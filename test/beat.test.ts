import { synth } from '../src/dev/synth';
import { MusicAnalyzer } from '../src/audio/music';
import { analyzeTrack } from '../src/audio/offline';

function nearestErr(times: number[], ref: number[]) {
  const errs = times.map((t) => { let m = 1e9; for (const r of ref) m = Math.min(m, Math.abs(t - r)); return m; });
  errs.sort((a, b) => a - b);
  return { median: errs[Math.floor(errs.length / 2)], p90: errs[Math.floor(errs.length * 0.9)], n: errs.length };
}

async function run(name: string, bpm: number, extra: any = {}) {
  const s = synth({ bpm, seconds: 60, ...extra });
  // live (causal) — feed 128-sample chunks like an AudioWorklet
  const a = new MusicAnalyzer(s.sr);
  const live: number[] = []; const down: number[] = [];
  a.tracker.onBeat = (i, t, isDown) => { live.push(t); if (isDown) down.push(t); };
  const events: any[] = [];
  for (let i = 0; i < s.x.length; i += 128) { a.push(s.x.subarray(i, i + 128)); events.push(...a.drainEvents()); }
  const liveLate = live.filter((t) => t > 15);
  const e = nearestErr(liveLate, s.beats);
  const signed = liveLate.map((t) => { let best = 1e9; for (const r of s.beats) if (Math.abs(t - r) < Math.abs(best)) best = t - r; return best; });
  const bias = signed.reduce((a, b) => a + b, 0) / signed.length;
  const downOk = down.filter((t) => t > 25).map((t) => s.downbeats.some((d) => Math.abs(d - t) < 0.06)).filter(Boolean).length / Math.max(1, down.filter((t) => t > 25).length);
  // offline
  const off = await analyzeTrack(s.x, s.sr);
  const eo = nearestErr(Array.from(off.beats).filter((t) => t > 2), s.beats);
  const offDown = Array.from(off.beats).filter((_, i) => (i - off.downbeatOffset) % 4 === 0);
  const offDownOk = offDown.filter((t) => s.downbeats.some((d) => Math.abs(d - t) < 0.06)).length / offDown.length;
  console.log(`${name.padEnd(22)} live bpm ${a.tracker.bpm.toFixed(1).padStart(6)} conf ${a.tracker.confidence.toFixed(2)} bias ${(bias*1000).toFixed(0)}ms med ${(e.median*1000).toFixed(0)}ms p90 ${(e.p90*1000).toFixed(0)}ms downbeat ${(downOk*100).toFixed(0)}% | offline bpm ${off.bpm.toFixed(1)} err med ${(eo.median*1000).toFixed(0)}ms p90 ${(eo.p90*1000).toFixed(0)}ms down ${(offDownOk*100).toFixed(0)}% sections ${off.sections.map(x=>x.t0.toFixed(0)+'s:'+x.energy.toFixed(2)).join(' ')} | events ${events.map(x=>x.type[0]+x.t.toFixed(2)).join(',')}`);
}
(async () => {
  await run('128 house', 128);
  await run('128 house + drop@24', 128, { dropAt: 24, introQuiet: true });
  await run('92 hiphop swing', 92, { swing: 0.12 });
  await run('174 dnb', 174);
  await run('70 slow', 70);
  await run('140 trap', 140, { offset: 0.11, seed: 7 });
})();
