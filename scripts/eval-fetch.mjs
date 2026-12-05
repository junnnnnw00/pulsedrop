// Real songs with human section annotations, for scripts/eval-form.ts.
//   node scripts/eval-fetch.mjs [count=24]   →  eval-data/salami/<id>.mp3 + <id>.txt (+ <id>.b.txt, a second annotator)
// SALAMI (Smith et al., ISMIR 2011) annotations are CC0; this takes the songs whose audio is free to download:
// live recordings from the Internet Archive's Live Music Archive. Nothing here is committed to the repository.
import { mkdirSync, existsSync, writeFileSync, statSync } from 'node:fs';

const RAW = 'https://raw.githubusercontent.com/DDMAL/salami-data-public/master/';
const want = +(process.argv[2] ?? 24);
const dir = 'eval-data/salami';
mkdirSync(dir, { recursive: true });
const text = async (u) => { const r = await fetch(u); return r.ok ? r.text() : null; };

const rows = (await text(RAW + 'metadata/id_index_internetarchive.csv')).trim().split('\n').slice(1).map((l) => {
  const c = l.split(',');
  return { id: c[0], title: c[1], artist: c[2], url: c[4].replace('http://www.archive.org', 'https://archive.org'), dur: +c[6] };
});
// songs of ordinary length, taken evenly through the list so that no one band dominates
const pool = rows.filter((r) => r.dur >= 150 && r.dur <= 480);
// (many of the 2011 links are dead: go through the whole list in a fixed scattered order until there are enough)
const order = pool.map((_, i) => i).sort((a, b) => ((a * 7919) % pool.length) - ((b * 7919) % pool.length));
let have = 0;
const index = [];
for (let q = 0; q < order.length && have < want; q++) {
  const r = pool[order[q]];
  const mp3 = `${dir}/${r.id}.mp3`;
  try {
    const a = await text(`${RAW}annotations/${r.id}/parsed/textfile1_uppercase.txt`);
    if (!a || a.trim().split('\n').length < 5) continue;
    if (!existsSync(mp3) || statSync(mp3).size < 500_000) {
      const res = await fetch(r.url, { redirect: 'follow' });
      if (!res.ok) { console.log(`skip ${r.id} (${res.status})`); continue; }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500_000) continue;
      writeFileSync(mp3, buf);
    }
    writeFileSync(`${dir}/${r.id}.txt`, a);
    const b = await text(`${RAW}annotations/${r.id}/parsed/textfile2_uppercase.txt`);
    if (b && b.trim().split('\n').length >= 5) writeFileSync(`${dir}/${r.id}.b.txt`, b);
    const f = await text(`${RAW}annotations/${r.id}/parsed/textfile1_functions.txt`);
    if (f) writeFileSync(`${dir}/${r.id}.fn.txt`, f);
    index.push(r);
    have++;
    console.log(`${String(have).padStart(2)} ${r.id}  ${r.artist} - ${r.title}  (${Math.floor(r.dur / 60)}:${String(r.dur % 60).padStart(2, '0')})`);
  } catch (e) {
    console.log(`skip ${r.id} (${e.message})`);
  }
}
writeFileSync(`${dir}/index.json`, JSON.stringify(index, null, 1));
console.log(`${have} songs in ${dir}/`);
