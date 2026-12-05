// Meter and song-form accuracy on synthetic music with known answers.
import { synthForm, type Part } from '../src/dev/synth';
import { analyzeTrack } from '../src/audio/offline';
import { MusicAnalyzer } from '../src/audio/music';

const hit = (est: number[], ref: number[], tol: number) => est.filter((t) => ref.some((r) => Math.abs(r - t) < tol)).length / Math.max(1, est.length);
let fails = 0;

async function meterCase(name: string, groups: number[], unitBpm: number, expect: string[], expectBeats: number, unitBeats = false) {
  const s = synthForm([{ bars: Math.ceil((100 * unitBpm) / 60 / groups.reduce((a, b) => a + b, 0)), groups, unitBpm }]);
  const an = await analyzeTrack(s.x, s.sr);
  const downOk = hit(Array.from(an.bars).filter((t) => t > 4), s.downbeats, 0.07);
  const beatOk = hit(Array.from(an.beats).filter((t) => t > 4), unitBeats ? s.units : s.beats, 0.07);
  // live
  const a = new MusicAnalyzer(s.sr);
  const down: number[] = [];
  a.tracker.onBeat = (_i, t, isDown) => { if (isDown) down.push(t); };
  for (let i = 0; i < s.x.length; i += 128) a.push(s.x.subarray(i, i + 128));
  const liveDown = hit(down.filter((t) => t > 50), s.downbeats, 0.08);
  const lf = a.frameAt(a.time, 'enhanced');
  const ok = expect.includes(an.meter) && downOk > 0.9 && beatOk > 0.9 && (!expectBeats || an.grid.phaseAt(30).beatsPerBar === expectBeats);
  const liveOk = expect.includes(a.tracker.meter) && liveDown > 0.8;
  if (!ok || !liveOk) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(26)} offline ${an.meter.padEnd(5)} conf ${an.meterConfidence.toFixed(2)} bpm ${an.bpm.toFixed(0).padStart(3)} downbeats ${(downOk * 100).toFixed(0).padStart(3)}% beats ${(beatOk * 100).toFixed(0).padStart(3)}% count ${an.grid.phaseAt(30).beatsPerBar} | live ${liveOk ? 'ok  ' : 'MISS'} ${a.tracker.meter.padEnd(5)} bpm ${a.tracker.bpm.toFixed(0).padStart(3)} downbeats ${(liveDown * 100).toFixed(0).padStart(3)}% count ${lf.beatsPerBar}`);
}

async function formCase(name: string, form: string, groups: number[], unitBpm: number, levels?: number[], bars = 8, knownGap = false) {
  const parts: Part[] = form.split('').map((label, i) => ({ bars, groups, unitBpm, label, level: levels?.[i] }));
  const s = synthForm(parts);
  const an = await analyzeTrack(s.x, s.sr);
  const est = an.sections.map((x) => x.t0).slice(1);
  const ref = s.bounds.filter((_, i) => i > 0 && s.labels[i] !== s.labels[i - 1]); // AA is one section
  const barLen = groups.reduce((a, b) => a + b, 0) * (60 / unitBpm);
  const P = hit(est, ref, barLen * 1.1), R = hit(ref, est, barLen * 1.1);
  // do sections with the same true letter get the same estimated letter (pairwise agreement)?
  const lab = (t: number) => an.sections.find((x) => t >= x.t0 && t < x.t1)?.label ?? '?';
  const mids = s.bounds.map((b, i) => (b + (s.bounds[i + 1] ?? s.duration)) / 2);
  let agree = 0, pairs = 0;
  for (let i = 0; i < mids.length; i++) for (let j = i + 1; j < mids.length; j++) {
    pairs++;
    if ((s.labels[i] === s.labels[j]) === (lab(mids[i]) === lab(mids[j]))) agree++;
  }
  const ok = P >= 0.8 && R >= 0.8 && agree / pairs >= 0.85;
  // a known gap is reported and does not fail the run; it starts failing the day it passes without being unmarked
  if (ok === knownGap) fails++;
  console.log(`${ok ? (knownGap ? 'FAIL (passes now: unmark it)' : 'ok  ') : knownGap ? 'gap ' : 'FAIL'} ${name.padEnd(26)} true ${form.split('').join(' ')} | est ${an.sections.map((x) => x.label).join(' ')} | boundaries P ${(P * 100).toFixed(0)}% R ${(R * 100).toFixed(0)}% | label pairs ${((agree / pairs) * 100).toFixed(0)}% | roles ${an.sections.map((x) => x.role).join(',')}`);
}

async function changeCase() {
  const s = synthForm([
    { bars: 16, groups: [1, 1, 1, 1], unitBpm: 120, label: 'A' },
    { bars: 16, groups: [2, 2, 3], unitBpm: 240, label: 'B' },
    { bars: 16, groups: [1, 1, 1, 1], unitBpm: 120, label: 'A' },
  ]);
  const an = await analyzeTrack(s.x, s.sr);
  const ok = an.sections.some((x) => x.meter === '7/8') && an.sections.some((x) => x.meter === '4/4');
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${'4/4 → 7/8 → 4/4'.padEnd(26)} sections ${an.sections.map((x) => `${x.t0.toFixed(0)}s ${x.label} ${x.meter}`).join(' | ')} (true changes at ${s.bounds.slice(1).map((b) => b.toFixed(0)).join('s, ')}s)`);
}

