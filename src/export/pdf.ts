// Writes the printed page straight into a PDF file: sharp at any size, and the words and signs stay real text.
import { bylines, type Score } from '../model';
import { ScoreView } from '../render';
import outlines from './outlines.json';

type Face = 'music' | 'text' | 'bold';
const SHAPES = outlines as unknown as Record<Face, Record<string, [number, string]>>;
const WIDE = 980, MARGIN = 34; // the music is laid out this many units wide; margins are in points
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
const faceOf = (c: string, music: boolean, bold: boolean): Face | null => {
  const words: Face[] = bold ? ['bold', 'text'] : ['text'];
  return (music ? (['music', ...words] as Face[]) : ([...words, 'music'] as Face[])).find((f) => c in SHAPES[f]) ?? null;
};
const width = (s: string, size: number, bold: boolean) => [...s].reduce((w, c) => { const f = faceOf(c, false, bold); return w + (f ? SHAPES[f][c][0] : 600); }, 0) * size / 1000;

/** Text at a baseline. In the page's own upside-down units, like everything else. */
function write(fonts: Fonts, s: string, x: number, y: number, size: number, o: { music?: boolean; bold?: boolean; italic?: boolean } = {}): string {
  const out: string[] = []; let font = -1, run = '', start = x, px = x;
  const flush = () => { if (run) out.push(`/F${font} ${n(size)} Tf 1 0 ${o.italic ? '0.21' : '0'} -1 ${n(start)} ${n(y)} Tm <${run}> Tj`); run = ''; };
  for (const c of s) {
    const face = faceOf(c, !!o.music, !!o.bold); if (!face) continue;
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

/** One line of music, as PDF drawing commands. */
function drawing(svg: SVGSVGElement, fonts: Fonts): string {
  const out: string[] = []; let fill = '', stroke = '', w = -1, dash = '';
  for (const el of svg.querySelectorAll('path,rect,text')) {
    const c = getComputedStyle(el), num = (k: string) => parseFloat(el.getAttribute(k) ?? '0') || 0;
    if (+c.opacity === 0 || c.display === 'none' || c.visibility === 'hidden') continue;
    const f = c.fill === 'none' ? null : paint(c.fill), text = el.tagName === 'text';
    const s = text || c.stroke === 'none' || !parseFloat(c.strokeWidth) ? null : paint(c.stroke);
    if (f && f.rgb !== fill) out.push((fill = f.rgb) + ' rg');
    if (text) { if (f) out.push(write(fonts, el.textContent ?? '', num('x'), num('y'), parseFloat(c.fontSize), { music: /^"?Bravura/.test(c.fontFamily), bold: +c.fontWeight > 500, italic: c.fontStyle === 'italic' })); continue; }
    if (!f && !s) continue;
    if (s) {
      if (s.rgb !== stroke) out.push((stroke = s.rgb) + ' RG');
      if (parseFloat(c.strokeWidth) !== w) out.push(n((w = parseFloat(c.strokeWidth))) + ' w');
      const d = c.strokeDasharray === 'none' ? '' : c.strokeDasharray.replace(/px|,/g, '');
      if (d !== dash) out.push(`[${(dash = d)}] 0 d`);
    }
    const shape = el.tagName === 'rect' ? `${n(num('x'))} ${n(num('y'))} ${n(num('width'))} ${n(num('height'))} re` : curve(el.getAttribute('d') ?? '');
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

const LETTER = /^(en-US|en-CA|fr-CA|es-(MX|US|CO|VE|CL|CR|GT|PA|PR|DO|SV|NI)|en-PH|fil)\b/;
/** part: the name of the only instrument on these pages, printed under the title. */
export async function toPdf(s: Score, part = '', locale = navigator.language): Promise<Uint8Array> {
  const [pw, ph] = LETTER.test(locale) ? [612, 792] : [595, 842], inner = pw - MARGIN * 2, foot = ph - MARGIN - (s.head?.copyright ? 10 : 0);
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-9999px;top:0;width:${WIDE}px;color:#000;color-scheme:light;visibility:visible`;
  document.body.append(host);
  const view = new ScoreView(host, () => {});
  try {
    view.render(s, 1, 0, WIDE);
    const fonts = new Fonts(), file = new File(), root = file.id(), tree = file.id(), info = file.id(), res = file.id();
    const images: { id: number; data: ReturnType<typeof picture> }[] = [], pages: string[][] = [[]];
    let y = MARGIN;
    const words = (t: string, size: number, bold: boolean, side = 'middle', most = side === 'middle' ? inner : inner * 0.48) => {
      const x = (w: number) => (side === 'left' ? MARGIN + 13 : side === 'right' ? pw - MARGIN - w : (pw - w) / 2);
      if (!t) return;
      if ([...t].some((c) => !faceOf(c, false, bold))) {
        const p = picture(t, size, bold), k = Math.min(1, most / p.wide), id = file.id(); images.push({ id, data: p });
        pages[0].push(`q ${n(p.wide * k)} 0 0 ${n(-(p.h / p.w) * p.wide * k)} ${n(x(p.wide * k))} ${n(y + size - p.up * k + (p.h / p.w) * p.wide * k)} cm /I${id} Do Q`);
        y += size * 1.35; return;
      }
      // Break long titles between words, then shrink a word that is still too long.
      const rows: string[] = []; for (const w of t.split(/\s+/)) { const last = rows[rows.length - 1]; if (last !== undefined && width(last + ' ' + w, size, bold) <= most) rows[rows.length - 1] = last + ' ' + w; else rows.push(w); }
      for (const r of rows) { const z = Math.min(size, (size * most) / width(r, size, bold)); pages[0].push('0 0 0 rg ' + write(fonts, r, x(width(r, z, bold)), y + size, z, { bold })); y += size * 1.25; }
    };
    words(s.title, 23, true); if (part) words(part, 13, true); words(s.head?.subtitle ?? '', 14, false);
    // Names at the sides, notes for the player under them.
    const { left, right } = bylines(s), top = y;
    for (const t of left) words(t, 10.5, false, 'left'); const a = y; y = top; for (const t of right) words(t, 10.5, false, 'right'); y = Math.max(a, y);
    if (s.head?.notes) { y += 3; for (const t of s.head.notes.split('\n')) words(t, 10, false, 'left', inner); }
    y += 6;
    for (const svg of host.querySelectorAll<SVGSVGElement>('.ink svg')) {
      const { width: w, height: h } = svg.viewBox.baseVal, k = Math.min(inner / w, (foot - MARGIN) / h);
      if (y + h * k > foot && y > MARGIN + 60) { pages.push([]); y = MARGIN; }
      pages[pages.length - 1].push(`q ${+k.toFixed(5)} 0 0 ${+k.toFixed(5)} ${n(MARGIN + (inner - w * k) / 2)} ${n(y)} cm\n${drawing(svg, fonts)}\nQ`);
      y += h * k;
    }
    const { copyright } = s.head ?? {};
    if (copyright) { const at = y; y = ph - 40; words(copyright, 8.5, false); y = at; }
    if (pages.length > 1) pages.forEach((p, i) => { const t = `${i + 1} / ${pages.length}`; p.push('0.4 0.4 0.4 rg ' + write(fonts, t, (pw - width(t, 9, false)) / 2, ph - 16, 9)); });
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
      const uni = file.id(), id = file.id(), hex = (c: string) => [...Array(c.length).keys()].map((q) => c.charCodeAt(q).toString(16).padStart(4, '0')).join('');
      const maps: string[] = []; for (let q = 0; q < chars.length; q += 100) { const l = chars.slice(q, q + 100); maps.push(`${l.length} beginbfchar\n${l.map((c, r) => `<${(q + r + 1).toString(16).padStart(2, '0')}> <${hex(c)}>`).join('\n')}\nendbfchar`); }
      await file.stream(uni, `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /U def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n${maps.join('\n')}\nendcmap end end`);
      file.put(id, `<</Type/Font/Subtype/Type3/Name/F${i}/FontBBox[${box.join(' ')}]/FontMatrix[0.001 0 0 0.001 0 0]/FirstChar 1/LastChar ${chars.length}/Widths[${chars.map((c) => SHAPES[face][c][0]).join(' ')}]/Encoding<</Type/Encoding/Differences[1 ${chars.map((_, k) => '/g' + (k + 1)).join('')}]>>/CharProcs<<${all.join('')}>>/Resources<<>>/ToUnicode ${uni} 0 R>>`);
      names.push(`/F${i} ${id} 0 R`);
    }
    for (const { id, data } of images) await file.stream(id, data.gray, `/Type/XObject/Subtype/Image/Width ${data.w}/Height ${data.h}/ColorSpace/DeviceGray/BitsPerComponent 8`);
    file.put(res, `<</Font<<${names.join('')}>>/XObject<<${images.map((x) => `/I${x.id} ${x.id} 0 R`).join('')}>>>>`);
    file.put(tree, `<</Type/Pages/Count ${kids.length}/Kids[${kids.map((k) => k + ' 0 R').join(' ')}]>>`);
    file.put(root, `<</Type/Catalog/Pages ${tree} 0 R>>`);
    file.put(info, `<</Title ${utf16(s.title)}/Author ${utf16(s.composer)}/Creator(Sharp)>>`);
    return file.end(root, info);
  } finally { view.destroy(); host.remove(); }
}
