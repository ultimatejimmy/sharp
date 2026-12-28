// Reads sheet music from a PDF that holds real shapes (flat.io, MuseScore and most
// notation apps), as opposed to a scan. It goes from positions on the page to music:
// staves, measures, chords, lengths, and then who starts when.
import { DYNS, PPQ, measureLen, uid, type ClefChange, type Dyn, type KeySig, type LineKind, type Mark, type Sign, type SignKind, type Tempo, type TimeSig } from '../model';
import { keyAlter } from '../notate';
import { assemble, isATempo, jumpFrom, lineFrom, written, type Imported, type Mark0, type Span0 } from './assemble';
import { BY_CODE, recognise } from './glyphs';
import { solve, type Slot } from './timing';
import { list, timeFor, type Loose } from './tidy';
import type { Page, Shape } from './pdf';

interface Glyph { name: string; x0: number; x1: number; y: number; cy: number; s: number; color?: string }
interface Text { s: string; x0: number; x1: number; y: number; size: number }
interface HLine { y: number; x0: number; x1: number }
interface VLine { x: number; y0: number; y1: number; w: number }
interface Beam { x0: number; x1: number; ya: number; yb: number }
interface Slant { x0: number; y0: number; x1: number; y1: number }
/** dip: how far its middle hangs below its ends (negative when it arches over them). */
interface Arc { lx: number; ly: number; rx: number; ry: number; dip: number }
interface Staff { top: number; x0: number; x1: number; gap: number }
interface Bar { x0: number; x1: number; lines: VLine[] }
interface Head { g: Glyph; dia: number; acc: number | null; tie: boolean; from?: Head; chord: Chord; alter: number }
interface Chord extends Slot { heads: Head[]; staff: number; x0: number; x1: number; top: number; bottom: number; up: boolean | null; marks: Set<string>; id: string; sys: number; m: number; at: number; grace: { heads: Head[]; slash: boolean }[]; beams: Beam[]; shift: number }
interface Sys { staves: Staff[]; bars: Bar[]; heads: Head[]; chords: Chord[]; page: number; first: number; arcs: Arc[]; measures: { m: number; x0: number; x1: number; map: [number, number][]; len: number }[] }

/** Diatonic step numbers count white keys from C0. */
const LETTERS = 'CDEFGAB', WHITE = [0, 2, 4, 5, 7, 9, 11];
const SHARPS = [3, 0, 4, 1, 5, 2, 6], FLATS = [6, 2, 5, 1, 4, 0, 3];
const ALTER: Record<string, number> = { sharp: 1, flat: -1, natural: 0, dsharp: 2, dflat: -2 };
const CLEF: Record<string, number> = { clefG: 32, clefG8va: 39, clefG8vb: 25, clefF: 24, clefF8va: 31, clefF8vb: 17, clefC: 28 };
const SYMBOL = new Set(['accent', 'staccato', 'tenuto', 'staccatissimo', 'marcato', 'portato', 'accent+staccato', 'accent+tenuto', 'fermata', 'trill', 'mordent', 'lowerMordent', 'turn']);
const LOUD: Record<string, Dyn> = { pppp: 'ppp', ffff: 'fff', sf: 'sfz', fz: 'sfz', sffz: 'sfz', rfz: 'sfz', rf: 'sfz' };
const mod7 = (d: number) => ((d % 7) + 7) % 7;
const median = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1];

export class NotVector extends Error {}

/** Join characters into words and lines of text. */
function readText(page: Page, sp: number): { texts: Text[]; glyphs: Glyph[] } {
  const texts: Text[] = [], glyphs: Glyph[] = [];
  let run: (Text & { font: string }) | null = null;
  for (const c of page.chars) {
    const n = c.c.charCodeAt(0);
    if (n >= 0xe000 && n < 0xf800) {
      const s = c.size / 4 / sp, name = BY_CODE.get(n);
      glyphs.push({ name: name ?? '?' + n.toString(16), x0: c.x, x1: c.x + (c.w || sp), y: c.y, cy: c.y, s, color: c.color });
      continue;
    }
    const t = c.c.replace(/[\s\u00a0]/g, ' ').replace('\ufffd', '');
    if (run && run.font === c.font && Math.abs(run.size - c.size) < 0.1 && Math.abs(run.y - c.y) < c.size * 0.1 && c.x > run.x1 - c.size * 0.5 && c.x < run.x1 + c.size * 0.9) {
      run.s += (c.x > run.x1 + c.size * 0.2 && !run.s.endsWith(' ') && t !== ' ' ? ' ' : '') + t; run.x1 = Math.max(run.x1, c.x + c.w);
    } else { run = { s: t, x0: c.x, x1: c.x + c.w, y: c.y, size: c.size, font: c.font }; texts.push(run); }
  }
  for (const t of texts) t.s = t.s.trim();
  return { texts: texts.filter((t) => t.s), glyphs };
}

/** The five-line staves on a page. Everything else is measured from them. */
function findStaves(shapes: Shape[]): { staves: Staff[]; sp: number } {
  const hs: HLine[] = [];
  for (const s of shapes) if (s.y1 - s.y0 < Math.max(0.6, (s.x1 - s.x0) * 0.002) && s.x1 - s.x0 > 4) hs.push({ y: (s.y0 + s.y1) / 2, x0: s.x0, x1: s.x1 });
  hs.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const rows: HLine[] = [];
  for (const h of hs) {
    const r = rows.findLast((q) => Math.abs(q.y - h.y) < 0.25 && h.x0 <= q.x1 + 1.5 && h.x1 >= q.x0 - 1.5);
    if (r) { r.x0 = Math.min(r.x0, h.x0); r.x1 = Math.max(r.x1, h.x1); } else rows.push({ ...h });
  }
  const long = rows.filter((r) => r.x1 - r.x0 > 50).sort((a, b) => a.y - b.y), staves: Staff[] = [], gaps: number[] = [];
  for (let i = 0; i < long.length; i++) {
    const like = long.filter((r) => r.y >= long[i].y && r.y < long[i].y + 70 && Math.abs(r.x0 - long[i].x0) < 3 && Math.abs(r.x1 - long[i].x1) < 3).slice(0, 5);
    if (like.length < 5) continue;
    const d = (like[4].y - like[0].y) / 4;
    if (d < 1.5 || like.some((r, k) => Math.abs(r.y - like[0].y - k * d) > d * 0.08)) continue;
    staves.push({ top: like[0].y, x0: like[0].x0, x1: like[0].x1, gap: d }); gaps.push(d);
    for (const r of like) if (r !== long[i]) long.splice(long.indexOf(r), 1);
  }
  return { staves, sp: gaps.length ? median(gaps) : 0 };
}