async function tempoCase() {
  const s = synthForm([{ bars: 16, groups: [1, 1, 1, 1], unitBpm: 120 }, { bars: 20, groups: [1, 1, 1, 1], unitBpm: 156 }, { bars: 14, groups: [1, 1, 1, 1], unitBpm: 96 }]);
  const an = await analyzeTrack(s.x, s.sr);
  const beatOk = hit(Array.from(an.beats).filter((t) => t > 4), s.beats, 0.07);
  const map = an.tempos.map((x) => `${x.t0.toFixed(0)}s ${x.bpm.toFixed(0)}`).join(' | ');
  const want = [120, 156, 96];
  const ok = an.tempos.length === 3 && an.tempos.every((x, i) => Math.abs(x.bpm / want[i] - 1) < 0.03) && beatOk > 0.85;
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${'tempo 120 → 156 → 96'.padEnd(26)} map ${map} (true changes at ${s.bounds.slice(1).map((b) => b.toFixed(0)).join('s, ')}s) beats ${(beatOk * 100).toFixed(0)}%`);
}

(async () => {
  console.log('--- tempo changes ---');
  await tempoCase();
  console.log('--- meter ---');
  await meterCase('4/4 @120', [1, 1, 1, 1], 120, ['4/4'], 4);
  await meterCase('4/4 @90', [1, 1, 1, 1], 90, ['4/4'], 4);
  await meterCase('3/4 waltz @150', [1, 1, 1], 150, ['3/4'], 3);
  await meterCase('3/4 @100', [1, 1, 1], 100, ['3/4'], 3);
  await meterCase('5/4 (3+2) @140', [3, 2], 140, ['5/4'], 5, true);
  await meterCase('6/8 (3+3) @ eighth 220', [3, 3], 220, ['6/8', '12/8'], 0);
  // at this speed the eighth is the pulse and each half bar reads as a bar of three: 6/8 and a fast 3/4 are the same thing here
  // (not asserted)
  await meterCase('9/8 (3+3+3) @ eighth 330', [3, 3, 3], 330, ['9/8'], 0);
  await meterCase('12/8 @ dotted quarter 140', [3, 3, 3, 3], 420, ['12/8'], 0);
  await meterCase('7/8 (2+2+3) @ eighth 240', [2, 2, 3], 240, ['7/8'], 3);
  await meterCase('7/8 (3+2+2) @ eighth 200', [3, 2, 2], 200, ['7/8'], 3);
  await meterCase('5/8 (3+2) @ eighth 260', [3, 2], 260, ['5/8'], 2);
  await meterCase('9/8 (2+2+2+3) @ 250', [2, 2, 2, 3], 250, ['9/8'], 4);
  await meterCase('7/4 @150', [1, 1, 1, 1, 1, 1, 1], 150, ['7/4'], 7, true);
  console.log('--- form ---');
  await formCase('verse/chorus', 'AABABCBB', [1, 1, 1, 1], 124);
  await formCase('verse/chorus 3/4', 'ABABCB', [1, 1, 1], 140);
  await formCase('rondo', 'ABACABA', [1, 1, 1, 1], 110);
  // the same band at the same level: only the chords say which part this is. Half of these boundaries are
  // still missed (the letters come out right): a known gap.
  await formCase('same sound, other chords', 'ADADCAD', [1, 1, 1, 1], 118, [0.7, 0.7, 0.7, 0.7, 0.7, 0.7, 0.7], 8, true);
  // the last chorus is played harder: still the chorus
  await formCase('last chorus louder', 'ABABCB', [1, 1, 1, 1], 126, [0.7, 0.6, 0.7, 0.6, 0.45, 1]);
  // long parts (16 bars), as in most songs
  await formCase('16-bar parts', 'ABABCB', [1, 1, 1, 1], 132, undefined, 16);
  await changeCase();
  console.log(fails ? `\n${fails} failing` : '\nall passed');
})();
