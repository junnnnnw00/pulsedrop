// Scores the analysis against what people marked by hand on real recordings.
//   npx tsx scripts/eval-real.ts form  [--dsp] [--json out.json]     sections and silence, SALAMI (eval-data/salami, see eval-fetch.mjs)
//   npx tsx scripts/eval-real.ts beats [--dsp] [--live] [--json …]   beats, downbeats, tempo level, meter: GTZAN (eval-data/gtzan)
// The measures are the usual ones of the field (mir_eval): boundary hit rate within 3 s and 0.5 s, pairwise
// agreement of section labels, beat F-measure within 70 ms. Where two people annotated a song, their agreement
// with each other is printed too: that is the ceiling.
import * as ort from 'onnxruntime-web';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { decode } from './analyze';
import { analyzeTrack } from '../src/audio/offline';
import { MusicAnalyzer } from '../src/audio/music';
import { BeatThisLive } from '../src/audio/beatlive';
import { loadBeatThis, beatThis } from '../src/audio/beatthis';

const M = 'public/models/';
const args = process.argv.slice(2);
const mode = args[0];
const useModel = !args.includes('--dsp');
const pct = (v: number) => `${String(Math.round(v * 100)).padStart(3)}%`;
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);

interface Seg { t0: number; t1: number; label: string; silent: boolean }

function parseSalami(text: string): Seg[] {
  const rows = text.trim().split('\n').map((l) => l.split('\t')).map(([t, l]) => ({ t: +t, l: (l ?? '').trim() }));
  const out: Seg[] = [];
  for (let i = 0; i + 1 < rows.length; i++) {
    if (rows[i + 1].t - rows[i].t < 0.05) continue;
    out.push({ t0: rows[i].t, t1: rows[i + 1].t, label: rows[i].l, silent: /^silence$/i.test(rows[i].l) });
  }
  return out;
}

/** F-measure of two lists of times matched one to one within a tolerance */
function fmeasure(est: number[], ref: number[], tol: number) {
  const used = new Set<number>();
  let hits = 0;
  for (const e of est) {
    let best = -1, bd = tol;
    ref.forEach((r, i) => { if (!used.has(i) && Math.abs(r - e) <= bd) { bd = Math.abs(r - e); best = i; } });
    if (best >= 0) { used.add(best); hits++; }
  }
  const p = est.length ? hits / est.length : 0, r = ref.length ? hits / ref.length : 0;
  return { p, r, f: p + r > 0 ? (2 * p * r) / (p + r) : 0 };
}

/** boundaries between sections of music (the start and the end of the recording are not boundaries) */
const inner = (s: Seg[]) => s.slice(1).map((x) => x.t0);

/** pairwise agreement of labels: of the pairs of moments one side calls "the same part", how many the other does too */
function pairwise(est: Seg[], ref: Seg[], dur: number) {
  const at = (s: Seg[], t: number) => s.find((x) => t >= x.t0 && t < x.t1);
  const nab = new Map<string, number>(), na = new Map<string, number>(), nb = new Map<string, number>();
  for (let t = 0.25; t < dur; t += 0.5) {
    const a = at(ref, t), b = at(est, t);
    if (!a || a.silent || !b) continue;
    const kb = b.silent ? '∅' : b.label;
    nab.set(a.label + '|' + kb, (nab.get(a.label + '|' + kb) ?? 0) + 1);
    na.set(a.label, (na.get(a.label) ?? 0) + 1);
    nb.set(kb, (nb.get(kb) ?? 0) + 1);
  }
  const c2 = (m: Map<string, number>) => [...m.values()].reduce((s, n) => s + (n * (n - 1)) / 2, 0);
  const both = c2(nab), p = c2(nb) ? both / c2(nb) : 0, r = c2(na) ? both / c2(na) : 0;
  return { p, r, f: p + r > 0 ? (2 * p * r) / (p + r) : 0 };
}

