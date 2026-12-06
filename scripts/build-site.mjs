// Assemble what GitHub Pages serves: the website at the root, the visualizer itself under app/.
//   node scripts/build-site.mjs      (after `npm run build`)  →  dist-site/
import { cpSync, rmSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';

const BASE = 'https://junnnnnw00.github.io/pulsedrop/';
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const date = new Date().toISOString().slice(0, 10);
if (!existsSync('dist/index.html')) throw new Error('run `npm run build` first');

rmSync('dist-site', { recursive: true, force: true });
cpSync('site', 'dist-site', { recursive: true });
cpSync('dist', 'dist-site/app', { recursive: true });

for (const f of ['index.html', 'ko/index.html', 'how/index.html', 'ko/how/index.html']) {
  const p = `dist-site/${f}`;
  writeFileSync(p, readFileSync(p, 'utf8').replaceAll('{{VERSION}}', version).replaceAll('{{DATE}}', date));
}


// ---- /presets/: every preset by author, each a link that opens the app on it
{
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const index = JSON.parse(readFileSync('src/presets/index.json', 'utf8'));
  const profile = JSON.parse(readFileSync('src/presets/profile.json', 'utf8'));
  const groups = new Map();
  index.forEach((x, i) => {
    if (profile[x.n]?.[6] === 1) return; // renders black or freezes: the app skips it too
    const key = (x.a || '').trim().toLowerCase();
    if (!groups.has(key)) groups.set(key, { names: new Map(), list: [] });
    const g = groups.get(key);
    g.names.set(x.a, (g.names.get(x.a) ?? 0) + 1);
    g.list.push(x.n);
  });
  const authors = [...groups.entries()].map(([key, g]) => ({
    key, list: g.list.sort((p, q) => p.localeCompare(q, 'en', { sensitivity: 'base' })),
    name: key ? [...g.names.entries()].sort((p, q) => q[1] - p[1])[0][0] : 'Author not named',
  })).sort((p, q) => (!p.key ? 1 : !q.key ? -1 : q.list.length - p.list.length || p.name.localeCompare(q.name)));
  const total = authors.reduce((n, a) => n + a.list.length, 0);
  const big = authors.filter((a) => a.key && a.list.length >= 10);
  const id = (a) => 'a-' + (a.key || 'unnamed').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Milkdrop presets: ${total.toLocaleString('en')} classic presets by author, playable in the browser</title>
<meta name="description" content="A list of ${total.toLocaleString('en')} Milkdrop presets by Geiss, Martin, Flexi, Rovastar, Aderrasi, Unchained and ${authors.length - 7} more authors. Click any preset to run it in your browser with your own music.">
<link rel="canonical" href="${BASE}presets/">
<link rel="icon" href="../favicon.ico" sizes="any">
<meta name="theme-color" content="#14141d">
<meta property="og:title" content="Milkdrop presets you can run in the browser">
<meta property="og:description" content="${total.toLocaleString('en')} classic Milkdrop presets listed by author. Click one to run it.">
<meta property="og:url" content="${BASE}presets/">
<meta property="og:image" content="${BASE}img/og.jpg">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="../site.css">
<style>
.plist { columns: 2 320px; column-gap: 28px; list-style: none; padding: 0; font-size: 13px; line-height: 1.5; }
.plist li { break-inside: avoid; overflow-wrap: anywhere; }
.plist a { text-decoration: none; } .plist a:hover { text-decoration: underline; }
.authors { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 14px; }
#pf { width: 100%; max-width: 420px; height: 30px; background: #000; color: var(--lcd); border: 1px solid var(--lo); font: 14px ui-monospace, Menlo, Consolas, monospace; padding: 0 8px; }
[hidden] { display: none !important; }
@media (max-width: 760px) { .plist { font-size: 15px; } .plist a { display: block; padding: 6px 0; } .authors { gap: 0 16px; } .authors a { padding: 8px 0; } #pf { max-width: none; height: 40px; font-size: 16px; } }
</style>
</head>
<body>
<div class="wrap">
<header class="top">
  <a class="name" href="../"><img src="../img/icon-256.png" width="24" height="24" alt="">PULSEDROP</a>
  <a href="../app/">Open in browser</a>
  <a href="../milkdrop/">Milkdrop guide</a>
  <a href="../how/">How it listens</a>
  <a href="https://github.com/junnnnnw00/pulsedrop/releases/latest">Download</a>
</header>
<main>
<section class="win">
  <div class="bar"><p>Presets</p></div>
  <div class="pane">
    <h1>Milkdrop presets</h1>
    <p class="lede">${total.toLocaleString('en')} presets from the Milkdrop community, listed by author. Click a name and it opens in Pulsedrop in your browser. Then drop a song on the page, and it runs to your music.</p>
    <p>These are the preset packs collected for <a href="https://github.com/jberg/butterchurn">butterchurn</a>, the WebGL version of Milkdrop 2, merged and with duplicates removed. Each one runs as its author wrote it. A name such as "Flexi + Martin" means one author remixed another's preset, which is how most Milkdrop presets came to be.</p>
    <p><input id="pf" type="search" placeholder="Filter by name or author" aria-label="Filter presets"></p>
    <p class="authors">${big.map((a) => `<a href="#${id(a)}">${esc(a.name)} (${a.list.length})</a>`).join(' ')}</p>
  </div>
</section>
${authors.map((a) => `<section class="win pauthor" id="${id(a)}">
  <div class="bar"><h2>${esc(a.name)} · ${a.list.length}</h2></div>
  <div class="pane"><ul class="plist">
${a.list.map((n) => `<li><a href="../app/?preset=${encodeURIComponent(n)}">${esc(n)}</a></li>`).join('\n')}
  </ul></div>
</section>`).join('\n')}
</main>
<footer><p>The presets belong to their authors. Milkdrop was created by Ryan Geiss; Winamp is a trademark of its owner. Pulsedrop is not affiliated with either. <a href="../">About Pulsedrop</a>.</p></footer>
</div>
<script>
document.getElementById('pf').addEventListener('input', function () {
  var q = this.value.trim().toLowerCase();
  document.querySelectorAll('.pauthor').forEach(function (s) {
    var any = false;
    s.querySelectorAll('li').forEach(function (li) { var on = !q || li.textContent.toLowerCase().indexOf(q) >= 0; li.hidden = !on; if (on) any = true; });
    s.hidden = !any;
  });
});
</script>
</body>
</html>
`;
  mkdirSync('dist-site/presets', { recursive: true });
  writeFileSync('dist-site/presets/index.html', html);
  console.log(`presets page: ${total} presets, ${authors.length} authors, ${(html.length / 1024).toFixed(0)} KB`);
}

const pages = [
  { loc: '', alt: true, priority: '1.0' },
  { loc: 'ko/', alt: true, priority: '0.9' },
  { loc: 'app/', priority: '0.8' },
  { loc: 'how/', priority: '0.7' },
  { loc: 'ko/how/', priority: '0.6' },
  { loc: 'milkdrop/', priority: '0.8' },
  { loc: 'ko/milkdrop/', priority: '0.6' },
  { loc: 'presets/', priority: '0.7' },
];
const alt = `
    <xhtml:link rel="alternate" hreflang="en" href="${BASE}"/>
    <xhtml:link rel="alternate" hreflang="ko" href="${BASE}ko/"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${BASE}"/>`;
writeFileSync('dist-site/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages.map((p) => `  <url>
    <loc>${BASE}${p.loc}</loc>
    <lastmod>${date}</lastmod>
    <priority>${p.priority}</priority>${p.alt ? alt : ''}
  </url>`).join('\n')}
</urlset>
`);
// Crawlers only read robots.txt at the root of a host, so on a project page (…github.io/pulsedrop/) this file is
// not consulted; it is here for the day the site moves to its own domain. Submit the sitemap in Search Console.
writeFileSync('dist-site/robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${BASE}sitemap.xml\n`);
console.log(`dist-site/ ready: website ${version} + app/`);