export function fromPages(pages: Page[], name = ''): Imported {
  const systems: Sys[] = [], odd = new Set<number>(), strange = new Set<number>(), notes: string[] = [];
  let title = '', composer = '', sp = 0, time = { num: 4, den: 4 }, fifths = 0, clef: number[] = [], m = 0, base = 0, dropped = 0, uses: number[] | null = null, extra = false, shown: number | null = null;
  const miscount: number[] = [];
  const clefAt: number[] = [];
  const times: TimeSig[] = [], keys: KeySig[] = [], tempos: Tempo[] = [], signs: Sign[] = [], own: number[] = [], clefs: ClefChange[] = [];
  let oddClef = false;
  const dyns: (Mark0 & { dyn: Dyn })[] = [], spans: (Span0 & { row: number })[] = [], aTempos: Mark0[] = [], slurs: { a: string; b: string }[] = [];
  const open = new Map<string, Span0 & { row: number }>(), looseSlur = new Map<number, Chord>();
  /** Which of Sharp's hands a staff on the page belongs to. */
  const hand = (row: number): 0 | 1 => { const i = uses!.indexOf(row); return i <= 0 ? 0 : 1; };

  pages.forEach((page, pi) => {
    const found = findStaves(page.shapes); if (!found.staves.length) return;
    sp = found.sp;
    const { texts, glyphs } = readText(page, sp), hs: HLine[] = [], vs: VLine[] = [], beams: Beam[] = [], slants: Slant[] = [], arcs: Arc[] = [], braces: { y0: number; y1: number; x: number }[] = [], unknown: { x: number; y: number }[] = [];
    const isStaff = (y: number, x0: number, x1: number) => found.staves.some((s) => { const k = (y - s.top) / s.gap; return k > -0.1 && k < 4.1 && Math.abs(k - Math.round(k)) < 0.06 && x0 >= s.x0 - 2 && x1 <= s.x1 + 2 && x1 - x0 > sp * 2.6; });
    for (const s of page.shapes) {
      const w = s.x1 - s.x0, h = s.y1 - s.y0;
      if (s.fill) {
        const r = recognise((s.x0 - s.ox) / sp, (s.oy - s.y1) / sp, (s.x1 - s.ox) / sp, (s.oy - s.y0) / sp, s.area / sp / sp, s.curves > 0);
        if (r) { glyphs.push({ name: r.name, x0: s.x0, x1: s.x1, y: s.oy, cy: (s.y0 + s.y1) / 2, s: r.scale, color: s.color }); continue; }
      }
      if (s.fill && s.curves && s.subs === 1 && w > sp * 0.25 && w < sp * 0.65 && Math.abs(w - h) < w * 0.1 && Math.abs(s.area / (w * h) - 0.785) < 0.05) { glyphs.push({ name: 'dot', x0: s.x0, x1: s.x1, y: (s.y0 + s.y1) / 2, cy: (s.y0 + s.y1) / 2, s: 1, color: s.color }); continue; }
      if (h < Math.max(0.3, 0.3 * (s.fill ? sp : 0)) && w > sp * 0.5) { if (!isStaff((s.y0 + s.y1) / 2, s.x0, s.x1)) hs.push({ y: (s.y0 + s.y1) / 2, x0: s.x0, x1: s.x1 }); continue; }
      if (w < (s.fill ? 0.8 : 0.1) * sp && h > sp * 1.2 && !s.curves) { vs.push({ x: (s.x0 + s.x1) / 2, y0: s.y0, y1: s.y1, w: s.fill ? w : s.w }); continue; }
      if (s.fill && !s.curves && w > sp * 0.7 && h < sp * 12) {
        const side = (x: number) => { const ys: number[] = []; for (let i = 0; i < s.pts.length; i += 2) if (Math.abs(s.pts[i] - x) < sp * 0.2) ys.push(s.pts[i + 1]); return [Math.min(...ys), Math.max(...ys)]; };
        const a = side(s.x0), b = side(s.x1);
        if ([a, b].every(([p, q]) => q - p > sp * 0.2 && q - p < sp * 0.9)) { beams.push({ x0: s.x0, x1: s.x1, ya: (a[0] + a[1]) / 2, yb: (b[0] + b[1]) / 2 }); continue; }
      }
      if (h > sp * 9 && w < sp * 3 && s.curves) { braces.push({ y0: s.y0, y1: s.y1, x: s.x0 }); continue; }
      if (s.fill && s.curves && s.curves <= 6 && s.subs === 1 && w > sp * 0.4 && s.area < w * sp * 0.45) {
        let l = 0, q = 0; for (let i = 0; i < s.pts.length; i += 2) { if (s.pts[i] < s.pts[l]) l = i; if (s.pts[i] > s.pts[q]) q = i; }
        { let y = 0; for (let i = 1; i < s.pts.length; i += 2) y += s.pts[i]; arcs.push({ lx: s.pts[l], ly: s.pts[l + 1], rx: s.pts[q], ry: s.pts[q + 1], dip: y / (s.pts.length / 2) - (s.pts[l + 1] + s.pts[q + 1]) / 2 }); } continue;
      }
      if (!s.fill && s.pts.length === 4) { const [a, b, c, d] = s.pts; slants.push(a < c ? { x0: a, y0: b, x1: c, y1: d } : { x0: c, y0: d, x1: a, y1: b }); continue; }
      if (!s.fill && !s.curves && s.pts.length > 4) { for (let i = 0; i + 3 < s.pts.length; i += 2) { const [a, b, c, d] = s.pts.slice(i, i + 4); if (Math.abs(c - a) > sp) (Math.abs(d - b) < 0.3 ? hs.push({ y: b, x0: Math.min(a, c), x1: Math.max(a, c) }) : slants.push(a < c ? { x0: a, y0: b, x1: c, y1: d } : { x0: c, y0: d, x1: a, y1: b })); } continue; }
      if (s.fill && w > sp * 0.3 && h > sp * 0.3) unknown.push({ x: (s.x0 + s.x1) / 2, y: (s.y0 + s.y1) / 2 });
    }
    for (const g of glyphs) if (g.name === '?e000') braces.push({ y0: g.y - 4 * sp * g.s, y1: g.y, x: g.x0 });

    // Staves joined by a long vertical line are played together.
    const stafs = found.staves, sys: Staff[][] = [];
    for (const s of stafs) {
      const last = sys.at(-1);
      if (last && vs.some((v) => v.y0 < last.at(-1)!.top + s.gap * 4.3 && v.y1 > s.top - s.gap * 0.3 && Math.abs(v.y1 - v.y0) > s.gap * 8 && v.x >= s.x0 - s.gap && v.x <= s.x1 + s.gap && v.y0 <= last[0].top + s.gap * 4 && [...last, s].some((q) => Math.abs(v.y0 - q.top) < s.gap * 0.4))) last.push(s); else sys.push([s]);
    }
    if (!title && !systems.length) {
      const above = texts.filter((t) => t.y < stafs[0].top && !/^\d+$/.test(t.s) && !/free version of flat|musescore\.com|copyright/i.test(t.s));
      const big = [...above].sort((a, b) => b.size - a.size)[0];
      if (big && big.size > sp * 2.4) {
        title = above.filter((t) => Math.abs(t.size - big.size) < 0.2).map((t) => t.s).join(' ');
        composer = above.filter((t) => t.size < big.size * 0.8 && t.x1 > stafs[0].x1 - sp * 2 && t.x0 > page.width * 0.4 && !/[=♩]/.test(t.s)).sort((a, b) => a.y - b.y).map((t) => t.s).join(', ');
      }
    }
    // Where a note sits decides its staff, but far from any only the little extra lines tell.
    const homes = glyphs.filter((g) => g.name.startsWith('head')).map((g) => {
      const x = (g.x0 + g.x1) / 2; let home = { g, sys: 0, staff: 0 }, score = -1e9;
      sys.forEach((staves, si) => staves.forEach((s, i) => {
        const p = (g.y - s.top) / s.gap, out = p < 0 ? -p : p > 4 ? p - 4 : 0, need = Math.floor(out + 0.1);
        if (out > 14) return;
        let have = 0;
        for (let k = 1; k <= need; k++) { const y = p < 0 ? s.top - k * s.gap : s.top + (4 + k) * s.gap; if (hs.some((l) => Math.abs(l.y - y) < s.gap * 0.15 && l.x0 < x && l.x1 > x && l.x1 - l.x0 < s.gap * 5)) have++; }
        const q = (need ? (have / need) * 4 - 4 : out < 0.6 ? 1 : 0) - out * 0.02 - Math.abs(p * 2 - Math.round(p * 2)) * 2;
        if (q > score) { score = q; home = { g, sys: si, staff: i }; }
      }));
      return home;
    });
    // Between two lines of music, the border runs halfway between their nearest notes.
    const whichSys = (x: number, y: number) => {
      let i = 0;
      while (i + 1 < sys.length) {
        const near = (k: number) => homes.filter((h) => h.sys === k && Math.abs((h.g.x0 + h.g.x1) / 2 - x) < sp * 3.5).map((h) => h.g.y);
        const low = Math.max(sys[i].at(-1)!.top + 4 * sp, ...near(i)), high = Math.min(sys[i + 1][0].top, ...near(i + 1));
        if (y <= (low < high ? (low + high) / 2 : (sys[i].at(-1)!.top + 4 * sp + sys[i + 1][0].top) / 2)) break;
        i++;
      }
      return i;
    };
    const cache = new Map<object, number>(), sysOf = (o: object, x: number, y: number) => { let v = cache.get(o); if (v === undefined) cache.set(o, (v = whichSys(x, y))); return v; };
    // A curve belongs to the notes its ends point at, however far below the staff they are.
    const arcSys = (a: Arc) => {
      let v = cache.get(a); if (v !== undefined) return v;
      let least = sp * 3; v = -1;
      for (const h of homes) for (const [x, y] of [[a.lx, a.ly], [a.rx, a.ry]]) { const d = Math.hypot((h.g.x0 + h.g.x1) / 2 - x, h.g.y - y); if (d < least) { least = d; v = h.sys; } }
      if (v < 0) v = whichSys((a.lx + a.rx) / 2, (a.ly + a.ry) / 2);
      cache.set(a, v); return v;
    };
    sys.forEach((staves, si) => readSystem(staves, si));

    function readSystem(staves: Staff[], si: number) {
      const shrunk = found.sp / staves[0].gap; sp = staves[0].gap; // some apps shrink a crowded line
      const top = staves[0].top, foot = staves.at(-1)!.top + 4 * sp, x0 = staves[0].x0, x1 = Math.max(...staves.map((s) => s.x1));
      const mine = <T extends { y: number; x0: number; x1: number }>(l: T[]) => l.filter((q) => sysOf(q, (q.x0 + q.x1) / 2, 'cy' in q ? (q as unknown as Glyph).cy : q.y) === si);
      const gs = mine(glyphs); for (const g of gs) g.s *= shrunk;
      const S: Sys = { staves, bars: [], heads: [], chords: [], page: pi, first: m, arcs: arcs.filter((a) => arcSys(a) === si), measures: [] };
      // Loudness is written under its staff, even when the next line is closer.
      const under = (y: number, usual: boolean) => { const i = sys.findLastIndex((q) => y > q.at(-1)!.top + 4 * sp); return i >= 0 && (i + 1 >= sys.length || y < sys[i + 1][0].top - sp * 0.5) ? i === si : usual; };
      const row = systems.length; systems.push(S);
      if (!uses) {
        // Three staves are two hands and pedals (organ), unless a brace says which two are the piano.
        const br = braces.filter((b) => b.y1 > top && b.y0 < foot).map((b) => staves.flatMap((s, i) => (s.top + 2 * sp > b.y0 && s.top + 2 * sp < b.y1 ? [i] : []))).filter((l) => l.length > 1).sort((a, b) => b.length - a.length)[0];
        uses = br ?? staves.map((_, i) => i).slice(0, 3); uses = uses.slice(0, 3); extra = staves.length > uses.length;
      }

      const heads = homes.filter((h) => h.sys === si).map((h) => h.g), ledgers = mine(hs).filter((h) => h.x1 - h.x0 < sp * 5);
      const placed: Head[] = homes.filter((h) => h.sys === si).map((h) => ({ g: h.g, dia: 0, acc: null, tie: false, alter: 0, chord: null as never, staff: h.staff }) as Head & { staff: number });
      const staffOf = (h: Head) => (h as Head & { staff: number }).staff;

      // Bar lines cross every staff from top to bottom.
      const cover = vs.filter((v) => v.y1 > top && v.y0 < foot).sort((a, b) => a.x - b.x), groups: VLine[][] = [];
      for (const v of cover) { const q = groups.at(-1); if (q && v.x - q.at(-1)!.x < sp * 0.12) q.push(v); else groups.push([v]); }
      const touches = (v: VLine) => placed.some((h) => h.g.y > v.y0 - sp && h.g.y < v.y1 + sp && (Math.abs(h.g.x0 - v.x) < sp * 0.25 || Math.abs(h.g.x1 - v.x) < sp * 0.25));
      const ends = staves.flatMap((s) => [s.top, s.top + 4 * sp]), onEnd = (y: number) => ends.some((e) => Math.abs(e - y) < sp * 0.3);
      // One line from top to bottom, or pieces that meet exactly at the edge of a staff.
      const spans1 = (q: VLine[]) => { let y = top; for (const v of q.filter((v) => onEnd(v.y0) && onEnd(v.y1)).sort((a, b) => a.y0 - b.y0)) if (v.y0 < y + sp * 0.3) y = Math.max(y, v.y1); return y > foot - sp * 0.4; };
      const full = groups.filter((q) => (staves.length > 1 && spans1(q)) ||
        // ...or stop and start again at each staff. Stems can line up like that, but they touch notes.
        staves.every((s) => q.some((v) => Math.abs(v.y0 - s.top) < sp * 0.2 && Math.abs(v.y1 - s.top - 4 * sp) < sp * 0.2 && !touches(v))));
      const barLines = new Set(full.flat());
      for (const q of full) { const v = { ...q[0], w: Math.max(...q.map((z) => z.w)) }, b = S.bars.at(-1); if (b && v.x - b.x1 < sp * 1.3) { b.lines.push(v); b.x1 = v.x; } else S.bars.push({ x0: v.x, x1: v.x, lines: [v] }); }

      // ------------------------------------------------------------ chords ---
      const stems = vs.filter((v) => !barLines.has(v) && v.w < sp * 0.35), chords: Chord[] = [], used = new Set<Head>();
      const blank = (hsx: Head[], staff: number): Chord => { const c: Chord = { heads: hsx, staff, x: 0, x0: Math.min(...hsx.map((h) => h.g.x0)), x1: Math.max(...hsx.map((h) => h.g.x1)), top: Math.min(...hsx.map((h) => h.g.y)), bottom: Math.max(...hsx.map((h) => h.g.y)), up: null, dur: 0, rest: false, y: 0, marks: new Set(), id: uid(), sys: row, m: 0, at: 0, t: 0, voice: 0, grace: [], beams: [], shift: 0, dots: 0 }; c.y = (c.top + c.bottom) / 2; return c; };
      const width = heads.length ? median(heads.map((h) => (h.x1 - h.x0) / h.s)) : sp;
      const small = (h: Head) => h.g.s < 0.82;
      const graces: { c: Chord; slash: boolean }[] = [];
      for (const v of stems) {
        const on = placed.filter((h) => h.g.name !== 'headWhole' && (Math.abs(h.g.x0 - v.x) < sp * 0.22 || Math.abs(h.g.x1 - v.x) < sp * 0.22) && h.g.y > v.y0 - sp * 0.45 && h.g.y < v.y1 + sp * 0.45);
        for (const staff of new Set(on.map(staffOf))) {
          // Two voices on one note print the same head twice; each stem gets one.
          const here = on.filter((h) => staffOf(h) === staff).sort((a, b) => +used.has(a) - +used.has(b)), mineH = here.filter((h, i) => !here.slice(0, i).some((q) => Math.abs(q.g.y - h.g.y) < sp * 0.1 && Math.abs(q.g.x0 - h.g.x0) < sp * 0.15)), ys = mineH.map((h) => h.g.y), a = Math.min(...ys), b = Math.max(...ys), up = a - v.y0 > v.y1 - b;
          const c = blank(mineH.map((h) => (used.has(h) ? { ...h } : h)), staff);
          for (const h of c.heads) h.chord = c; for (const h of mineH) used.add(h);
          c.up = up; c.x = up ? v.x - width * mineH[0].g.s : v.x; c.top = Math.min(a, v.y0); c.bottom = Math.max(b, v.y1);
          const tip = up ? v.y0 : v.y1;
          c.beams = beams.filter((q) => { if (q.x0 - sp * 0.2 > v.x || q.x1 + sp * 0.2 < v.x) return false; const y = q.ya + ((q.yb - q.ya) * (v.x - q.x0)) / Math.max(0.01, q.x1 - q.x0); return y > v.y0 - sp * 0.45 && y < v.y1 + sp * 0.45 && Math.abs(y - tip) < sp * 4 && (up ? y < a + sp * 0.2 : y > b - sp * 0.2); });
          const flag = gs.filter((g) => g.name.startsWith('flag') && Math.abs(g.x0 - v.x) < sp * 0.35 && Math.abs(g.y - tip) < sp * 1.5).reduce((n, g) => Math.max(n, +g.name[4]), 0);
          c.dur = mineH[0].g.name === 'headHalf' ? 960 : 480 / 2 ** Math.max(c.beams.length, flag);
          if (small(mineH[0])) graces.push({ c, slash: gs.some((g) => g.name === 'graceSlash' && Math.abs(g.x0 - v.x) < sp * 2) || slants.some((q) => q.x1 - q.x0 < sp * 3 && q.x0 < v.x && q.x1 > v.x && Math.min(q.y0, q.y1) > v.y0 - sp && Math.max(q.y0, q.y1) < v.y1 + sp) }); else chords.push(c);
        }
      }
      for (const h of placed) {
        if (used.has(h)) continue; used.add(h);
        const mates = placed.filter((q) => q === h || (!used.has(q) && staffOf(q) === staffOf(h) && q.g.name === h.g.name && Math.abs(q.g.x0 - h.g.x0) < width * 1.15 * 1.05));
        for (const q of mates) used.add(q);
        const c = blank(mates, staffOf(h)); for (const q of mates) q.chord = c;
        c.x = median(mates.map((q) => q.g.x0)); c.dur = h.g.name === 'headWhole' ? 1920 : h.g.name === 'headHalf' ? 960 : 480;
        if (small(h)) graces.push({ c, slash: false }); else chords.push(c);
      }
      const nearStaff = (y: number) => staves.reduce((b, s, i) => (Math.abs(y - s.top - 2 * sp) < Math.abs(y - staves[b].top - 2 * sp) ? i : b), 0);
      const above = (y: number) => staves.reduce((b, s, i) => (y > s.top + 2 * sp ? i : b), 0);
      for (const g of gs) if (g.name.startsWith('rest')) {
        const c = blank([], nearStaff(g.cy)); Object.assign(c, { x: g.x0, x0: g.x0, x1: g.x1, top: g.cy - sp, bottom: g.cy + sp, y: g.cy, dur: +g.name.slice(4), rest: true }); chords.push(c);
      }
      S.chords = chords; S.heads = chords.flatMap((c) => c.heads);

      // Dots after notes make them longer; dots beside a bar line mean repeat.
      const dots = gs.filter((g) => g.name === 'dot' || g.name === 'repeatDot' || (g.name === 'staccato' && g.s > 1.12)).filter((g, i, l) => !l.slice(0, i).some((q) => Math.abs(q.x0 - g.x0) + Math.abs(q.cy - g.cy) < sp * 0.15)), taken = new Set<Glyph>();
      const pos = (g: Glyph, s: Staff) => ((g.cy - s.top) / sp) * 2;
      for (const b of S.bars) for (const right of [true, false]) {
        const near = dots.filter((g) => (right ? g.x0 - b.x1 > 0 && g.x0 - b.x1 < sp * 1.4 : b.x0 - g.x1 > 0 && b.x0 - g.x1 < sp * 1.4));
        if (staves.every((s) => [3, 5].every((k) => near.some((g) => Math.abs(pos(g, s) - k) < 0.35)))) { for (const g of near) taken.add(g); (b as Bar & { open?: boolean; close?: boolean })[right ? 'open' : 'close'] = true; }
      }
      for (const b of S.bars) for (const g of gs) if (g.name === 'repeatDots') { if (g.x0 > b.x1 && g.x0 - b.x1 < sp * 1.6) (b as { open?: boolean }).open = true; else if (g.x1 < b.x0 + sp * 0.3 && b.x0 - g.x1 < sp * 1.6) (b as { close?: boolean }).close = true; }
      const spots = new Map<Chord, Map<number, number>>(), orphans: Glyph[] = [];
      for (const g of dots) {
        if (taken.has(g)) continue;
        const gx = (g.x0 + g.x1) / 2, over = chords.find((c) => !c.rest && c.heads.some((h) => Math.abs((h.g.x0 + h.g.x1) / 2 - gx) < sp * 0.35) && c.heads.every((h) => Math.abs(h.g.y - g.cy) > sp * 0.6) && Math.min(...c.heads.map((h) => Math.abs(h.g.y - g.cy))) < sp * 6);
        let best: Chord | null = null, least = sp * 4.2;
        for (const c of chords) {
          const rowsY = c.rest ? [c.y] : c.heads.map((h) => h.g.y), dy = Math.min(...rowsY.map((y) => Math.abs(y - g.cy)));
          const edge = c.rest ? c.x1 : Math.max(...c.heads.filter((h) => Math.abs(h.g.y - g.cy) < sp * 1.1).map((h) => h.g.x1), c.x0), dx = g.x0 - edge;
          if (dy > (c.rest ? sp * 1.4 : sp * 0.75) || dx < -sp * 0.1) continue;
          if (over && dx > sp * 0.8) continue;
          const low = c.rest || c.heads.some((h) => Math.abs(h.g.y - g.cy) === dy && g.cy < h.g.y + sp * 0.25) ? 0 : sp * 0.3;
          if (dx + low + dy * 0.5 < least) { least = dx + low + dy * 0.5; best = c; }
        }
        if (!best && over) over.marks.add('staccato'); else if (!best) orphans.push(g);
        if (best) { const r = spots.get(best) ?? new Map<number, number>(), k = Math.round(g.cy / sp * 2); r.set(k, (r.get(k) ?? 0) + 1); spots.set(best, r); }
      }
      for (const [c, r] of spots) { const n = Math.min(3, Math.max(...r.values())); c.dots = n; c.dur *= 2 - 1 / 2 ** n; }
      for (const { c, slash } of graces) {
        const to = chords.filter((q) => !q.rest && q.staff === c.staff && q.x > c.x).sort((a, b) => a.x - b.x)[0];
        if (to) to.grace.push({ heads: c.heads, slash });
      }

      // Tuplet numbers, whether drawn or typed, sit over a beam or inside a bracket.
      const nums = [...gs.filter((g) => g.name.startsWith('tuplet')).map((g) => ({ n: +g.name[6], x: (g.x0 + g.x1) / 2, y: g.cy })),
        ...mine(texts).filter((t) => /^[2-9]$/.test(t.s) && t.x0 > x0 + sp * 6 && t.size < sp * 3.4).map((t) => ({ n: +t.s, x: (t.x0 + t.x1) / 2, y: t.y - t.size * 0.35 }))];
      const NORMAL: Record<number, number> = { 2: 3, 3: 2, 4: 3, 5: 4, 6: 4, 7: 4, 9: 8 };
      const UNITS = new Set([15, 30, 60, 120, 240, 480, 960]);
      for (const n of nums) {
        if (!NORMAL[n.n]) continue;
        const sides = mine(hs).filter((h) => Math.abs(h.y - n.y) < sp * 0.8 && h.x1 - h.x0 > sp * 0.4 && !ledgers.some((l) => l === h && placed.some((q) => q.g.x0 < l.x1 && q.g.x1 > l.x0 && Math.abs(q.g.y - l.y) < sp)));
        const l = sides.filter((h) => h.x1 <= n.x + sp * 0.2 && n.x - h.x1 < sp * 2).sort((a, b) => a.x0 - b.x0)[0], r = sides.filter((h) => h.x0 >= n.x - sp * 0.2 && h.x0 - n.x < sp * 2).sort((a, b) => b.x1 - a.x1)[0];
        // Take the run of notes centered on the number whose lengths really make that tuplet.
        let group: Chord[] = [], least = Infinity;
        for (let staff = 0; staff < staves.length; staff++) for (const lane of [null, true, false]) {
          const row = chords.filter((c) => !c.tuplet && c.staff === staff && (lane === null || c.up === lane || c.rest)).sort((a, b) => a.x - b.x);
          for (let a = 0; a < row.length; a++) {
            if (l && row[a].x1 < l.x0 - sp * 0.9) continue;
            let sum = 0;
            for (let z = a; z < row.length && z - a < n.n * 4; z++) {
              const w = row.slice(a, z + 1), end = row[z]; sum += end.dur;
              if (z > a && end.x - row[z - 1].x < sp * 0.6) break; // that would be another voice
              if (l && r && (row[a].x0 > l.x0 + sp * 2.5 || end.x0 > r.x1 + sp * 0.9 || end.x1 < r.x1 - sp * 2.5)) continue;
              if (z === a || !UNITS.has(Math.round((sum / n.n) * 100) / 100) || w.some((c) => S.bars.some((b) => b.x0 > row[a].x && b.x0 < c.x))) continue;
              const off = Math.abs((l && r ? (l.x0 + r.x1) / 2 : n.x) - (row[a].x0 + end.x1) / 2), far = Math.min(...w.map((c) => Math.min(Math.abs(c.top - n.y), Math.abs(c.bottom - n.y))));
              if (off > sp * (l && r ? 3 : 1.7) || far > sp * 7) continue;
              // Without a bracket, the number stands for everything under one beam.
              const beamed = beams.some((b) => w.some((c) => c.beams.includes(b)) && w.every((c) => c.rest || c.beams.includes(b)) && !row.some((c) => c.beams.includes(b) && !w.includes(c)));
              const score = off + far * 0.4 + (beamed || (l && r) ? 0 : sp * 1.5) + (w.length === n.n ? 0 : sp * 0.5) + (lane === null ? sp * 0.1 : 0);
              if (score < least) { least = score; group = w; }
            }
          }
        }
        for (const c of group) { c.tuplet = n.n; c.dur = (c.dur * NORMAL[n.n]) / n.n; }
      }

      // ---------------------------------------------------------- measures ---
      const edges: { x0: number; x1: number; right: Bar | null; left: Bar | null }[] = [];
      let left: Bar | null = null, at = x0 - sp;
      for (const b of S.bars) {
        const has = chords.some((c) => c.x > at && c.x < b.x0);
        if (has) { edges.push({ x0: at, x1: b.x0, right: b, left }); }
        else if (left && (b as { open?: boolean }).open) (left as { open?: boolean }).open = true;
        if (has || !left || !S.measures.length) left = b; at = b.x1;
      }
      if (chords.some((c) => c.x > at)) edges.push({ x0: at, x1, right: null, left });

      const clefGlyphs = gs.filter((g) => CLEF[g.name] !== undefined).sort((a, b) => a.x0 - b.x0);
      const accs = gs.filter((g) => ALTER[g.name] !== undefined);
      const setClef = (g: Glyph) => { const s = nearStaff(g.y); clef[s] = CLEF[g.name]; clefAt[s] = g.y - staves[s].top; };
      /** Three staves share two, so the lower pair stays in bass clef. */
      const keepClef = (g: Glyph, t: number) => {
        const s = nearStaff(g.y), row = uses!.indexOf(s); if (row < 0) return;
        const kind = /^clef[GF]/.test(g.name) ? (g.name[4] === 'G' ? 'treble' : 'bass') : null;
        if (kind && (row === 0 || uses!.length < 3)) clefs.push({ t, staff: hand(s), clef: kind });
        if (g.name.length > 5 || !kind || (row > 0 && uses!.length > 2 && kind === 'treble')) oddClef = true;
      };
      const dia = (s: number, y: number) => (clef[s] ?? (s ? 24 : 32)) - Math.round(((y - staves[s].top - (clefAt[s] ?? (s ? sp : 3 * sp))) / sp) * 2);

      // Most apps print the measure number at the start of each line, which checks our count.
      const num = mine(texts).filter((t) => /^\d+$/.test(t.s) && t.x0 < x0 + sp * 3 && t.y < top && t.y > top - sp * 7).sort((a, b) => b.y - a.y)[0];
      if (num && edges.length && m) { const n = +num.s; if (shown === null) shown = n - m; else if (n - m !== shown) { miscount.push(m); shown = n - m; } }
      edges.forEach((e, ei) => {
        const inside = (x: number) => x > e.x0 - 0.01 && x < e.x1, cs = chords.filter((c) => inside(c.x)).sort((a, b) => a.x - b.x), start = Math.min(...cs.filter((c) => c.dur !== 1920 || !c.rest).map((c) => c.x0), ...(cs.length ? [] : [e.x1]), e.x1);
        // Clefs, notes and accidentals in reading order.
        const events: { x: number; f: () => void }[] = [];
        for (const g of clefGlyphs) if (inside(g.x0)) events.push({ x: g.x0, f: () => setClef(g) });
        const headsHere = cs.flatMap((c) => [...c.grace.flatMap((q) => q.heads), ...c.heads]);
        for (const h of headsHere) events.push({ x: h.g.x0 + 0.01, f: () => { h.dia = dia(staffFor(h), h.g.y); } });
        const staffFor = (h: Head) => staffOf(h);

        const sigStart = gs.filter((g) => /^time/.test(g.name) && inside(g.x0) && g.x0 < start), before = Math.min(start, ...sigStart.map((g) => g.x0));
        // Which accidentals belong to a note, and which are the key signature?
        const mineTo = new Map<Glyph, Head>();
        const here = accs.filter((a) => inside(a.x0)).sort((a, b) => b.x0 - a.x0);
        for (const a of here) {
          const cand = headsHere.filter((h) => Math.abs(h.g.y - a.y) < sp * 0.25 && h.g.x0 > a.x1 - sp * 0.3 && h.acc === null).sort((p, q) => p.g.x0 - q.g.x0)[0];
          if (!cand) continue;
          // Right beside the note, or beside another accidental of the same chord.
          if (Math.min(cand.chord.x0, cand.g.x0) - a.x1 < sp * 0.85 || [...mineTo].some(([q, h]) => h.chord === cand.chord && q.x0 - a.x1 < sp * 0.45 && q.x0 > a.x0 - sp * 0.2)) mineTo.set(a, cand);
        }
        const keyRuns = staves.map((s, i) => {
          const c0 = clefGlyphs.filter((g) => inside(g.x0) && nearStaff(g.y) === i && g.x0 < before).at(-1);
          const run = here.filter((a) => a.x0 < before && Math.abs(a.y - s.top - 2 * sp) < sp * 3.2 && nearStaff(a.y) === i && !mineTo.has(a)).sort((a, b) => a.x0 - b.x0);
          let n = 0, sign = 0, was = c0 ? c0.x1 : e.left ? e.left.x1 : x0, naturals = 0;
          const d0 = c0 ? CLEF[c0.name] - Math.round((c0.y - s.top) / sp * -2) : 0; void d0;
          for (const a of run) {
            if (a.x0 - was > sp * (n || naturals ? 1 : 3.5)) break;
            was = a.x1;
            if (a.name === 'natural') { naturals++; continue; }
            const step = mod7((c0 ? CLEF[c0.name] - Math.round(((a.y - c0.y) / sp) * 2) : dia(i, a.y))), q = ALTER[a.name];
            if ((sign && q !== sign) || (q > 0 ? SHARPS : FLATS)[n] !== step) break;
            sign = q; n++;
          }
          return n || naturals ? sign * n : null;
        });
        const first = ei === 0, votes = keyRuns.filter((k): k is number => k !== null);
        const agreed = votes.length === staves.length || votes.length * 2 > staves.length ? median([...votes]) : null;
        const next = agreed ?? (first && !votes.length && clefGlyphs.some((g) => inside(g.x0) && g.x0 < before) ? 0 : fifths);
        if (next !== fifths || !keys.length) { fifths = next; keys.push({ m, fifths }); }
        const digits = sigStart.filter((g) => nearStaff(g.cy) === 0);
        if (digits.length) {
          const mid = staves[0].top + 2 * sp, read = (l: Glyph[]) => +l.sort((a, b) => a.x0 - b.x0).map((g) => g.name[4]).join('');
          const [num, den] = [read(digits.filter((g) => /\d/.test(g.name) && g.cy < mid)), read(digits.filter((g) => /\d/.test(g.name) && g.cy > mid))];
          if (num && [1, 2, 4, 8, 16, 32].includes(den)) time = { num, den }; else if (digits.some((g) => g.name === 'timeC')) time = { num: 4, den: 4 }; else if (digits.some((g) => g.name === 'timeCut')) time = { num: 2, den: 2 };
        }
        for (const q of events.sort((a, b) => a.x - b.x)) q.f();
        for (const [a, h] of mineTo) h.acc = ALTER[a.name];

        // ------------------------------------------------------- timing ---
        const full = measureLen(time), byStaff = staves.map((_, i) => cs.filter((c) => c.staff === i));
        const r = solve(byStaff, full, sp, m === 0);
        let len = full, lead = 0, use = time;
        if (r.len < full && m === 0) lead = full - r.len;
        else if (r.len !== full) { const t = timeFor(r.len); if (t) { use = t; len = r.len; own.push(m); } else odd.add(m); }
        if (!r.sure) odd.add(m);
        dropped += r.lost;
        for (const c of cs) { c.m = m; c.at = base + lead + Math.round(c.t); }
        const map = [...new Map(cs.filter((c) => !(c.rest && c.dur >= 1920)).map((c) => [c.x, c.at])).entries()].sort((a, b) => a[0] - b[0]);
        for (const g of clefGlyphs) if (inside(g.x0)) {
          const next = cs.filter((c) => c.staff === nearStaff(g.y) && c.x0 > g.x0);
          keepClef(g, g.x0 < start ? base : next.length ? Math.min(...next.map((c) => c.at)) : base + len);
        }
        S.measures.push({ m, x0: e.x0, x1: e.x1, map, len });
        const prev = times.at(-1); if (!prev || prev.num !== use.num || prev.den !== use.den) times.push({ m, ...use });
        const lb = e.left as (Bar & { open?: boolean }) | null, rb = e.right as (Bar & { close?: boolean }) | null, sign = (kind: SignKind, q = m) => { if (!signs.some((z) => z.m === q && z.kind === kind)) signs.push({ m: q, kind }); };
        if (lb?.open || (first && S.bars.some((b) => (b as { open?: boolean }).open && b.x0 < start && b.x0 > e.x0))) sign('repeatStart');
        if (rb?.close) sign('repeatEnd'); else if (rb && rb.lines.length > 1) sign(rb.lines.some((v) => v.w > sp * 0.24) ? 'final' : 'double');
        for (const u of unknown) if (inside(u.x) && sysOf(u, u.x, u.y) === si && u.y > top - sp * 6 && u.y < foot + sp * 6) strange.add(m);
        // Nothing on the page may go missing without a word.
        for (const a of here) if (!mineTo.has(a) && a.x0 > before) strange.add(m);
        for (const g of orphans) if (inside(g.x0)) strange.add(m);
        for (const g of gs) if (/^\?/.test(g.name) && g.name !== '?e000' && inside(g.x0)) strange.add(m);
        for (const n of [{ name: 'segno' }, { name: 'coda' }] as const) if (gs.some((g) => g.name === n.name && inside(g.x0 + sp))) sign(n.name);
        base += len; m++;
      });
      if (!S.measures.length) return;

      // ------------------------------------ things hung on notes and moments ---
      const cx = (c: Chord) => (c.rest || !c.heads.length ? (c.x0 + c.x1) / 2 : c.x + width / 2);
      for (const g of gs) {
        if (!SYMBOL.has(g.name) || taken.has(g) || dots.includes(g)) continue;
        const gx = (g.x0 + g.x1) / 2, far = (c: Chord) => Math.max(0, c.top - g.cy, g.cy - c.bottom);
        const best = chords.filter((c) => !c.rest && (Math.abs(gx - cx(c)) < sp * 1.0 || (c.up !== null && Math.abs(gx - (c.up ? c.x + width : c.x)) < sp * 0.5)) && far(c) < sp * 7).sort((a, b) => far(a) + Math.abs(gx - cx(a)) - far(b) - Math.abs(gx - cx(b)))[0];
        if (best) for (const k of g.name.split('+')) best.marks.add(k);
      }
      const spot = (x: number): { me: Sys['measures'][0]; t: number } => {
        const me = S.measures.findLast((q) => q.x0 - sp * 1.5 <= x) ?? S.measures[0], near = [...me.map].sort((a, b) => Math.abs(a[0] - x) - Math.abs(b[0] - x))[0];
        return { me, t: near ? near[1] : base0(me) };
      };
      const base0 = (me: Sys['measures'][0]) => { let t = base; for (let i = S.measures.length - 1; i >= 0; i--) { t -= S.measures[i].len; if (S.measures[i] === me) break; } return t; };
      const after = (x: number) => { for (const me of S.measures) for (const [q, t] of me.map) if (q > x) return t; return base; }, onward = (x: number) => { for (const me of S.measures) for (const [q, t] of me.map) if (q >= x - sp * 1.2) return t; return base; };
      /** Where something drawn from x to end begins: usually the next note, but it may start just after the one it belongs to. */
      const begin = (x: number, end: number) => {
        let was: [number, number] | null = null;
        for (const me of S.measures) for (const q of me.map) { if (q[0] < x - sp * 1.2) { was = q; continue; } return was && (q[0] > end - sp || q[0] - x > x - was[0]) ? was[1] : q[1]; }
        return was ? was[1] : base;
      };
      const ok = (s: number) => uses!.includes(s);

      const loud = glyphs.filter((g) => g.name.startsWith('dyn:') && under(g.cy, gs.includes(g))).sort((a, b) => a.x0 - b.x0), words: { s: string; x: number; y: number; end: number }[] = [];
      for (const g of loud) { const w = words.at(-1), s = g.name.slice(4); if (w && Math.abs(w.y - g.y) < sp * 0.3 && g.x0 - w.end < sp * 0.6) { w.s += s; w.end = g.x1; } else words.push({ s, x: g.x0, y: g.y, end: g.x1 }); }
      for (const w of words) { const s = above(w.y), dyn = DYNS.includes(w.s as Dyn) ? (w.s as Dyn) : LOUD[w.s]; if (dyn && ok(s)) dyns.push({ t: spot(Math.min(w.x + sp, (w.x + w.end) / 2)).t, staff: hand(s), dyn }); }

      // Hairpins: two slanting lines that meet, or two halves of one across a line break.
      const wedges = slants.filter((l) => l.x1 - l.x0 > sp * 1.8 && Math.abs(l.y1 - l.y0) < (l.x1 - l.x0) * 0.35 && under((l.y0 + l.y1) / 2, sysOf(l, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2) === si)), paired = new Set<Slant>();
      for (const a of wedges) {
        if (paired.has(a)) continue;
        const b = wedges.find((q) => q !== a && !paired.has(q) && Math.abs(q.x0 - a.x0) < sp * 0.4 && Math.abs(q.x1 - a.x1) < sp * 0.4 && Math.abs(q.y0 - a.y0) < sp * 3 && Math.abs(q.y1 - a.y1) < sp * 3 && Math.sign(q.y1 - q.y0) !== Math.sign(a.y1 - a.y0));
        if (!b) continue; paired.add(a); paired.add(b);
        const kind: LineKind = Math.abs(a.y0 - b.y0) < Math.abs(a.y1 - b.y1) ? 'cresc' : 'dim', s = above((a.y0 + b.y0 + a.y1 + b.y1) / 4), k = kind + s, was = open.get(k); open.delete(k);
        if (!ok(s)) continue;
        const end = after(a.x1), before = spans.findLast((q) => q.kind === kind && q.staff === hand(s) && q.row === row && q.end! <= onward(a.x0) && Math.abs((q as unknown as { x: number }).x - a.x0) < sp * 1.5);
        let span: Span0 & { row: number };
        if (was && a.x0 < (S.measures[0].map[0]?.[0] ?? x0) + sp) { span = was; span.end = end; span.row = row; } else if (before) { span = before; span.end = end; } else { span = { kind, t: begin(a.x0, a.x1), staff: hand(s), end, row }; spans.push(span); }
        (span as unknown as { x: number }).x = a.x1;
        if (a.x1 > x1 - sp * 1.5) open.set(k, span);
      }

      // Pedal, octave lines, and words.
      let ped: number | null = null;
      for (const g of gs.filter((q) => q.name.startsWith('pedal')).sort((a, b) => a.x0 - b.x0)) {
        if (g.name === 'pedal') ped = onward(g.x0); else { const t = after(g.x0), o = open.get('pedal'); if (ped !== null) spans.push({ kind: 'pedal', t: ped, end: t, staff: 1, any: true, row }); else if (o) o.end = t; ped = null; open.delete('pedal'); }
      }
      if (ped !== null) { const o: Span0 & { row: number } = { kind: 'pedal', t: ped, end: base, staff: 1, any: true, row }; spans.push(o); open.set('pedal', o); }
      const eights = [...gs.filter((g) => /^(8|8va|8vb|15ma|15mb)$/.test(g.name)).map((g) => ({ s: g.name, x0: g.x0, x1: g.x1, y: g.cy })), ...mine(texts).filter((t) => /^\(?(8va|8vb|15ma|15mb|8|15)\)?$/.test(t.s) && t.x0 > x0 + sp * 3 && !nums.some((n) => Math.abs(n.x - (t.x0 + t.x1) / 2) < sp && chords.some((c) => c.tuplet))).map((t) => ({ s: t.s.replace(/[()]/g, ''), x0: t.x0, x1: t.x1, y: t.y - t.size * 0.3 }))];
      for (const o of eights) {
        const dash = [...hs, ...slants.map((q) => ({ y: q.y0, x0: q.x0, x1: q.x1 }))].filter((h) => Math.abs(h.y - o.y) < sp * 1.4 && h.x0 > o.x0).sort((a, b) => a.x0 - b.x0);
        let end = o.x1; for (const h of dash) if (h.x0 - end < sp * 2.5) end = Math.max(end, h.x1);
        if (end - o.x1 < sp * 0.5 && /^\d+$/.test(o.s)) continue;
        const s = nearStaff(o.y), over = o.y < staves[s].top + 2 * sp, two = o.s.startsWith('15'), kind: LineKind = /b/.test(o.s) || (!/a/.test(o.s) && !over) ? (two ? '15mb' : '8vb') : two ? '15ma' : '8va';
        for (const c of chords) if (c.staff === s && cx(c) > o.x0 - sp && cx(c) < end + sp * 0.8) c.shift = (kind.endsWith('a') ? 1 : -1) * (two ? 24 : 12);
        const prev = open.get('oct' + s); open.delete('oct' + s);
        if (prev && prev.kind === kind) { prev.end = after(end); if (end > x1 - sp * 2) open.set('oct' + s, prev); }
        else if (ok(s)) { const q = { kind, t: onward(o.x0), end: after(end), staff: hand(s), row }; spans.push(q); if (end > x1 - sp * 2) open.set('oct' + s, q); }
      }
      const tempoAt = (x: number) => (S.measures.findLast((q) => q.x0 - sp * 2.5 <= x) ?? S.measures[0]).m;
      for (const t of mine(texts)) {
        const low = t.s.toLowerCase(), eq = /=\s*(?:c\.?\s*)?(\d+(?:\.\d+)?)/.exec(t.s);
        if (eq) {
          const unit = gs.filter((g) => g.name.startsWith('met') && Math.abs(g.y - t.y) < sp * 2 && t.x0 - g.x1 < sp * 4 && g.x0 < t.x1).sort((a, b) => b.x0 - a.x0)[0];
          const dot = unit && gs.some((g) => g.name === 'dot' && Math.abs(g.y - t.y) < sp * 1.5 && g.x0 >= unit.x1 - sp * 0.5 && g.x0 < t.x1);
          const bpm = Math.min(300, Math.max(20, Math.round((+eq[1] * (unit ? +unit.name.slice(3) : 480) * (dot ? 1.5 : 1)) / PPQ))), q = tempoAt(unit?.x0 ?? t.x0);
          if (!tempos.some((z) => z.m === q) && tempos.at(-1)?.bpm !== bpm) tempos.push({ m: q, bpm });
          continue;
        }
        if (t.x0 < x0 + sp && !lineFrom(low)) continue;
        const jump = jumpFrom(low), kind = lineFrom(low), s = kind === 'cresc' || kind === 'dim' ? above(t.y) : 0;
        if (jump) { const q = spot(t.x0).me.m; if (!signs.some((z) => z.m === q && z.kind === jump)) signs.push({ m: q, kind: jump }); }
        else if (isATempo(low)) { const at0 = onward(t.x0); aTempos.push({ t: at0, staff: 0 }); for (const q of spans) if ((q.kind === 'rit' || q.kind === 'accel') && q.t < at0 && q.end! > at0) q.end = at0; }
        else if (kind && ok(s)) { let end = t.x1; for (const h of hs.filter((h) => Math.abs(h.y - t.y) < sp * 1.5 && h.x0 > t.x0).sort((a, b) => a.x0 - b.x0)) if (h.x0 - end < sp * 2.5) end = Math.max(end, h.x1); const a = onward(t.x0), me = S.measures.find((q) => t.x0 >= q.x0 - sp && t.x0 < q.x1); spans.push({ kind, t: a, end: end > t.x1 ? after(end) : me ? after(me.x1) : base, staff: hand(s), any: s === 0, row }); }
        else if (/^[1-4]\.?$/.test(t.s) && t.y < staves[0].top - sp) {
          // An ending: a number under a bracket.
          const line = hs.filter((h) => h.y < t.y && t.y - h.y < sp * 3.5 && h.x0 < t.x0 + sp && t.x0 - h.x0 < sp * 3 && h.x1 > t.x1 + sp).sort((a, b) => b.y - a.y)[0];
          if (line) { const a = spot(line.x0 + sp).me.m, b = (S.measures.findLast((q) => q.x0 < line.x1 - sp * 2) ?? S.measures[0]).m; signs.push({ m: a, kind: 'ending', n: parseInt(t.s, 10), to: Math.max(a, b) }); }
        }
      }
    }
  });

  if (!systems.length) throw new NotVector('No staves');
  if (!uses) uses = [0, 1];

  // ------------------------------------------------------ ties and slurs ---
  // A curve between two neighbouring notes of one pitch is a tie; anything else is a slur.
  const seq: Chord[][] = [];
  for (const s of systems) for (const c of s.chords) if (!c.rest && c.m >= 0) (seq[c.staff] ??= []).push(c);
  for (const l of seq) l?.sort((a, b) => a.at - b.at);
  const follows = (c: Chord) => { const e = c.at + Math.round(c.dur); return (seq[c.staff] ?? []).filter((q) => Math.abs(q.at - e) <= 2); };
  const mid = (h: Head) => (h.g.x0 + h.g.x1) / 2;
  systems.forEach((s, si) => {
    sp = s.staves[0].gap;
    const firstX = Math.min(...s.chords.filter((c) => !c.rest).map((c) => c.x0)), end = s.staves[0].x1;
    for (const a of s.arcs) {
      const pick = (x: number, y: number, lo: number, hi: number, at: number) => s.heads.map((h) => ({ h, dx: x - mid(h), dy: Math.abs(y - h.g.y - (a.dip > 0 ? 0.7 : -0.7) * sp) })).filter((q) => q.dx > lo * sp && q.dx < hi * sp && q.dy < sp * 0.7).sort((p, q) => Math.abs(p.dx - at * sp) + p.dy * 0.8 - Math.abs(q.dx - at * sp) - q.dy * 0.8).map((q) => q.h);
      const openR = a.rx > end - sp * 1.3, openL = a.lx < firstX - sp * 0.2;
      const from = pick(a.lx, a.ly, -0.9, 3, 0.4), to = pick(a.rx, a.ry, -2.4, 1.0, -0.4);
      let tied = false;
      if (!openL) for (const h of from.slice(0, 3)) {
        if (h.tie) continue;
        const n = follows(h.chord).flatMap((c) => c.heads).filter((q) => (q.chord.sys === si ? to.includes(q) : openR || a.rx > end - sp * 3) && q.dia === h.dia);
        if (n.length) { h.tie = true; n[0].from = h; tied = true; break; }
      }
      if (tied) continue;
      const near = (x: number, y: number) => s.chords.filter((c) => !c.rest && Math.abs(x - (c.x0 + c.x1) / 2) < sp * 1.9).map((c) => ({ c, d: Math.abs(x - (c.x0 + c.x1) / 2) + Math.max(0, c.top - y, y - c.bottom) })).filter((q) => q.d < sp * 5).sort((p, q) => p.d - q.d)[0]?.c;
      const A = openL ? undefined : near(a.lx, a.ly), B = openR && !to.length ? undefined : near(a.rx, a.ry);
      if (openL) { if (!B) strange.add(s.first); else if (!B.heads.some((h) => h.from)) { const o = looseSlur.get(B.staff); if (o && o !== B) slurs.push({ a: o.id, b: B.id }); looseSlur.delete(B.staff); } continue; }
      if (A && B && A !== B && A.staff === B.staff) slurs.push({ a: A.id, b: B.id }); else if (A && openR) looseSlur.set(A.staff, A); else strange.add((A ?? B)?.m ?? s.first);
    }
  });

  // ------------------------------------------------------------- pitches ---
  const raws: Loose[] = [], keyAt = (q: number) => keys.findLast((k) => k.m <= q)?.fifths ?? 0;
  const third = new Set<string>();
  let away = 0;
  for (const s of systems) for (const me of s.measures) {
    const f = keyAt(me.m), here = s.chords.filter((c) => c.m === me.m && !c.rest && c.x > me.x0 && c.x < Math.max(me.x1, me.x0 + 1)).sort((a, b) => a.x - b.x);
    const state = new Map<string, number>();
    const pitch = (h: Head, c: Chord) => {
      const k = c.staff + '/' + h.dia, step = LETTERS[mod7(h.dia)];
      if (h.acc !== null) state.set(k, h.acc);
      h.alter = h.acc ?? (h.from && !state.has(k) ? h.from.alter : state.get(k) ?? keyAlter(step, f));
      return { p: 12 + Math.floor(h.dia / 7) * 12 + WHITE[mod7(h.dia)] + h.alter + c.shift, step };
    };
    for (const c of here) {
      const grace: number[] = []; let slash = false;
      for (const g of c.grace) { slash ||= g.slash; for (const h of g.heads.sort((a, b) => a.g.x0 - b.g.x0)) grace.push(pitch(h, c).p); }
      const row = uses.indexOf(c.staff), ns = c.heads.map((h) => { const { p, step } = pitch(h, c), color = h.g.color; return { ...written(p, step, f), ...(h.tie ? { tie: true } : {}), ...(color && /^#[0-9a-f]{6}$/.test(color) && parseInt(color.slice(1, 3), 16) + parseInt(color.slice(3, 5), 16) + parseInt(color.slice(5), 16) > 90 ? { color } : {}) }; }).filter((n, i, l) => n.p >= 0 && n.p < 128 && l.findIndex((q) => q.p === n.p) === i).sort((a, b) => a.p - b.p);
      if (row < 0) { away += ns.length; continue; }
      if (c.voice < 0 || !ns.length) continue;
      if (row === 2) third.add(c.id);
      const start = c.at, dur = Math.round(c.t + c.dur) - Math.round(c.t);
      raws.push({ id: c.id, staff: row ? 1 : 0, rank: row === 2 ? 1 : c.voice, start, dur, notes: ns, ...(c.tuplet === 2 || c.tuplet === 4 ? { duplet: true } : {}), ...(marksOf(c.marks)), ...(grace.length ? { grace: { notes: grace.slice(0, 8), slash } } : {}) });
    }
  }
  if (uses.length === 3) {
    // Two bass staves share one: whichever is higher in a measure takes the upper voice. Tied notes keep theirs.
    const st = [0]; for (const s of systems) for (const q of s.measures) st.push(st.at(-1)! + q.len);
    const in3 = raws.filter((e) => e.staff === 1), avg = (m0: number, low: boolean) => { const ps = in3.filter((e) => third.has(e.id) === low && e.start >= st[m0] && e.start < st[m0 + 1]).flatMap((e) => e.notes.map((n) => n.p)); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null; };
    let swap = false, wasTied = false;
    for (let q = 0; q < m; q++) {
      const a = avg(q, false), b = avg(q, true);
      if (!wasTied) swap = a !== null && b !== null ? b > a : b !== null;
      const here = in3.filter((e) => e.start >= st[q] && e.start < st[q + 1]);
      if (swap) for (const e of here) e.rank = third.has(e.id) ? 0 : 1;
      wasTied = here.some((e) => e.start + e.dur >= st[q + 1] && e.notes.some((n) => n.tie));
    }
  }
  const { score, lost, odd: near } = assemble({ title: title || name || 'Untitled', composer, measures: m, times, keys, tempos, signs, clefs, raws, dyns, spans, aTempos, slurs });

  const pages1 = (l: number[], text: string) => { if (l.length) notes.push(text.replace('#', list(l))); };
  pages1([...odd].sort((a, b) => a - b), 'Please check #. The rhythm on the page didn\'t quite add up there.');
  pages1(near.filter((q) => !odd.has(q)), 'Please check the rhythm in #. It uses something Sharp can\'t write exactly, so it\'s very close rather than exact.');
  pages1([...strange].filter((q) => !odd.has(q)).sort((a, b) => a - b), 'There was a symbol Sharp didn\'t recognize in #.');
  if (miscount.length) notes.push(`The measure numbers on the page don't match around ${list(miscount)}, so a measure may be missing or split there.`);
  if (lost + dropped) notes.push(`${lost + dropped} ${lost + dropped === 1 ? 'note' : 'notes'} didn't fit, because Sharp has two voices for each hand.`);
  if (uses.length === 3) notes.push('This score has three staves. The bottom two were put together on the bass clef as separate voices.');
  if (extra && away) notes.push(`Only the ${uses.length === 1 ? 'top staff' : 'piano staves'} came in. The other staves were left out.`);
  if (oddClef) notes.push('Some notes are written in a clef Sharp doesn\'t use there. They have the right pitch but may sit on extra lines.');
  if (!tempos.length) notes.push('There was no tempo on the page, so it\'s set to 100. You can change it with the Tempo button.');
  pages1(own, 'In #, the notes don\'t add up to the time signature, so it got its own.');
  return { score, notes };
}

function marksOf(m: Set<string>): { marks?: Mark[] } {
  if (m.has('tenuto') && m.has('staccato')) { m.delete('tenuto'); m.delete('staccato'); m.add('portato'); }
  const out: Mark[] = [];
  for (const g of [['portato', 'staccatissimo', 'staccato', 'tenuto'], ['marcato', 'accent'], ['trill', 'mordent', 'lowerMordent', 'turn'], ['fermata']] as Mark[][]) { const k = g.find((x) => m.has(x)); if (k) out.push(k); }
  return out.length ? { marks: out } : {};
}
