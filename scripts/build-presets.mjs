// Builds the preset library: src/presets/library.json.gz + src/presets/index.json
// v3 presets (EEL → compiled to WASM at runtime) win over v2 (pre-converted JS) when both exist.
// Everything here is read as data (JSON / regex); no package code is executed.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const v3dir = path.join(root, 'node_modules/butterchurn-presets/presets/converted');
const v2dir = path.join(root, 'node_modules/butterchurn-presets-v2/presets/converted');
const outDir = path.join(root, 'src/presets');
fs.mkdirSync(outDir, { recursive: true });

const readDir = (d) =>
  fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), path.join(d, f)]) : [];

// pack membership from v3 index files (regex over `presets["name"] = require(...)`)
const packs = {};
for (const pack of ['base', 'extra', 'image', 'md1', 'nonMinimal', 'minimal']) {
  const f = path.join(root, 'node_modules/butterchurn-presets', pack + '.js');
  if (!fs.existsSync(f)) continue;
  const txt = fs.readFileSync(f, 'utf8');
  for (const m of txt.matchAll(/presets\["((?:[^"\\]|\\.)*)"\]\s*=\s*require/g)) {
    const name = JSON.parse('"' + m[1] + '"');
    (packs[name] ||= []).push(pack);
  }
}

const lib = new Map();
for (const [name, file] of readDir(v2dir)) lib.set(name, { name, src: 'v2', file });
for (const [name, file] of readDir(v3dir)) lib.set(name, { name, src: 'v3', file });

// author = text before " - " (Milkdrop naming convention), stripped of leading symbols
const authorOf = (n) => {
  if (!n.includes(' - ')) return '';
  const a = n.split(' - ')[0].replace(/^[_$\s]+/, '').trim();
  return a.length && a.length < 60 ? a : '';
};

const entries = [...lib.values()].sort((a, b) => a.name.localeCompare(b.name));
const presets = [];
const index = [];
let bytes = 0;
for (const e of entries) {
  const raw = fs.readFileSync(e.file, 'utf8');
  bytes += raw.length;
  const p = JSON.parse(raw);
  delete p.version;
  presets.push(p);
  const usesImages = /sampler_(?!main|fw_main|fc_main|pw_main|pc_main|blur[123]|noise_|noisevol_|rand\d)/.test(
    (p.warp || '') + (p.comp || '')
  );
  index.push({
    n: e.name,
    a: authorOf(e.name),
    s: e.src,
    p: packs[e.name] || [],
    sh: !!((p.warp && p.warp.trim()) || (p.comp && p.comp.trim())), // MD2 shaders
    img: usesImages,
  });
}

const json = JSON.stringify(presets);
const gz = zlib.gzipSync(Buffer.from(json), { level: 9 });
fs.writeFileSync(path.join(outDir, 'library.json.gz'), gz);
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(index));

// image textures used by some presets
const imgTxt = fs.readFileSync(path.join(root, 'node_modules/butterchurn-presets/imageData.js'), 'utf8');
const images = {};
for (const m of imgTxt.matchAll(/^\s{2}([A-Za-z0-9_]+):\s*\{\s*data:\s*"([^"]+)",\s*width:\s*(\d+),\s*height:\s*(\d+)/gm)) {
  images[m[1]] = { data: m[2], width: +m[3], height: +m[4] };
}
fs.writeFileSync(path.join(outDir, 'images.json'), JSON.stringify(images));

console.log(
  `presets: ${presets.length} (v3 ${entries.filter((e) => e.src === 'v3').length}, v2 ${entries.filter((e) => e.src === 'v2').length})`,
  `raw ${(bytes / 1e6).toFixed(1)}MB → gz ${(gz.length / 1e6).toFixed(2)}MB`,
  `images: ${Object.keys(images).length}`
);
