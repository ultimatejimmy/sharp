// Writes the printed page straight into a PDF file: sharp at any size, and the words and signs stay real text.
import { bylines, type Score } from '../model';
import { infoOf, mentions, rowOn, USUAL } from '../running';
import { ScoreView } from '../render';
import outlines from './outlines.json';

type Face = 'music' | 'text' | 'bold' | 'italic';
const SHAPES = outlines as unknown as Record<Face, Record<string, [number, string]>>;
const MARGIN = 42, SCALE = 0.48; // in points. A staff comes out 19 points tall, the usual size for piano music.
const EDGE = 7.5; // how far inside the margins the staff itself starts and ends
const GAP = 21, LOOSE = 1.9; // the least space between two lines of music, and how far a full page may stretch it
const n = (x: number) => String(+x.toFixed(2));

/** Letters are drawn as shapes, so the file looks the same everywhere. Each font holds up to 255 of them. */
class Fonts {
  sets: { face: Face; chars: string[] }[] = [];
  private seen = new Map<string, [number, number]>();
  code(face: Face, c: string): [number, number] {
    let at = this.seen.get(face + c);
    if (!at) {
      let f = this.sets.findLastIndex((x) => x.face === face && x.chars.length < 255);
      if (f < 0) f = this.sets.push({ face, chars: [] }) - 1;
      at = [f, this.sets[f].chars.push(c)];
      this.seen.set(face + c, at);
    }
    return at;
  }
}
const faceOf = (c: string, music: boolean, bold: boolean, italic = false): Face | null => {
  const words: Face[] = bold ? ['bold', 'text'] : italic ? ['italic', 'text'] : ['text'];
  return (music ? (['music', ...words] as Face[]) : ([...words, 'music'] as Face[])).find((f) => c in SHAPES[f]) ?? null;
};
const width = (s: string, size: number, bold: boolean, italic = false) => [...s].reduce((w, c) => { const f = faceOf(c, false, bold, italic); return w + (f ? SHAPES[f][c][0] : 600); }, 0) * size / 1000;

/** Text at a baseline. In the page's own upside-down units, like everything else. */
function write(fonts: Fonts, s: string, x: number, y: number, size: number, o: { music?: boolean; bold?: boolean; italic?: boolean } = {}): string {
  const out: string[] = []; let font = -1, run = '', start = x, px = x;
  const flush = () => { if (run) out.push(`/F${font} ${n(size)} Tf 1 0 ${o.italic && o.bold ? '0.21' : '0'} -1 ${n(start)} ${n(y)} Tm <${run}> Tj`); run = ''; };
  for (const c of s) {
    const face = faceOf(c, !!o.music, !!o.bold, !!o.italic); if (!face) continue;
    const [f, code] = fonts.code(face, c);
    if (f !== font) { flush(); font = f; start = px; }
    run += code.toString(16).padStart(2, '0'); px += (SHAPES[face][c][0] * size) / 1000;
  }
  flush();
  return out.length ? `BT ${out.join(' ')} ET` : '';
}

