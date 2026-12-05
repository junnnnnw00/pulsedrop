// Scores shown on the "How Pulsedrop hears a song" page, from the row files of scripts/eval-real.ts:
//   npx tsx scripts/eval-real.ts beats --json beats.json
//   npx tsx scripts/eval-real.ts form  --json form.json
//   npx tsx scripts/eval-real.ts mood  --json mood.json
//   npx tsx scripts/how-results.ts --beats beats.json --form form.json --mood mood.json [--trace trace.json]
// Only the parts given are replaced in site/how/results.json.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const OUT = 'site/how/results.json';
const args = process.argv.slice(2);
const arg = (k: string) => (args.includes(k) ? JSON.parse(readFileSync(args[args.indexOf(k) + 1], 'utf8')) : null);
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const pc = (v: number) => Math.round(100 * v);
const out: any = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};

const beats = arg('--beats');
if (beats) {
  const raw = beats.filter((r: any) => r.raw);
  const share = (k: string) => pc(beats.filter((r: any) => r.level === k).length / beats.length);
  out.beats = {
    clips: beats.length,
    beatF: pc(mean(beats.map((r: any) => r.beat))), downF: pc(mean(beats.map((r: any) => r.down))),
    rawBeatF: pc(mean(raw.map((r: any) => r.raw.beat))), rawDownF: pc(mean(raw.map((r: any) => r.raw.down))),
    levelRight: share('right'), levelDouble: share('double'), levelHalf: share('half'),
    meterRight: pc(beats.filter((r: any) => r.meterOk).length / beats.length),
  };
}
const form = arg('--form');
if (form) {
  const sum = (rows: any[]) => ({ hr3: pc(mean(rows.map((r) => r.hr3.f))), hr05: pc(mean(rows.map((r) => r.hr05.f))), pair: pc(mean(rows.map((r) => r.pair.f))) });
  const human = form.filter((r: any) => r.human).map((r: any) => r.human);
  out.form = { songs: form.length, after: sum(form), human: { ...sum(human), songs: human.length } };
}
const mood = arg('--mood');
if (mood) {
  const genres = [...new Set<string>(mood.map((r: any) => r.genre))];
  const of = (rows: any[], g: string) => Math.round(100 * mean(rows.filter((r) => r.genre === g).map((r) => r.energy))) / 100;
  const vol = (g: string) => Math.round(100 * mean(mood.filter((r: any) => r.genre === g).map((r: any) => r.level))) / 100;
  // volume: how loud the clip is on the 0..1 scale a level-driven visualizer reacts to; intensity: what the director is told
  out.mood = genres.map((g) => ({ genre: g, volume: vol(g), intensity: of(mood, g) })).sort((a, b) => a.intensity - b.intensity);
}
const trace = arg('--trace');
if (trace) out.liveTrace = trace;
writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(out);
