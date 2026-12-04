// Raw profiler metrics (from the headless run) → src/presets/profile.json
// Each preset: [motion, lum, sat, detail, react, hue, broken] — first five are 0..1 ranks across the library.
// usage: node scripts/profile-to-ranks.mjs path/to/raw.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const index = JSON.parse(fs.readFileSync(path.join(root, 'src/presets/index.json'), 'utf8'));

const isBroken = (r) =>
  !!r.error || !(r.lum >= 0) || r.lum < 0.012 || r.dark > 0.7 || r.motion < 0.0006;

const ok = raw.filter((r) => !isBroken(r));
const rankOf = (key) => {
  const vals = ok.map((r) => r[key]).sort((a, b) => a - b);
  return (v) => {
    let lo = 0, hi = vals.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (vals[m] < v) lo = m + 1;
      else hi = m;
    }
    return Math.max(0, Math.min(1, lo / Math.max(1, vals.length - 1)));
  };
};
const keys = ['motion', 'lum', 'sat', 'detail', 'react'];
const rankers = Object.fromEntries(keys.map((k) => [k, rankOf(k)]));
const sats = ok.map((r) => r.hueStrength).sort((a, b) => a - b);
const weakHue = sats[Math.floor(sats.length * 0.15)] ?? 0;

const out = {};
let broken = 0;
for (const r of raw) {
  const name = index[r.i]?.n;
  if (!name) continue;
  const b = isBroken(r);
  if (b) broken++;
  const v = b ? [0.5, 0.5, 0.5, 0.5, 0.5, 0.75, 1] : [...keys.map((k) => rankers[k](r[k])), r.hueStrength > weakHue ? r.hue : 0.75, 0];
  out[name] = v.map((x) => Math.round(x * 1000) / 1000);
}
fs.writeFileSync(path.join(root, 'src/presets/profile.json'), JSON.stringify(out));
console.log(`profiled ${raw.length}, broken/black/frozen ${broken}, usable ${raw.length - broken}`);