/** the stretch people annotated as music: without the silence, tuning and applause (label Z) at either end */
function musicSpan(ref: Seg[]) {
  const m = ref.filter((x) => !x.silent && !/^z$/i.test(x.label));
  return m.length ? [m[0].t0, m[m.length - 1].t1] : [0, 0];
}
const clip = (s: Seg[], a: number, b: number) => s.filter((x) => x.t1 > a + 0.01 && x.t0 < b - 0.01).map((x) => ({ ...x, t0: Math.max(a, x.t0), t1: Math.min(b, x.t1) }));

function formScores(est0: Seg[], ref0: Seg[], dur0: number) {
  const [m0, m1] = musicSpan(ref0);
  const shift = (s: Seg[]) => clip(s, m0, m1).map((x) => ({ ...x, t0: x.t0 - m0, t1: x.t1 - m0 }));
  const est = shift(est0), ref = shift(ref0), dur = Math.min(dur0, m1) - m0;
  const overlap = (a: Seg[], b: Seg[]) => a.reduce((s, x) => s + b.reduce((q, y) => q + Math.max(0, Math.min(x.t1, y.t1) - Math.max(x.t0, y.t0)), 0), 0);
  const rs = ref.filter((x) => x.silent && x.t1 - x.t0 >= 2.5), es = est.filter((x) => x.silent);
  const len = (s: Seg[]) => s.reduce((q, x) => q + x.t1 - x.t0, 0);
  return {
    hr3: fmeasure(inner(est), inner(ref), 3), hr05: fmeasure(inner(est), inner(ref), 0.5), pair: pairwise(est, ref, dur),
    nEst: est.filter((x) => !x.silent).length, nRef: ref.filter((x) => !x.silent).length,
    labelsEst: new Set(est.filter((x) => !x.silent).map((x) => x.label)).size, labelsRef: new Set(ref.filter((x) => !x.silent).map((x) => x.label)).size,
    silRef: len(rs), silHit: overlap(rs, es), silEst: len(es), silFalse: len(es) - overlap(es, ref.filter((x) => x.silent)),
  };
}

async function model() {
  return loadBeatThis(ort as any, readFileSync(M + 'mel_spectrogram.onnx'), readFileSync(M + 'beat_this_small.onnx'));
}

