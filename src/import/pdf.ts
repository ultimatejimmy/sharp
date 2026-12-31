// A small PDF reader. It pulls out the lines, filled shapes and characters on each
// page with their exact positions. Everything happens on the device.
export type Mat = [number, number, number, number, number, number];
/** A line or filled shape. Points are in page units, y downwards. */
export interface Shape { fill: boolean; w: number; pts: number[]; subs: number; curves: number; x0: number; y0: number; x1: number; y1: number; area: number; ox: number; oy: number; color?: string }
export interface Char { c: string; x: number; y: number; size: number; w: number; font: string; color?: string }
export interface Page { width: number; height: number; shapes: Shape[]; chars: Char[] }

type Obj = number | string | boolean | null | Obj[] | Dict | Ref | Str | Stream;
class Ref { constructor(readonly n: number) {} }
class Str { constructor(readonly b: string) {} } // one char per byte
class Dict { m = new Map<string, Obj>(); }
class Stream { constructor(readonly d: Dict, readonly a: number, readonly b: number, readonly src: Uint8Array) {} }
class Op { constructor(readonly s: string) {} }

const WS = new Set([0, 9, 10, 12, 13, 32]), DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
class Lexer {
  constructor(readonly s: string, public i = 0) {}
  space() {
    for (;;) {
      const c = this.s.charCodeAt(this.i);
      if (WS.has(c)) this.i++;
      else if (c === 37) { while (this.i < this.s.length && !'\r\n'.includes(this.s[this.i])) this.i++; } else return;
    }
  }
  /** The next thing in the file. Names come back as strings starting with "/". */
  next(refs: boolean, depth = 0): Obj | Op | undefined {
    if (depth > 60) throw new Error('Too deep');
    this.space();
    const { s } = this, c = s[this.i];
    if (c === undefined) return undefined;
    if (c === '/') { const a = ++this.i; this.word(); return '/' + s.slice(a, this.i).replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); }
    if (c === '(') return this.string();
    if (c === '<' && s[this.i + 1] === '<') {
      this.i += 2; const d = new Dict();
      for (;;) {
        this.space(); if (s.startsWith('>>', this.i)) { this.i += 2; return d; }
        const k = this.next(refs, depth + 1); if (typeof k !== 'string') throw new Error('Bad dictionary');
        const v = this.next(refs, depth + 1); if (v === undefined || v instanceof Op) throw new Error('Bad dictionary');
        d.m.set(k.slice(1), v);
      }
    }
    if (c === '<') { const e = s.indexOf('>', this.i); if (e < 0) throw new Error('Bad string'); let h = s.slice(this.i + 1, e).replace(/[^0-9a-f]/gi, ''); if (h.length % 2) h += '0'; this.i = e + 1; return new Str(h.replace(/../g, (x) => String.fromCharCode(parseInt(x, 16)))); }
    if (c === '[') {
      this.i++; const out: Obj[] = [];
      for (;;) { this.space(); if (s[this.i] === ']') { this.i++; return out; } const v = this.next(refs, depth + 1); if (v === undefined) throw new Error('Bad array'); if (!(v instanceof Op)) out.push(v); }
    }
    const a = this.i; this.word();
    if (this.i === a) { this.i++; return new Op(c); }
    const w = s.slice(a, this.i);
    if (/^[+-]*[\d.]/.test(w)) {
      if (refs && /^\d+$/.test(w)) { const r = /\s+\d+\s+R(?![A-Za-z0-9])/y; r.lastIndex = this.i; if (r.test(s)) { this.i = r.lastIndex; return new Ref(+w); } }
      return parseFloat(w.replace(/^[+-]*-/, '-')) || 0;
    }
    return w === 'true' ? true : w === 'false' ? false : w === 'null' ? null : new Op(w);
  }
  private word() { while (this.i < this.s.length) { const c = this.s.charCodeAt(this.i); if (WS.has(c) || DELIM.has(c)) return; this.i++; } }
  private string(): Str {
    let out = '', deep = 1; const { s } = this;
    for (this.i++; this.i < s.length; this.i++) {
      const c = s[this.i];
      if (c === '\\') {
        const n = s[++this.i], oct = /^[0-7]{1,3}/.exec(s.slice(this.i, this.i + 3))?.[0];
        if (oct) { out += String.fromCharCode(parseInt(oct, 8) & 255); this.i += oct.length - 1; }
        else if (n === '\r') { if (s[this.i + 1] === '\n') this.i++; } else if (n !== '\n') out += ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' } as Record<string, string>)[n] ?? n ?? '';
      } else if (c === '(') { deep++; out += c; } else if (c === ')') { if (!--deep) { this.i++; break; } out += c; } else out += c;
    }
    return new Str(out);
  }
}