const paint = (css: string): { rgb: string; a: number } | null => {
  const m = css.match(/^rgba?\(([^)]+)\)/); if (!m) return null;
  const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).map(Number);
  return a ? { rgb: [r, g, b].map((v) => n(v / 255)).join(' '), a } : null;
};
/** A curve as the drawing library writes it: M, L, C, Q and Z, always from the corner of the page. */
export function curve(d: string): string {
  const out: string[] = []; let x = 0, y = 0;
  for (const [, op, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const v = (rest.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number), size = { M: 2, L: 2, C: 6, Q: 4, Z: 0 }[op];
    if (size === undefined) throw new Error('Unknown curve ' + op);
    if (!size) { out.push('h'); continue; }
    for (let i = 0; i + size <= v.length; i += size) {
      let p = v.slice(i, i + size);
      if (op === 'Q') p = [x + (2 / 3) * (p[0] - x), y + (2 / 3) * (p[1] - y), p[2] + (2 / 3) * (p[0] - p[2]), p[3] + (2 / 3) * (p[1] - p[3]), p[2], p[3]];
      [x, y] = p.slice(-2);
      out.push(p.map(n).join(' ') + (op === 'M' && !i ? ' m' : size === 2 ? ' l' : ' c'));
    }
  }
  return out.join(' ');
}

/** How high and how low the ink of one line goes, in strips across the page, so lines can sit close without touching. */
class Ink {
  top: number[] = []; bottom: number[] = [];
  add(x0: number, x1: number, y0: number, y1: number) {
    for (let k = Math.max(0, Math.floor(x0 / 12)); k <= Math.floor(x1 / 12); k++) { this.top[k] = Math.min(this.top[k] ?? Infinity, y0); this.bottom[k] = Math.max(this.bottom[k] ?? -Infinity, y1); }
  }
  get first() { return Math.min(...this.top.filter((v) => v !== undefined)); }
  get last() { return Math.max(...this.bottom.filter((v) => v !== undefined)); }
  /** How far down the next line's own zero has to be for the two to just touch, looking a little to each side. */
  under(next: Ink): number {
    let d = -Infinity;
    next.top.forEach((t, k) => { for (let q = k - 1; q <= k + 1; q++) if (this.bottom[q] !== undefined) d = Math.max(d, this.bottom[q] - t); });
    return d;
  }
}
const numbers = (d: string) => (d.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);

/** One line of music, as PDF drawing commands. */
function drawing(svg: SVGSVGElement, fonts: Fonts, ink: Ink, image: (t: string, size: number, bold: boolean) => { id: number; data: ReturnType<typeof picture> }): string {
  const out: string[] = []; let fill = '', stroke = '', w = -1, dash = '';
  for (const el of svg.querySelectorAll('path,rect,text')) {
    const c = getComputedStyle(el), num = (k: string) => parseFloat(el.getAttribute(k) ?? '0') || 0;
    if (+c.opacity === 0 || c.display === 'none' || c.visibility === 'hidden') continue;
    const f = c.fill === 'none' ? null : paint(c.fill), text = el.tagName === 'text';
    const s = text || c.stroke === 'none' || !parseFloat(c.strokeWidth) ? null : paint(c.stroke);
    if (f && f.rgb !== fill) out.push((fill = f.rgb) + ' rg');
    if (text) {
      let x = num('x'); const z = parseFloat(c.fontSize) / 1000, y = num('y'), own = /^"?Leland/.test(c.fontFamily), t = el.textContent ?? '';
      // Lyrics in letters the outlines don't have.
      if (f && !own && [...t].some((q) => !faceOf(q, false, false))) {
        const { id, data: p } = image(t, z * 1000, +c.fontWeight > 500), h = (p.h / p.w) * p.wide; ink.add(x, x + p.wide, y - p.up, y - p.up + h);
        out.push(`q ${n(p.wide)} 0 0 ${n(-h)} ${n(x)} ${n(y - p.up + h)} cm /I${id} Do Q`); continue;
      }
      for (const q of el.textContent ?? '') { const face = faceOf(q, /^"?Leland/.test(c.fontFamily), false); if (!face) continue; const [adv, d] = SHAPES[face][q], v = numbers(d), ys = v.filter((_, i) => i % 2); if (f && v.length) ink.add(x, x + adv * z, y - Math.max(...ys) * z, y - Math.min(...ys) * z); x += adv * z; }
      if (f) out.push(write(fonts, el.textContent ?? '', num('x'), num('y'), parseFloat(c.fontSize), { music: /^"?Leland/.test(c.fontFamily), bold: +c.fontWeight > 500, italic: c.fontStyle === 'italic' })); continue; }
    if (!f && !s) continue;
    if (s) {
      if (s.rgb !== stroke) out.push((stroke = s.rgb) + ' RG');
      const thick = parseFloat(c.strokeWidth) === 1 ? 1.12 : parseFloat(c.strokeWidth); // staff lines and stems, a hair stronger than on a screen
      if (thick !== w) out.push(n((w = thick)) + ' w');
      const d = c.strokeDasharray === 'none' ? '' : c.strokeDasharray.replace(/px|,/g, '');
      if (d !== dash) out.push(`[${(dash = d)}] 0 d`);
    }
    // Bar lines are drawn a little heavier than the staff, as in print.
    const bar = el.tagName === 'rect' && num('width') === 1 && num('height') >= 39 ? 0.4 : 0;
    if (el.tagName === 'rect') ink.add(num('x'), num('x') + num('width'), num('y'), num('y') + num('height'));
    else { const v = curve(el.getAttribute('d') ?? '').match(/-?[\d.]+/g)?.map(Number) ?? [], xs = v.filter((_, i) => !(i % 2)), ys = v.filter((_, i) => i % 2); if (v.length) ink.add(Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)); }
    const shape = el.tagName === 'rect' ? `${n(num('x') - bar)} ${n(num('y'))} ${n(num('width') + bar * 2)} ${n(num('height'))} re` : curve(el.getAttribute('d') ?? '');
    if (shape) out.push(shape + (f && s ? ' B' : f ? ' f' : ' S'));
  }
  return out.join('\n');
}

const utf16 = (s: string) => `<FEFF${[...Array(s.length).keys()].map((i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

class File {
  private parts: Uint8Array[] = []; private size = 0; private at: number[] = [];
  constructor() { this.raw('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n'); }
  private raw(x: string | Uint8Array) { const b = typeof x === 'string' ? bytes(x) : x; this.parts.push(b); this.size += b.length; }
  id() { return this.at.push(0); }
  put(id: number, body: string) { this.at[id - 1] = this.size; this.raw(`${id} 0 obj\n${body}\nendobj\n`); }
  async stream(id: number, data: string | Uint8Array, dict = '') {
    let b = typeof data === 'string' ? bytes(data) : data;
    if (typeof CompressionStream !== 'undefined') { b = new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); dict += '/Filter/FlateDecode'; }
    this.at[id - 1] = this.size; this.raw(`${id} 0 obj\n<<${dict}/Length ${b.length}>>\nstream\n`); this.raw(b); this.raw('\nendstream\nendobj\n');
  }
  end(root: number, info: number): Uint8Array {
    const x = this.size; this.raw(`xref\n0 ${this.at.length + 1}\n0000000000 65535 f \n${this.at.map((a) => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${this.at.length + 1}/Root ${root} 0 R/Info ${info} 0 R>>\nstartxref\n${x}\n%%EOF\n`);
    const out = new Uint8Array(this.size); let i = 0; for (const p of this.parts) { out.set(p, i); i += p.length; } return out;
  }
}

/** A heading in letters the outlines don't have (Japanese, say) goes in as a picture. */
function picture(s: string, size: number, bold: boolean): { w: number; h: number; gray: Uint8Array; wide: number; up: number } {
  const k = 5, c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true })!, font = `${bold ? 'bold ' : ''}${size * k}px serif`;
  g.font = font; const w = (c.width = Math.max(1, Math.ceil(g.measureText(s).width) + 2)), h = (c.height = Math.ceil(size * k * 1.5));
  g.font = font; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#000'; g.fillText(s, 1, size * k * 1.1);
  const d = g.getImageData(0, 0, w, h).data, gray = new Uint8Array(w * h); for (let i = 0; i < gray.length; i++) gray[i] = d[i * 4];
  return { w, h, gray, wide: w / k, up: size * 1.1 };
}

const TOP = MARGIN + 8; // where the music starts on the pages after the first
/** Which lines go on which page: as few pages as possible, filled evenly, so the last one is not left with a single line. */
export function paging(heights: number[], least: number[], first: number, later: number): { from: number; to: number }[] {
  const count = heights.length, best: [number, number][] = [[0, 0]], prev = [0];
  for (let to = 1; to <= count; to++) {
    best[to] = [Infinity, 0];
    for (let from = to - 1, h = 0; from >= 0; from--) {
      h += heights[from] + (from + 1 < to ? least[from + 1] : 0);
      const room = from ? later : first;
      if (h > room && to - from > 1) break;
      const empty = Math.max(0, 1 - h / room), pages = best[from][0] + 1, waste = best[from][1] + empty * empty * (to === count ? 0.6 : 1);
      if (pages < best[to][0] || (pages === best[to][0] && waste < best[to][1])) { best[to] = [pages, waste]; prev[to] = from; }
    }
  }
  const out: { from: number; to: number }[] = [];
  for (let to = count; to > 0; to = prev[to]) out.unshift({ from: prev[to], to });
  return out;
}

const LETTER = /^(en-US|en-CA|fr-CA|es-(MX|US|CO|VE|CL|CR|GT|PA|PR|DO|SV|NI)|en-PH|fil)\b/;
/** part: the name of the only instrument on these pages, printed under the title. */
export async function toPdf(s: Score, part = '', locale = navigator.language): Promise<Uint8Array> {
  const [pw, ph] = LETTER.test(locale) ? [612, 792] : [595, 842], inner = pw - MARGIN * 2, WIDE = Math.round(inner / SCALE);
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-9999px;top:0;width:${WIDE}px;color:#000;color-scheme:light;visibility:visible`;
  document.body.append(host);
  const view = new ScoreView(host, () => {});
  try {
    view.render(s, 1, 0, WIDE);
    const fonts = new Fonts(), file = new File(), root = file.id(), tree = file.id(), info = file.id(), res = file.id();
    const images: { id: number; data: ReturnType<typeof picture> }[] = [], pages: string[][] = [[]];
    let y = MARGIN;
    /** Breaks between words. */
    const broken = (t: string, size: number, bold: boolean, most: number) => {
      const rows: string[] = []; for (const w of t.split(/\s+/)) { const last = rows[rows.length - 1]; if (last !== undefined && width(last + ' ' + w, size, bold) <= most) rows[rows.length - 1] = last + ' ' + w; else rows.push(w); }
      return rows;
    };
    const words = (t: string, size: number, bold: boolean, side = 'middle', most = side === 'middle' ? inner : inner * 0.48) => {
      const x = (w: number) => (side === 'left' ? MARGIN + EDGE : side === 'right' ? pw - MARGIN - EDGE - w : (pw - w) / 2);
      if (!t) return;
      if ([...t].some((c) => !faceOf(c, false, bold))) {
        const p = picture(t, size, bold), k = Math.min(1, most / p.wide), id = file.id(); images.push({ id, data: p });
        pages[0].push(`q ${n(p.wide * k)} 0 0 ${n(-(p.h / p.w) * p.wide * k)} ${n(x(p.wide * k))} ${n(y + size - p.up * k + (p.h / p.w) * p.wide * k)} cm /I${id} Do Q`);
        y += size * 1.35; return;
      }
      // Break long titles between words, then shrink a word that is still too long.
      for (const r of broken(t, size, bold, most)) { const z = Math.min(size, (size * most) / width(r, size, bold)); pages[0].push('0 0 0 rg ' + write(fonts, r, x(width(r, z, bold)), y + size, z, { bold })); y += size * 1.25; }
    };
    words(s.title, 23, false); y += 3; if (part) words(part, 13, true);
    // The names share a line with the subtitle when there is room beside it.
    const sub = s.head?.subtitle ?? '', by = bylines(s), wide = Math.max(0, ...[...by.left, ...by.right].map((t) => width(t, 10.5, false))), beside = !!sub && width(sub, 14, false) / 2 + wide + 24 < inner / 2, y0 = y;
    words(sub, 14, false); const under = y; y = beside ? y0 + 3 : y + 6;
    // Names at the sides, notes for the player under them.
    const { left, right } = by, top = y;
    for (const t of left) words(t, 10.5, false, 'left'); const a = y; y = top; for (const t of right) words(t, 10.5, false, 'right'); y = Math.max(a, y, under);
    if (s.head?.notes) { y += 3; for (const t of s.head.notes.split('\n')) words(t, 10, false, 'left', inner); }
    const drawn = new Map<string, { id: number; data: ReturnType<typeof picture> }>();
    const imageOf = (t: string, size: number, bold: boolean) => { const k = `${size}${bold}${t}`; let p = drawn.get(k); if (!p) { p = { id: file.id(), data: picture(t, size, bold) }; drawn.set(k, p); images.push(p); } return p; };
    const rows = [...host.querySelectorAll<SVGSVGElement>('.ink svg')].map((svg) => {
      const ink = new Ink(), body = drawing(svg, fonts, ink, imageOf), { width: w } = svg.viewBox.baseVal;
      return { body, ink, k: inner / w, h: ((ink.last - ink.first) * inner) / w };
    });
    /** From the bottom of one line's ink to the top of the next, when they are as close as they may get. */
    const least = rows.map((r, i) => { const p = rows[i - 1]; return p ? Math.max(4, (p.k === r.k ? (p.ink.under(r.ink) - p.ink.last + r.ink.first) * r.k : 0) + GAP) : 0; });
    // The header, the footer, and the copyright line, which stands above or in the middle of the first footer.
    const run = s.running ?? USUAL, said = infoOf(s, part), copyright = mentions(run, 'copyright') ? '' : s.head?.copyright ?? '';
    // Its own line breaks are kept. A long one is set a little smaller.
    const small = copyright.length > 300 ? 7 : 8.5, drawable = (t: string) => [...t].every((c) => faceOf(c, false, false)), chunks = (t: string) => t.match(/.{1,90}(?:\s+|$)|\S+/g) ?? [];
    const rights = copyright.split('\n').map((t) => t.trim()).filter(Boolean).flatMap((t) => (drawable(t) ? broken(t, small, false, inner) : t.length > 90 ? chunks(t).map((c) => c.trim()) : [t])), more = Math.max(0, rights.length - 1) * small * 1.35;
    const below = (q: number) => rowOn(run, 'footer', q, 9, said), apart = !!copyright && !!below(0);
    const foot = (q: number) => ph - MARGIN - ((below(q) || (!q && copyright) ? 12 : 0) + (!q && apart ? run.footer.size + 2 : 0) + (q ? 0 : more));
    const top0 = y + 10, plan = paging(rows.map((r) => r.h), least, foot(0) - top0, foot(1) - TOP);
    plan.forEach(({ from, to }, q) => {
      if (q) pages.push([]);
      const start = q ? TOP : top0, used = rows.slice(from, to).reduce((a, r, i) => a + r.h + (i ? least[from + i] : 0), 0), spare = foot(q) - start - used;
      // Spread the lines down the page. A page with only a few of them keeps them together at the top.
      const each = to - from > 1 ? Math.min(spare / (to - from - 1), GAP * LOOSE * (plan.length > 1 && q < plan.length - 1 ? 1.35 : 0.6)) : 0;
      let at = start;
      for (let i = from; i < to; i++) {
        const { body, ink, k, h } = rows[i], fit = Math.min(1, (foot(q) - start) / h);
        if (i > from) at += least[i] + Math.max(0, each);
        pages[q].push(`q ${+(k * fit).toFixed(5)} 0 0 ${+(k * fit).toFixed(5)} ${n(MARGIN + (inner - inner * fit) / 2)} ${n(at - ink.first * k * fit)} cm\n${body}\nQ`);
        at += h * fit;
      }
    });
    if (copyright) { const at = y; y = ph - (apart ? 42 + run.footer.size : 38) - more; for (const t of rights) { const y0 = y; words(t, small, false); y = y0 + small * 1.35; } y = at; }
    /** One line of up to three texts. Long ones shrink, and are cut short only when that is not enough. */
    const across = (page: string[], x: NonNullable<ReturnType<typeof rowOn>>, base: number, size: number, bold: boolean, italic: boolean) => {
      const from = MARGIN + EDGE, room = inner - EDGE * 2, gap = 14;
      const plain = (t: string) => [...t].every((c) => faceOf(c, false, bold, italic));
      const image = (t: string) => imageOf(t, size, bold);
      const wide = (t: string) => (!t ? 0 : plain(t) ? width(t, size, bold, italic) : image(t).data.wide);
      const put = (t: string, most: number, x0: (w: number) => number) => {
        if (!t) return;
        const w = wide(t), k = Math.min(1, most / w);
        if (!plain(t)) { const { id, data: p } = image(t), h = (p.h / p.w) * p.wide * k; page.push(`q ${n(p.wide * k)} 0 0 ${n(-h)} ${n(x0(p.wide * k))} ${n(base - p.up * k + h)} cm /I${id} Do Q`); return; }
        const z = size * Math.max(k, 0.72); let u = t;
        if (width(u, z, bold, italic) > most + 0.01) { while (u && width(u + '…', z, bold, italic) > most) u = [...u].slice(0, -1).join(''); u = u.trimEnd() + '…'; }
        page.push('0 0 0 rg ' + write(fonts, u, x0(width(u, z, bold, italic)), base, z, { bold, italic }));
      };
      const [l, m, r] = [wide(x.left), wide(x.middle), wide(x.right)], mid = Math.min(m, l || r ? Math.max(room / 2, room - 2 * (Math.max(l, r) + gap)) : room);
      const side = (own: number, other: number) => (m ? (room - mid) / 2 - gap : Math.max(room / 2 - gap / 2, room - gap - other, other ? 0 : room, own + other + gap <= room ? own : 0));
      page.push('/Artifact<</Type/Pagination>>BDC');
      put(x.left, side(l, r), () => from); put(x.middle, mid, (w) => (pw - w) / 2); put(x.right, side(r, l), (w) => from + room - w);
      page.push('EMC');
    };
    pages.forEach((p, i) => {
      for (const which of ['header', 'footer'] as const) { const x = rowOn(run, which, i, pages.length, said), { size, bold, italic } = run[which]; if (x) across(p, x, which === 'header' ? 34 : ph - 29.5, size, bold, italic); }
    });
    const kids: number[] = [];
    for (const p of pages) {
      const body = file.id(), page = file.id(); kids.push(page);
      await file.stream(body, `1 0 0 -1 0 ${ph} cm\n${p.join('\n')}`);
      file.put(page, `<</Type/Page/Parent ${tree} 0 R/MediaBox[0 0 ${pw} ${ph}]/Resources ${res} 0 R/Contents ${body} 0 R>>`);
    }
    const names: string[] = [];
    for (const [i, { face, chars }] of fonts.sets.entries()) {
      const all: string[] = []; let box = [0, 0, 1, 1];
      for (const [k, c] of chars.entries()) {
        const [adv, d] = SHAPES[face][c], v = (d.match(/-?\d+/g) ?? []).map(Number), xs = v.filter((_, q) => !(q % 2)), ys = v.filter((_, q) => q % 2);
        const b = v.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : [0, 0, 0, 0], id = file.id();
        box = [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])];
        await file.stream(id, `${adv} 0 ${b.join(' ')} d1 ${d.replace(/([mlch])([^mlch]*)/g, (_, op, q) => `${q} ${op} `)}${v.length ? 'f' : ''}`);
        all.push(`/g${k + 1} ${id} 0 R`);
      }
      const uni = file.id(), id = file.id(), about = file.id(), hex = (c: string) => [...Array(c.length).keys()].map((q) => c.charCodeAt(q).toString(16).padStart(4, '0')).join('');
      const maps: string[] = []; for (let q = 0; q < chars.length; q += 100) { const l = chars.slice(q, q + 100); maps.push(`${l.length} beginbfchar\n${l.map((c, r) => `<${(q + r + 1).toString(16).padStart(2, '0')}> <${hex(c)}>`).join('\n')}\nendbfchar`); }
      await file.stream(uni, `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n${maps.join('\n')}\nendcmap end end`);
      file.put(id, `<</Type/Font/Subtype/Type3/Name/F${i}/FontDescriptor ${about} 0 R/FontBBox[${box.join(' ')}]/FontMatrix[0.001 0 0 0.001 0 0]/FirstChar 1/LastChar ${chars.length}/Widths[${chars.map((c) => SHAPES[face][c][0]).join(' ')}]/Encoding<</Type/Encoding/Differences[1 ${chars.map((_, k) => '/g' + (k + 1)).join('')}]>>/CharProcs<<${all.join('')}>>/Resources<<>>/ToUnicode ${uni} 0 R>>`);
      file.put(about, `<</Type/FontDescriptor/FontName/Sharp-${face}/Flags ${/ital/i.test(face) ? 96 : 32}/ItalicAngle ${/ital/i.test(face) ? -12 : 0}>>`);
      names.push(`/F${i} ${id} 0 R`);
    }
    for (const { id, data } of images) await file.stream(id, data.gray, `/Type/XObject/Subtype/Image/Width ${data.w}/Height ${data.h}/ColorSpace/DeviceGray/BitsPerComponent 8`);
    file.put(res, `<</Font<<${names.join('')}>>/XObject<<${images.map((x) => `/I${x.id} ${x.id} 0 R`).join('')}>>>>`);
    file.put(tree, `<</Type/Pages/Count ${kids.length}/Kids[${kids.map((k) => k + ' 0 R').join(' ')}]>>`);
    file.put(root, `<</Type/Catalog/Pages ${tree} 0 R>>`);
    file.put(info, `<</Title ${utf16(s.title)}/Author ${utf16(s.composer)}/Creator(Sharp Composer)>>`);
    return file.end(root, info);
  } finally { view.destroy(); host.remove(); }
}