async function form() {
  const dir = 'eval-data/salami';
  const index: { id: string; title: string; artist: string }[] = JSON.parse(readFileSync(`${dir}/index.json`, 'utf8'));
  const bt = useModel ? await model() : null;
  const rows: any[] = [], human: any[] = [];
  console.log(`sections on ${index.length} live recordings (SALAMI, Internet Archive), ${useModel ? 'beats from Beat This!' : 'built-in tracker'}\n`);
  console.log('song                                   sections est/ref  labels est/ref   boundaries ±3s  P    R     ±0.5s   labels P    R    F');
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
  for (const s of index) {
    if (only && !only.includes(String(s.id))) continue;
    const sr = 44100;
    const x = decode(`${dir}/${s.id}.mp3`, sr);
    const dur = x.length / sr;
    const an = await analyzeTrack(x, sr, undefined, bt ? await beatThis(bt, x, sr) : undefined);
    const est: Seg[] = an.sections.map((q) => ({ t0: q.t0, t1: q.t1, label: q.label, silent: q.role === 'silence' }));
    const ref = parseSalami(readFileSync(`${dir}/${s.id}.txt`, 'utf8'));
    const r = formScores(est, ref, dur);
    rows.push({ id: s.id, name: `${s.artist} - ${s.title}`, ...r, est: est.map((q) => q.label).join(''), ref: ref.map((q) => (q.silent ? '-' : q.label)).join('') });
    console.log(`${`${s.id} ${s.artist} - ${s.title}`.slice(0, 38).padEnd(38)} ${String(r.nEst).padStart(6)}/${String(r.nRef).padEnd(3)}        ${String(r.labelsEst).padStart(3)}/${String(r.labelsRef).padEnd(3)}        F ${pct(r.hr3.f)} ${pct(r.hr3.p)} ${pct(r.hr3.r)}     F ${pct(r.hr05.f)}       ${pct(r.pair.p)} ${pct(r.pair.r)} ${pct(r.pair.f)}`);
    if (args.includes('--show')) {
      const mm = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
      console.log(`    ${an.bpm.toFixed(0)} BPM ${an.meter}, a bar is about ${(dur / Math.max(1, an.bars.length)).toFixed(1)} s`);
      console.log('    people: ' + ref.map((q) => `${mm(q.t0)} ${q.silent ? '-' : q.label}`).join(' | '));
      console.log('    found:  ' + an.sections.map((q) => `${mm(q.t0)} ${q.label}[${q.bars}]`).join(' | '));
    }
    if (existsSync(`${dir}/${s.id}.b.txt`)) {
      const h = formScores(parseSalami(readFileSync(`${dir}/${s.id}.b.txt`, 'utf8')), ref, dur);
      human.push(h);
      rows[rows.length - 1].human = h; // the second annotator, scored like us
    }
  }
  const line = (name: string, a: any[]) => console.log(`${name.padEnd(38)} ${mean(a.map((r) => r.nEst)).toFixed(1).padStart(6)}/${mean(a.map((r) => r.nRef)).toFixed(1).padEnd(4)}       ${mean(a.map((r) => r.labelsEst)).toFixed(1).padStart(4)}/${mean(a.map((r) => r.labelsRef)).toFixed(1).padEnd(4)}      F ${pct(mean(a.map((r) => r.hr3.f)))} ${pct(mean(a.map((r) => r.hr3.p)))} ${pct(mean(a.map((r) => r.hr3.r)))}     F ${pct(mean(a.map((r) => r.hr05.f)))}       ${pct(mean(a.map((r) => r.pair.p)))} ${pct(mean(a.map((r) => r.pair.r)))} ${pct(mean(a.map((r) => r.pair.f)))}`);
  console.log('');
  line('MEAN, Pulsedrop', rows);
  if (human.length) line(`MEAN, a second person (${human.length} songs)`, human);
  const sum = (k: string) => rows.reduce((q, r) => q + r[k], 0);
  console.log(`\nsilence: ${sum('silHit').toFixed(0)} of ${sum('silRef').toFixed(0)} s that people marked silent were found; ${sum('silFalse').toFixed(0)} s called silent that were not marked so (of ${sum('silEst').toFixed(0)} s called silent)`);
  return rows;
}

function parseBeats(text: string) {
  const rows = text.trim().split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 1 && c[0] !== '').map((c) => ({ t: +c[0], n: +(c[1] ?? 0) }));
  return { beats: rows.map((r) => r.t), downbeats: rows.filter((r) => r.n === 1).map((r) => r.t), perBar: Math.max(0, ...rows.map((r) => r.n)) };
}
const tempoOf = (b: number[]) => (b.length > 3 ? 60 / median(b.slice(1).map((t, i) => t - b[i])) : 0);
function level(est: number, ref: number) {
  if (!(est > 0) || !(ref > 0)) return 'none';
  const r = est / ref;
  for (const [name, q] of [['right', 1], ['double', 2], ['half', 0.5], ['triple', 3], ['third', 1 / 3], ['3:2', 1.5], ['2:3', 2 / 3]] as const) if (Math.abs(r / q - 1) < 0.06) return name;
  return 'other';
}

