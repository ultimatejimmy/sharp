// Turns features.md into what search engines and AI tools can read without running the app:
// a web page, a plain text version, and the text inside the app's own page before it starts.
import { DRUMSET } from '../src/drums';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { INSTRUMENTS, TUNINGS } from '../src/instruments';

const HOME = 'https://sharp.jimmypautz.com/';
export const SUMMARY = 'Free app that turns what you play on a MIDI keyboard into sheet music. Imports flat.io and MuseScore PDFs, and exports PDF, MP3, MusicXML and MIDI.';

/** features.md with the lists that come from the app itself filled in. */
export function features(): string {
  const families = [...new Set(INSTRUMENTS.map((x) => x.family))];
  return readFileSync(join(import.meta.dirname, '../features.md'), 'utf8')
    .replace('{{tunings}}', Object.values(TUNINGS).map((t) => t.name).join(', '))
    .replace('{{instruments}}', families.map((f) => `- **${f}:** ${INSTRUMENTS.filter((x) => x.family === f).map((x) => x.name).join(', ')}.`).join('\n'))
    .replace('{{drums}}', String(DRUMSET.pieces.length))
    .replaceAll('{{home}}', HOME);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\[(.+?)\]\((.+?)\)/g, '<a href="$2">$1</a>').replace(/(^|\s)(https:[^\s,<]+[^\s,<.])/g, '$1<a href="$2">$2</a>');

/** The few kinds of markdown features.md uses: headings, lists and paragraphs. */
export function html(md: string): string {
  return md.trim().split(/\n{2,}/).map((b) => {
    const h = b.match(/^(#+) (.+)$/); if (h) return `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`;
    if (b.startsWith('- ')) return `<ul>${b.split('\n').map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
    return `<p>${inline(b)}</p>`;
  }).join('\n');
}

const facts = () => JSON.stringify({
  '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Sharp Composer', alternateName: 'Sharp', url: HOME, description: SUMMARY,
  applicationCategory: 'MultimediaApplication', applicationSubCategory: 'Music notation', operatingSystem: 'Android, ChromeOS, Windows', browserRequirements: 'Needs JavaScript. MIDI keyboards need Chrome or Edge.',
  isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  featureList: [...features().matchAll(/^- \*\*(.+?):?\*\*:? ?(.*)$/gm)].map((m) => (m[2] ? `${m[1]}: ${m[2]}` : m[1]).replace(/\*\*|\[(.+?)\]\(.+?\)/g, '$1')),
}).replace(/</g, '\\u003c');

const head = (title: string, path: string) => `<meta name="description" content="${esc(SUMMARY)}">
<link rel="canonical" href="${HOME}${path}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Sharp Composer"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(SUMMARY)}"><meta property="og:url" content="${HOME}${path}"><meta property="og:image" content="${HOME}icon-512.png">
<link rel="alternate" type="text/markdown" href="${HOME}llms.txt" title="Everything Sharp does, as plain text">
<script type="application/ld+json">${facts()}</script>`;

export const about = (): Plugin => ({
  name: 'about',
  transformIndexHtml: (page) => page.replace('<!--head-->', head('Sharp Composer: play it, see it written down', '')).replace('<!--about-->', () => html(features())),
  writeBundle(out) {
    const put = (f: string, s: string) => writeFileSync(join(out.dir!, f), s), style = readFileSync(join(import.meta.dirname, '../public/privacy.html'), 'utf8').match(/<style>.*<\/style>/s)![0];
    const title = 'What Sharp Composer does';
    put('features.html', `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
${head(title, 'features')}
${style}</head><body>
${html(features())}
<p><a href="./">Open Sharp</a></p>
</body></html>
`);
    put('llms.txt', features());
    put('robots.txt', `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${HOME}sitemap.xml\n`);
    put('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', 'features', 'privacy'].map((p) => `<url><loc>${HOME}${p}</loc></url>`).join('')}</urlset>\n`);
  },
});
