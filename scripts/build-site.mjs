// Assemble what GitHub Pages serves: the website at the root, the visualizer itself under app/.
//   node scripts/build-site.mjs      (after `npm run build`)  →  dist-site/
import { cpSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';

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

const pages = [
  { loc: '', alt: true, priority: '1.0' },
  { loc: 'ko/', alt: true, priority: '0.9' },
  { loc: 'app/', priority: '0.8' },
  { loc: 'how/', priority: '0.7' },
  { loc: 'ko/how/', priority: '0.6' },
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