async function beats() {
  const dir = 'eval-data/gtzan';
  const files: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(`${d}/${e.name}`); else if (/\.(wav|au)$/.test(e.name) && existsSync(`${d}/${e.name.replace(/\.(wav|au)$/, '.beats')}`)) files.push(`${d}/${e.name}`); } };
  walk(dir);
  files.sort();
  const cached = args.includes('--cache') && existsSync(`${args[args.indexOf('--cache') + 1]}/${files[files.length - 1].split('/').pop()}.json`);
  const bt = useModel && !cached ? await model() : null;
  const live = args.includes('--live');
  const liveSession = live ? await ort.InferenceSession.create(readFileSync(M + 'beat_this_live.onnx')) : null;
  const liveMeta = live ? JSON.parse(readFileSync(M + 'beat_this_live.json', 'utf8')) : null;
  console.log(`beats on ${files.length} thirty-second clips (GTZAN, ten genres; the models were not trained on it), ${live ? 'live, Beat This! Live' : useModel ? 'whole clip, Beat This!' : 'built-in tracker'}\n`);
  const rows: any[] = [];
  for (const f of files) {
    const sr = 44100;
    const x = decode(f, sr);
    const ref = parseBeats(readFileSync(f.replace(/\.(wav|au)$/, '.beats'), 'utf8'));
    if (ref.beats.length < 8) continue;
    let eb: number[], ed: number[], perBar = 0;
    let rawRow: any = null;
    if (live) {
      const a = new MusicAnalyzer(sr);
      const nn = new BeatThisLive(ort as any, liveSession as any, liveMeta, sr);
      a.useLiveModel(nn);
      eb = []; ed = [];
      a.tracker.onBeat = (_i, t, isDown) => { eb.push(t); if (isDown) ed.push(t); };
      for (let i = 0; i < x.length; i += 512) { a.push(x.subarray(i, i + 512)); await nn.idle(); }
      perBar = a.frameAt(a.time, 'enhanced').beatsPerBar;
    } else {
      // --cache <dir>: keep what the model said about each clip, so a change to the analysis can be scored in seconds
      const ci = args.indexOf('--cache');
      const cf = ci >= 0 ? `${args[ci + 1]}/${f.split('/').pop()}.json` : '';
      let raw: Awaited<ReturnType<typeof beatThis>> | undefined;
      if (cf && existsSync(cf)) {
        const j = JSON.parse(readFileSync(cf, 'utf8'));
        raw = { ...j, beatAct: Float32Array.from(j.beatAct), downAct: Float32Array.from(j.downAct), beats: Float64Array.from(j.beats), downbeats: Float64Array.from(j.downbeats) } as any;
      } else if (bt || cf) {
        raw = await beatThis(bt ?? (await model()), x, sr);
        if (cf) writeFileSync(cf, JSON.stringify({ ...raw, beatAct: Array.from(raw.beatAct, (v) => +v.toFixed(3)), downAct: Array.from(raw.downAct, (v) => +v.toFixed(3)), beats: Array.from(raw.beats), downbeats: Array.from(raw.downbeats) }));
      }
      const an = await analyzeTrack(x, sr, undefined, raw);
      eb = Array.from(an.beats); ed = Array.from(an.bars);
      perBar = an.grid.phaseAt(15).beatsPerBar;
      if (raw) rawRow = { beat: fmeasure(Array.from(raw.beats), ref.beats, 0.07).f, down: fmeasure(Array.from(raw.downbeats), ref.downbeats, 0.07).f, level: level(tempoOf(Array.from(raw.beats)), tempoOf(ref.beats)) };
    }
    // the live tracker needs a few seconds to lock: score what comes after
    const from = live ? 10 : 0;
    const cut = (a: number[]) => a.filter((t) => t >= from);
    const genre = f.split('/').pop()!.split('.')[0];
    rows.push({ file: f.split('/').pop(), genre, beat: fmeasure(cut(eb), cut(ref.beats), 0.07).f, down: fmeasure(cut(ed), cut(ref.downbeats), 0.07).f, level: level(tempoOf(cut(eb)), tempoOf(cut(ref.beats))), meterOk: perBar === ref.perBar, perBar, refPerBar: ref.perBar, raw: rawRow });
  }
  const genres = [...new Set(rows.map((r) => r.genre))];
  console.log('genre       clips  beat F  downbeat F  tempo level right / double / half / other   beats per bar right');
  const line = (name: string, a: any[]) => {
    const lv = (k: string) => a.filter((r) => r.level === k).length;
    console.log(`${name.padEnd(11)} ${String(a.length).padStart(4)}    ${pct(mean(a.map((r) => r.beat)))}       ${pct(mean(a.map((r) => r.down)))}        ${pct(lv('right') / a.length)} / ${pct(lv('double') / a.length)} / ${pct(lv('half') / a.length)} / ${pct((a.length - lv('right') - lv('double') - lv('half')) / a.length)}                 ${pct(a.filter((r) => r.meterOk).length / a.length)}`);
  };
  for (const g of genres) line(g, rows.filter((r) => r.genre === g));
  console.log('');
  line('ALL', rows);
  const rr = rows.filter((r) => r.raw);
  if (rr.length) {
    // the model's own peaks, before tempo map, beat grid and bar lines are made from them
    const lv = (k: string) => rr.filter((r) => r.raw.level === k).length;
    console.log(`${'model alone'.padEnd(11)} ${String(rr.length).padStart(4)}    ${pct(mean(rr.map((r) => r.raw.beat)))}       ${pct(mean(rr.map((r) => r.raw.down)))}        ${pct(lv('right') / rr.length)} / ${pct(lv('double') / rr.length)} / ${pct(lv('half') / rr.length)} / ${pct((rr.length - lv('right') - lv('double') - lv('half')) / rr.length)}`);
  }
  if (args.includes('--worst')) {
    const w = rows.filter((r) => r.raw).map((r) => ({ ...r, d: r.raw.beat - r.beat })).sort((a, b) => b.d - a.d).slice(0, 14);
    console.log('\nwhere the analysis loses most against the model alone (beat F: ours / model, tempo level)');
    for (const r of w) console.log(`  ${r.file.padEnd(22)} ${pct(r.beat)} / ${pct(r.raw.beat)}   ${r.level} / ${r.raw.level}`);
  }
  return rows;
}