const LIMIT = 80e6;
/** One character per byte. */
const latin = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
async function inflate(b: Uint8Array): Promise<Uint8Array> {
  const parts: Uint8Array[] = []; let n = 0;
  const r = new Blob([b as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  // Some files carry a stray byte after the data; what came out before it is good.
  try { for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); if ((n += value.length) > LIMIT) throw new Error('Too big'); } } catch (e) { if (!n || n > LIMIT) throw e; }
  const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

interface Font { name: string; wide: boolean; uni: Map<number, string>; w: Map<number, number>; dw: number; k: number }
const mul = (a: Mat, b: Mat): Mat => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

export class Locked extends Error {}

export async function readPdf(data: Uint8Array, maxPages = 200): Promise<Page[]> {
  const text = latin(data), objs = new Map<number, Obj>();
  // Find every object by looking, instead of trusting the index at the end.
  const head = /(\d+)\s+\d+\s+obj\b/g;
  for (let m; (m = head.exec(text)); ) {
    const lx = new Lexer(text, head.lastIndex);
    let v: Obj | Op | undefined; try { v = lx.next(true); } catch { continue; }
    if (v === undefined || v instanceof Op) continue;
    lx.space();
    if (v instanceof Dict && text.startsWith('stream', lx.i)) {
      let a = lx.i + 6; if (text[a] === '\r') a++; if (text[a] === '\n') a++;
      const len = v.m.get('Length'); let b = typeof len === 'number' ? a + len : -1;
      if (b < 0 || !/^\s*endstream/.test(text.slice(b, b + 14))) { b = text.indexOf('endstream', a); if (b < 0) b = text.length; }
      v = new Stream(v, a, b, data); lx.i = b;
    }
    objs.set(+m[1], v); head.lastIndex = lx.i;
  }
  const get = (o: Obj | undefined): Obj => { for (let n = 0; o instanceof Ref && n < 20; n++) o = objs.get(o.n) ?? null; return o ?? null; };
  const dict = (o: Obj | undefined): Dict => { const x = get(o); return x instanceof Dict ? x : x instanceof Stream ? x.d : new Dict(); };
  const nums = (o: Obj | undefined) => { const x = get(o); return Array.isArray(x) ? x.map((y) => { const z = get(y); return typeof z === 'number' ? z : 0; }) : []; };
  const body = async (o: Obj | undefined): Promise<string> => {
    const s = get(o); if (!(s instanceof Stream)) return '';
    const f = get(s.d.m.get('Filter')), names = (Array.isArray(f) ? f.map(get) : f ? [f] : []) as string[];
    let b = s.src.subarray(s.a, s.b);
    for (const n of names) { if (n === '/FlateDecode' || n === '/Fl') b = await inflate(b); else throw new Error('Unsupported filter ' + n); }
    return latin(b);
  };
  if (/\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(text)) throw new Locked('Encrypted');
  for (const s of [...objs.values()]) if (s instanceof Stream && s.d.m.get('Type') === '/ObjStm') {
    const t = await body(s), n = get(s.d.m.get('N')) as number, first = get(s.d.m.get('First')) as number, idx = new Lexer(t);
    for (let i = 0; i < n; i++) {
      const id = idx.next(false), off = idx.next(false); if (typeof id !== 'number' || typeof off !== 'number') break;
      if (!objs.has(id)) { try { const v = new Lexer(t, first + off).next(true); if (v !== undefined && !(v instanceof Op)) objs.set(id, v); } catch { /* skip it */ } }
    }
  }

  const fonts = new Map<Obj, Promise<Font>>();
  const loadFont = async (o: Obj): Promise<Font> => {
    const d = dict(o), kind = d.m.get('Subtype'), wide = kind === '/Type0', uni = new Map<number, string>(), w = new Map<number, number>();
    let dw = 0;
    const cmap = d.m.has('ToUnicode') ? await body(d.m.get('ToUnicode')).catch(() => '') : '';
    const hex = (h: string) => { let out = ''; for (let i = 0; i + 4 <= h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16)); return out; };
    for (const [, b] of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const [, a, c] of b.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f\s]+)>/gi)) uni.set(parseInt(a, 16), hex(c.replace(/\s/g, '')));
    for (const [, b] of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const [, a, z, c, l] of b.matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f]+)>|\[([^\]]*)\])/gi)) {
      const lo = parseInt(a, 16), hi = Math.min(parseInt(z, 16), lo + 65535), list = l ? [...l.replace(/\s/g, '').matchAll(/<([0-9a-f]+)>/gi)].map((x) => hex(x[1])) : null;
      for (let i = lo; i <= hi; i++) { if (list) { if (list[i - lo]) uni.set(i, list[i - lo]); } else { const base = hex(c), last = base.charCodeAt(base.length - 1); uni.set(i, base.slice(0, -1) + String.fromCharCode(last + i - lo)); } }
    }
    if (wide) {
      const df = get(d.m.get('DescendantFonts')), f = dict(Array.isArray(df) ? df[0] : null), list = get(f.m.get('W')), dflt = get(f.m.get('DW'));
      dw = typeof dflt === 'number' ? dflt : 1000;
      if (Array.isArray(list)) for (let i = 0; i < list.length; ) {
        const a = get(list[i]) as number, b = get(list[i + 1]);
        if (Array.isArray(b)) { b.forEach((x, k) => w.set(a + k, get(x) as number)); i += 2; } else { for (let k = a; k <= Math.min(b as number, a + 65535); k++) w.set(k, get(list[i + 2]) as number); i += 3; }
      }
    } else {
      const first = (get(d.m.get('FirstChar')) as number) || 0; nums(d.m.get('Widths')).forEach((x, i) => w.set(first + i, x));
      dw = 500;
      const enc = get(d.m.get('Encoding')), diff = enc instanceof Dict ? get(enc.m.get('Differences')) : null; let at = 0;
      if (Array.isArray(diff)) for (const x of diff) { if (typeof x === 'number') at = x; else if (typeof x === 'string') { const u = /^\/(?:uni|u)([0-9A-F]{4,5})/.exec(x); if (u && !uni.has(at)) uni.set(at, String.fromCodePoint(parseInt(u[1], 16))); at++; } }
    }
    const fm = nums(d.m.get('FontMatrix'));
    const about = get(d.m.get('FontDescriptor'));
    return { name: String(d.m.get('BaseFont') ?? (about instanceof Dict ? about.m.get('FontName') : undefined) ?? ''), wide, uni, w, dw, k: kind === '/Type3' && fm.length === 6 ? Math.abs(fm[0]) : 0.001 };
  };
  const font = (o: Obj | undefined) => { const k = o instanceof Ref ? get(o) : o ?? null; if (!fonts.has(k)) fonts.set(k, loadFont(k)); return fonts.get(k)!; };

  // ------------------------------------------------------------- the pages ---
  const leaves: { d: Dict; res: Obj; box: number[]; rot: number }[] = [], seen = new Set<Obj>();
  const walk = (o: Obj | undefined, res: Obj, box: number[], rot: number) => {
    const d = get(o); if (!(d instanceof Dict) || seen.has(d) || leaves.length >= maxPages) return; seen.add(d);
    res = d.m.get('Resources') ?? res; const b = nums(d.m.get('CropBox') ?? d.m.get('MediaBox')); if (b.length === 4) box = b;
    const r = get(d.m.get('Rotate')); if (typeof r === 'number') rot = r;
    const kids = get(d.m.get('Kids'));
    if (Array.isArray(kids)) for (const k of kids) walk(k, res, box, rot); else leaves.push({ d, res, box, rot });
  };
  const cat = [...objs.values()].filter((o): o is Dict => o instanceof Dict && o.m.get('Type') === '/Catalog').at(-1);
  if (cat) walk(cat.m.get('Pages'), null, [0, 0, 612, 792], 0);
  if (!leaves.length) for (const o of objs.values()) if (o instanceof Dict && o.m.get('Type') === '/Page') walk(o, null, [0, 0, 612, 792], 0);

  const out: Page[] = [];
  for (const { d, res, box, rot } of leaves) {
    const [bx, by, bX, bY] = box, W = bX - bx, H = bY - by, turn = ((rot % 360) + 360) % 360;
    const base: Mat = turn === 90 ? [0, 1, 1, 0, -by, -bx] : turn === 180 ? [-1, 0, 0, 1, bX, -by] : turn === 270 ? [0, -1, -1, 0, bY, bX] : [1, 0, 0, -1, -bx, bY];
    const page: Page = { width: turn % 180 ? H : W, height: turn % 180 ? W : H, shapes: [], chars: [] };
    const c = get(d.m.get('Contents'));
    let src = ''; for (const s of Array.isArray(c) ? c : [d.m.get('Contents')]) src += (await body(s)) + '\n';
    await draw(src, res, base, page, 0);
    out.push(page);
  }
  return out;

  async function draw(src: string, res: Obj, ctm0: Mat, page: Page, depth: number): Promise<void> {
    if (depth > 8) return;
    const R = dict(res), fd = dict(R.m.get('Font')), xd = dict(R.m.get('XObject')), gd = dict(R.m.get('ExtGState')), lx = new Lexer(src);
    interface G { m: Mat; lw: number; font: Font | null; size: number; tc: number; tw: number; tz: number; tl: number; rise: number; fill: string; line: string; hide: boolean; fa: number; la: number }
    let g: G = { m: ctm0, lw: 1, font: null, size: 1, tc: 0, tw: 0, tz: 1, tl: 0, rise: 0, fill: '#000000', line: '#000000', hide: false, fa: 1, la: 1 };
    const stack: G[] = []; let a: (Obj)[] = [], tm: Mat = [1, 0, 0, 1, 0, 0], tlm = tm;
    // Headers, footers and page numbers that say so are not part of the music.
    const marked: boolean[] = [];
    let path: number[][] = [], cur: number[] = [], curves = 0, cx = 0, cy = 0;
    const n = (i: number) => (typeof a[i] === 'number' ? (a[i] as number) : 0);
    const pt = (x: number, y: number) => { cur.push(g.m[0] * x + g.m[2] * y + g.m[4], g.m[1] * x + g.m[3] * y + g.m[5]); cx = x; cy = y; };
    const move = (x: number, y: number) => { if (cur.length > 2) path.push(cur); cur = []; pt(x, y); };
    const curve = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
      const x0 = cx, y0 = cy; curves++;
      for (let i = 1; i <= 12; i++) { const t = i / 12, u = 1 - t, b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t; pt(b0 * x0 + b1 * x1 + b2 * x2 + b3 * x3, b0 * y0 + b1 * y1 + b2 * y2 + b3 * y3); }
    };
    const paint = (fill: boolean, stroke: boolean) => {
      if (cur.length > 2) path.push(cur); cur = [];
      const color = fill ? g.fill : g.line;
      if (path.length && !marked.includes(true) && color !== '#ffffff' && (fill ? g.fa : g.la) > 0.05) {
        const k = Math.sqrt(Math.abs(g.m[0] * g.m[3] - g.m[1] * g.m[2]));
        const make = (subs: number[][]) => {
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, area = 0;
          for (const s of subs) for (let i = 0; i < s.length; i += 2) {
            const x = s[i], y = s[i + 1], j = (i + 2) % s.length; area += x * s[j + 1] - s[j] * y;
            if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
          page.shapes.push({ fill, w: fill ? 0 : g.lw * k, pts: subs.flat(), subs: subs.length, curves, x0, y0, x1, y1, area: Math.abs(area) / 2, ox: g.m[4], oy: g.m[5], ...(color !== '#000000' ? { color } : {}) });
        };
        if (fill) make(path); else if (stroke) for (const s of path) make([s]);
      }
      path = []; curves = 0;
    };
    const rgb = (v: number[]) => '#' + (v.length === 1 ? [v[0], v[0], v[0]] : v.length === 4 ? v.slice(0, 3).map((x) => (1 - x) * (1 - v[3])) : v).map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('');
    const colour = (key: 'fill' | 'line') => { const v = a.filter((x): x is number => typeof x === 'number'); if (v.length === 1 || v.length === 3 || v.length === 4) g[key] = rgb(v); };
    const show = (s: Str) => {
      const f = g.font; if (!f) return;
      for (let i = 0; i < s.b.length; i += f.wide ? 2 : 1) {
        const code = f.wide ? s.b.charCodeAt(i) * 256 + (s.b.charCodeAt(i + 1) || 0) : s.b.charCodeAt(i), w = (f.w.get(code) ?? f.dw) * f.k;
        const m = mul([g.size * g.tz, 0, 0, g.size, 0, g.rise], mul(tm, g.m)), c = f.uni.get(code) ?? (f.wide ? '\uFFFD' : String.fromCharCode(code));
        if (!g.hide && !marked.includes(true) && g.fa > 0.05) page.chars.push({ c, x: m[4], y: m[5], size: Math.hypot(m[2], m[3]), w: w * Math.hypot(m[0], m[1]), font: f.name, ...(g.fill !== '#000000' ? { color: g.fill } : {}) });
        tm = mul([1, 0, 0, 1, (w * g.size + g.tc + (!f.wide && code === 32 ? g.tw : 0)) * g.tz, 0], tm);
      }
    };
    const line = (x: number, y: number) => { tlm = mul([1, 0, 0, 1, x, y], tlm); tm = tlm; };
    for (;;) {
      const t = lx.next(false); if (t === undefined) break;
      if (!(t instanceof Op)) { a.push(t); if (a.length > 200) a = a.slice(-50); continue; }
      switch (t.s) {
        case 'q': stack.push({ ...g }); break;
        case 'Q': g = stack.pop() ?? g; break;
        case 'cm': g.m = mul([n(0), n(1), n(2), n(3), n(4), n(5)], g.m); break;
        case 'w': g.lw = n(0); break;
        case 'gs': { const q = typeof a[0] === 'string' ? dict(gd.m.get(a[0].slice(1))).m : null, f = q && get(q.get('ca')), l = q && get(q.get('CA')), w = q && get(q.get('LW')); if (typeof w === 'number') g.lw = w; if (typeof f === 'number') g.fa = f; if (typeof l === 'number') g.la = l; break; }
        case 'm': move(n(0), n(1)); break;
        case 'l': pt(n(0), n(1)); break;
        case 'c': curve(n(0), n(1), n(2), n(3), n(4), n(5)); break;
        case 'v': curve(cx, cy, n(0), n(1), n(2), n(3)); break;
        case 'y': curve(n(0), n(1), n(2), n(3), n(2), n(3)); break;
        case 're': { const [x, y, w, h] = [n(0), n(1), n(2), n(3)]; move(x, y); pt(x + w, y); pt(x + w, y + h); pt(x, y + h); path.push(cur); cur = []; break; }
        case 'S': paint(false, true); break;
        case 's': if (cur.length) cur.push(cur[0], cur[1]); paint(false, true); break;
        case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': paint(true, false); break;
        case 'n': path = []; cur = []; curves = 0; break;
        case 'BT': tm = tlm = [1, 0, 0, 1, 0, 0]; break;
        case 'Tf': g.font = typeof a[0] === 'string' ? await font(fd.m.get(a[0].slice(1))) : null; g.size = n(1); break;
        case 'Td': line(n(0), n(1)); break;
        case 'TD': g.tl = -n(1); line(n(0), n(1)); break;
        case 'Tm': tm = tlm = [n(0), n(1), n(2), n(3), n(4), n(5)]; break;
        case 'T*': line(0, -g.tl); break;
        case 'Tc': g.tc = n(0); break; case 'Tw': g.tw = n(0); break; case 'Tz': g.tz = n(0) / 100; break;
        case 'TL': g.tl = n(0); break; case 'Ts': g.rise = n(0); break; case 'Tr': g.hide = n(0) === 3; break;
        case 'Tj': if (a[0] instanceof Str) show(a[0]); break;
        case "'": line(0, -g.tl); if (a[0] instanceof Str) show(a[0]); break;
        case '"': g.tw = n(0); g.tc = n(1); line(0, -g.tl); if (a[2] instanceof Str) show(a[2]); break;
        case 'TJ': if (Array.isArray(a[0])) for (const x of a[0]) { if (x instanceof Str) show(x); else if (typeof x === 'number') tm = mul([1, 0, 0, 1, (-x / 1000) * g.size * g.tz, 0], tm); } break;
        case 'g': case 'rg': case 'k': case 'sc': case 'scn': colour('fill'); break;
        case 'G': case 'RG': case 'K': case 'SC': case 'SCN': colour('line'); break;
        case 'BMC': marked.push(false); break;
        case 'BDC': { const d = a.at(-1); marked.push(a[0] === '/Artifact' && d instanceof Dict && d.m.get('Type') === '/Pagination'); break; }
        case 'EMC': marked.pop(); break;
        case 'BI': { const e = /\sEI(?=\s|$)/g; e.lastIndex = lx.i; lx.i = e.exec(src) ? e.lastIndex : src.length; break; }
        case 'Do': {
          const x = typeof a[0] === 'string' ? get(xd.m.get(a[0].slice(1))) : null;
          if (x instanceof Stream && x.d.m.get('Subtype') === '/Form' && g.fa > 0.05) { const f = nums(x.d.m.get('Matrix')); await draw(await body(x), x.d.m.get('Resources') ?? res, f.length === 6 ? mul(f as Mat, g.m) : g.m, page, depth + 1); }
          break;
        }
      }
      a = [];
    }
  }
}