/**
 * How intense does each genre look to the scene director? There is no hand-made answer here, only what
 * everyone would agree on: a string quartet should not call for the same pictures as thrash metal.
 */
async function mood() {
  const dir = 'eval-data/gtzan';
  const files: string[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(`${d}/${e.name}`); else if (/\.(wav|au)$/.test(e.name)) files.push(`${d}/${e.name}`); } };
  walk(dir);
  files.sort();
  const rows: any[] = [];
  for (const f of files) {
    const sr = 44100;
    const x = decode(f, sr);
    const a = new MusicAnalyzer(sr);
    const e: number[] = [], lv: number[] = [], pc: number[] = [], br: number[] = [];
    for (let i = 0; i < x.length; i += 512) {
      a.push(x.subarray(i, i + 512));
      if (a.time > 8) { e.push(a.energy); lv.push(a.level); pc.push(a.percussive); br.push(a.brightness); }
    }
    const offline = await analyzeTrack(x, sr);
    const secE = offline.sections.reduce((q, s2) => q + s2.energy * (s2.t1 - s2.t0), 0) / offline.duration;
    rows.push({ file: f.split('/').pop(), genre: f.split('/').pop()!.split('.')[0], energy: mean(e), level: mean(lv), percussive: mean(pc), brightness: mean(br), offline: secE });
  }
  console.log('what the scene director is told, by genre (GTZAN, 12 clips each; 0 = still, 1 = frantic)\n');
  console.log('genre        live energy   (loudness alone)   percussive   bright   whole-song energy');
  const genres = [...new Set(rows.map((r) => r.genre))].sort((g, h) => mean(rows.filter((r) => r.genre === g).map((r) => r.energy)) - mean(rows.filter((r) => r.genre === h).map((r) => r.energy)));
  for (const g of genres) {
    const a = rows.filter((r) => r.genre === g);
    const m = (k: string) => mean(a.map((r) => r[k])).toFixed(2);
    console.log(`${g.padEnd(12)} ${m('energy')} ${'#'.repeat(Math.round(+m('energy') * 20)).padEnd(20)} ${m('level')}          ${m('percussive')}        ${m('brightness')}     ${m('offline')}`);
  }
  return rows;
}

(async () => {
  const rows = mode === 'form' ? await form() : mode === 'beats' ? await beats() : mode === 'mood' ? await mood() : (console.log('usage: eval-real.ts form|beats [--dsp] [--live] [--json out.json]'), null);
  const j = args.indexOf('--json');
  if (rows && j >= 0) writeFileSync(args[j + 1], JSON.stringify(rows, null, 1));
})();
