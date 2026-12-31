// Reads sheet music from a PDF that holds real shapes (flat.io, MuseScore and most
// notation apps), as opposed to a scan. It goes from positions on the page to music:
// staves, measures, chords, lengths, and then who starts when.
import { pieceAt, type Shape as Shape0 } from '../drums';
import { guessInstrument, instrument } from '../instruments';
import { DYNS, PPQ, layout, measureLen, partName, uid, whoIsWho, type ClefChange, type Head as Top, type Dyn, type KeySig, type LineKind, type Mark, type Part, type Sign, type SignKind, type Tempo, type TimeSig } from '../model';
import { keyAlter } from '../notate';
import { assemble, isATempo, jumpFrom, lineFrom, written, type Imported, type Mark0, type Span0 } from './assemble';
import { BY_CODE, recognise } from './glyphs';
import { solve, type Slot } from './timing';
import { list, timeFor, type Loose } from './tidy';
import type { Page, Shape } from './pdf';
import { boxed, chordsIn, framesOf, lyricsUnder, slanted, wordsOf, type Word } from './words';
import { fillHolds } from '../lyrics';

interface Glyph { name: string; x0: number; x1: number; y: number; cy: number; s: number; color?: string }
interface Text { s: string; x0: number; x1: number; y: number; size: number; font: string }
interface HLine { y: number; x0: number; x1: number }
interface VLine { x: number; y0: number; y1: number; w: number }
interface Beam { x0: number; x1: number; ya: number; yb: number }
interface Slant { x0: number; y0: number; x1: number; y1: number }
/** dip: how far its middle hangs below its ends (negative when it arches over them). */
interface Arc { lx: number; ly: number; rx: number; ry: number; dip: number }
interface Staff { top: number; x0: number; x1: number; gap: number }
interface Bar { x0: number; x1: number; lines: VLine[] }
interface Head { g: Glyph; dia: number; acc: number | null; tie: boolean; from?: Head; chord: Chord; alter: number }
interface Chord extends Slot { heads: Head[]; staff: number; x0: number; x1: number; top: number; bottom: number; up: boolean | null; marks: Set<string>; fingers?: number[]; words?: string[]; id: string; sys: number; m: number; at: number; grace: { heads: Head[]; slash: boolean }[]; beams: Beam[]; shift: number }
interface Sys { staves: Staff[]; bars: Bar[]; heads: Head[]; chords: Chord[]; page: number; first: number; arcs: Arc[]; measures: { m: number; x0: number; x1: number; map: [number, number][]; len: number }[] }

/** Diatonic step numbers count white keys from C0. */
const LETTERS = 'CDEFGAB', WHITE = [0, 2, 4, 5, 7, 9, 11];
const SHARPS = [3, 0, 4, 1, 5, 2, 6], FLATS = [6, 2, 5, 1, 4, 0, 3];
const ALTER: Record<string, number> = { sharp: 1, flat: -1, natural: 0, dsharp: 2, dflat: -2 };
const CLEF: Record<string, number> = { clefG: 32, clefG8va: 39, clefG8vb: 25, clefF: 24, clefF8va: 31, clefF8vb: 17, clefC: 28, clefPerc: 34 };
/** The shape of a note's head, which on a drum staff says which drum it is. */
const shapeOf = (g: Glyph) => (/^head(CX|X|DI|TU)/.exec(g.name)?.[1] ?? '') as Shape0;
const SYMBOL = new Set(['accent', 'staccato', 'tenuto', 'staccatissimo', 'marcato', 'portato', 'accent+staccato', 'accent+tenuto', 'fermata', 'trill', 'mordent', 'lowerMordent', 'turn']);
const LOUD: Record<string, Dyn> = { pppp: 'ppp', ffff: 'fff', sf: 'sfz', fz: 'sfz', sffz: 'sfz', rfz: 'sfz', rf: 'sfz' };
const mod7 = (d: number) => ((d % 7) + 7) % 7;
const median = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1];

export class NotVector extends Error {}

/** Join characters into words and lines of text. */
function readText(page: Page, sp: number): { texts: Text[]; glyphs: Glyph[] } {
  const texts: Text[] = [], glyphs: Glyph[] = [];
  let run: Text | null = null;
  for (const c of page.chars) {
    const n = c.c.charCodeAt(0);
    if (n >= 0xe000 && n < 0xf800) {
      const s = c.size / 4 / sp, name = BY_CODE.get(n);
      glyphs.push({ name: name ?? '?' + n.toString(16), x0: c.x, x1: c.x + (c.w || sp), y: c.y, cy: c.y, s, color: c.color });
      continue;
    }
    const t = c.c.replace(/[\s\u00a0]/g, ' ').replace('\ufffd', '');
    if (run && run.font === c.font && Math.abs(run.size - c.size) < 0.1 && Math.abs(run.y - c.y) < c.size * 0.1 && c.x > run.x1 - c.size * 0.5 && c.x < run.x1 + c.size * (slanted(c.font) ? 0.6 : 0.9)) {
      run.s += (c.x > run.x1 + c.size * 0.2 && !run.s.endsWith(' ') && t !== ' ' ? ' ' : '') + t; run.x1 = Math.max(run.x1, c.x + c.w);
    } else { run = { s: t, x0: c.x, x1: c.x + c.w, y: c.y, size: c.size, font: c.font }; texts.push(run); }
  }
  for (const t of texts) t.s = t.s.normalize('NFKC').trim();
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

/** few: the lines do not all have the same staves, so only follow the piano (or the top ones). */
export function fromPages(pages: Page[], name = '', few = false): Imported {
  const systems: Sys[] = [], odd = new Set<number>(), strange = new Set<number>(), notes: string[] = [];
  let forOrgan = false, title = '', composer = '', head: Top = {}, sp = 0, time = { num: 4, den: 4 }, fifths = 0, clef: number[] = [], m = 0, base = 0, dropped = 0, uses: number[] | null = null, extra = false, shown: number | null = null;
  const miscount: number[] = [];
  const clefAt: number[] = [];
  const times: TimeSig[] = [], keys: KeySig[] = [], tempos: Tempo[] = [], signs: Sign[] = [], own: number[] = [], clefs: ClefChange[] = [];
  const drumRows = new Set<number>(); // staves of a system with a percussion clef
  let oddClef = false, uneven = false;
  /** The instruments, as rows of the page and the name printed beside them; and which clefs carry a little 8. */
  let groups0: { rows: number[]; name: string }[] = [];
  const eighth = new Map<number, number>();
  const dyns: (Mark0 & { dyn: Dyn })[] = [], spans: (Span0 & { row: number })[] = [], aTempos: Mark0[] = [], slurs: { a: string; b: string; kind?: LineKind }[] = [];
  const symbols: { t: number; name: string; m: number; start: boolean }[] = [], says: (Mark0 & { text: string })[] = [], sung = new Set<string>();
  const open = new Map<string, Span0 & { row: number }>(), looseSlur = new Map<number, Chord>();
  /** Which of Sharp's staves a staff on the page becomes. */
  const hand = (row: number): number => Math.max(0, uses!.indexOf(row));
  /** The bottom staff of the instrument this one belongs to, where the pedal line goes. */
  const lowest = (row: number): number => hand(groups0.find((g) => g.rows.includes(row))?.rows.at(-1) ?? row);

  pages.forEach((page, pi) => {
    const found = findStaves(page.shapes); if (!found.staves.length) return;
    sp = found.sp;
    const { texts, glyphs } = readText(page, sp), hs: HLine[] = [], vs: VLine[] = [], beams: Beam[] = [], slants: Slant[] = [], arcs: Arc[] = [], braces: { y0: number; y1: number; x: number }[] = [], unknown: { x: number; y: number }[] = [];
    const words = wordsOf(page.chars), frames = framesOf(page.shapes, sp), eaten = new Set<Word>(), waves: { x0: number; x1: number; y0: number; y1: number; down: boolean }[] = [];
    const isStaff = (y: number, x0: number, x1: number) => found.staves.some((s) => { const k = (y - s.top) / s.gap; return k > -0.1 && k < 4.1 && Math.abs(k - Math.round(k)) < 0.06 && x0 >= s.x0 - 2 && x1 <= s.x1 + 2 && x1 - x0 > sp * 2.6; });
    for (const s of page.shapes) {
      const w = s.x1 - s.x0, h = s.y1 - s.y0;
      // The wavy line of a rolled chord, drawn in one go.
      if (s.curves > 3 && w < sp * 1.3 && h > sp * 1.6 && !s.fill) { waves.push({ x0: s.x0, x1: s.x1, y0: s.y0, y1: s.y1, down: false }); continue; }
      if (s.fill) {
        const r = recognise((s.x0 - s.ox) / sp, (s.oy - s.y1) / sp, (s.x1 - s.ox) / sp, (s.oy - s.y0) / sp, s.area / sp / sp, s.curves > 0);
        if (r) { glyphs.push({ name: r.name, x0: s.x0, x1: s.x1, y: s.oy, cy: (s.y0 + s.y1) / 2, s: r.scale, color: s.color }); continue; }
      }
      if (s.fill && s.subs === 1 && w < sp * 1.3 && h > sp * 3 && s.curves > (h / sp) * 4) { waves.push({ x0: s.x0, x1: s.x1, y0: s.y0, y1: s.y1, down: false }); continue; }
      if (s.fill && s.curves && s.subs === 1 && w > sp * 0.25 && w < sp * 0.65 && Math.abs(w - h) < w * 0.1 && Math.abs(s.area / (w * h) - 0.785) < 0.05) { glyphs.push({ name: 'dot', x0: s.x0, x1: s.x1, y: (s.y0 + s.y1) / 2, cy: (s.y0 + s.y1) / 2, s: 1, color: s.color }); continue; }
      if (h < Math.max(0.3, 0.3 * (s.fill ? sp : 0)) && w > sp * 0.5) { if (!isStaff((s.y0 + s.y1) / 2, s.x0, s.x1)) hs.push({ y: (s.y0 + s.y1) / 2, x0: s.x0, x1: s.x1 }); continue; }
      if (w < (s.fill ? 0.8 : 0.1) * sp && h > sp * 1.2 && !s.curves) { vs.push({ x: (s.x0 + s.x1) / 2, y0: s.y0, y1: s.y1, w: s.fill ? w : s.w }); continue; }
      // Two or three strokes of a tremolo in one shape.
      if (s.fill && !s.curves && (s.subs === 2 || s.subs === 3) && s.pts.length === s.subs * 10 && w > sp * 0.7) {
        const parts = Array.from({ length: s.subs }, (_, i) => { const q = s.pts.slice(i * 10, i * 10 + 10), a = Math.min(...q.filter((_, k) => k % 2 === 0)), b = Math.max(...q.filter((_, k) => k % 2 === 0)), at = (x: number) => { const ys = q.filter((_, k) => k % 2 && Math.abs(q[k - 1] - x) < sp * 0.2); return [Math.min(...ys), Math.max(...ys)]; }; return { a, b, l: at(a), r: at(b) }; });
        if (parts.every((q) => q.b - q.a > sp * 0.7 && [q.l, q.r].every(([y0, y1]) => y1 - y0 > sp * 0.2 && y1 - y0 < sp * 0.9))) { for (const q of parts) beams.push({ x0: q.a, x1: q.b, ya: (q.l[0] + q.l[1]) / 2, yb: (q.r[0] + q.r[1]) / 2 }); continue; }
      }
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

    // ...or as one little wave above another.
    for (const g of glyphs.filter((q) => /^\?eaa[9a]$/.test(q.name)).sort((a, b) => a.x0 - b.x0 || a.y - b.y)) { const x = g.x0, q = waves.at(-1); if (q && Math.abs(q.x0 - x) < sp * 0.3 && g.y - q.y1 < sp * 1.6) q.y1 = g.y; else waves.push({ x0: x, x1: x + sp * 0.5, y0: g.y - sp * 0.5, y1: g.y + sp * 0.5, down: g.name === '?eaaa' }); }
    for (const w of waves) for (const u of [...unknown]) if (Math.abs(u.x - (w.x0 + w.x1) / 2) < sp * 0.6 && u.y > w.y0 - sp * 1.5 && u.y < w.y1 + sp * 1.5) { if (u.y > (w.y0 + w.y1) / 2) w.down = true; unknown.splice(unknown.indexOf(u), 1); }
    // Short strokes across a stem, or over a note without one, say that it repeats. A real beam starts at its stem.
    const strokes: { x: number; y: number }[] = [];
    for (const q of [...beams]) if (q.x1 - q.x0 < sp * 1.8) { const x = (q.x0 + q.x1) / 2, y = (q.ya + q.yb) / 2; if (vs.some((v) => Math.abs(v.x - x) < sp * 0.3 && y > v.y0 - sp * 0.3 && y < v.y1 + sp * 0.3) || glyphs.some((g) => g.name.endsWith('Whole') && Math.abs((g.x0 + g.x1) / 2 - x) < sp * 0.4 && Math.abs(g.y - y) < sp * 5)) { strokes.push({ x, y }); beams.splice(beams.indexOf(q), 1); } }

    // Small digits centered on notes, a 1 among them, are fingers rather than tuplets.
    const byLook = new Map<string, Word[]>(), overNote = (w: Word) => glyphs.some((g) => g.name.startsWith('head') && Math.abs((g.x0 + g.x1 - w.x0 - w.x1) / 2) < sp * 0.55 && Math.abs(g.y - w.y) < sp * 12);
    // Numbers among the lines of a guitar tab are frets.
    const lined = words.filter((w) => { if (!/^\d+$/.test(w.s)) return false; const y = w.y - w.size * 0.35, ys = hs.filter((h) => h.x1 - h.x0 > sp * 2.5 && h.x0 < w.x1 + sp * 6 && h.x1 > w.x0 - sp * 6 && Math.abs(h.y - y) < sp * 9).map((h) => h.y).sort((a, b) => a - b); return ys.filter((q, i) => !i || q - ys[i - 1] > sp * 0.5).length > 3 && y > ys[0] - sp * 0.4 && y < ys[ys.length - 1] + sp * 0.4; }), fret = (t: Text) => lined.some((w) => Math.abs(w.y - t.y) < 0.5 && w.x0 < t.x1 && w.x1 > t.x0);
    for (const w of words) if (!lined.includes(w) && /^[1-5]$/.test(w.s) && !slanted(w.font) && w.size < sp * 2.4) { const k = `${w.font}/${Math.round(w.size * 2)}`; byLook.set(k, [...(byLook.get(k) ?? []), w]); }
    const digits = [...byLook.values()].filter((l) => l.some((w) => w.s === '1' && overNote(w)) && new Set(l.map((w) => w.s)).size > 1 && l.filter(overNote).length >= l.length * 0.7).flat(), finger = (t: Text) => digits.some((w) => Math.abs(w.y - t.y) < 0.5 && Math.abs(w.x0 - t.x0) < 0.5);

    // Staves joined by a long vertical line are played together.
    const stafs = found.staves, sys: Staff[][] = [];
    for (const s of stafs) {
      const last = sys.at(-1);
      if (last && vs.some((v) => v.y0 < last.at(-1)!.top + s.gap * 4.3 && v.y1 > s.top - s.gap * 0.3 && Math.abs(v.y1 - v.y0) > s.gap * 8 && v.x >= s.x0 - s.gap && v.x <= s.x1 + s.gap && (v.y0 <= last[0].top + s.gap * 4 || (Math.abs(v.x - s.x0) < s.gap * 0.4 && v.y1 < s.top + s.gap * 4.4)) && [...last, s].some((q) => Math.abs(v.y0 - q.top) < s.gap * 0.4))) last.push(s); else sys.push([s]);
    }
    if (!title && !systems.length) {
      const above = texts.filter((t) => t.y < stafs[0].top && !/^\d+$/.test(t.s) && !/free version of flat|musescore\.com|copyright/i.test(t.s));
      forOrgan = /\borgan\b/i.test(above.map((t) => t.s).join(' '));
      const big = [...above].sort((a, b) => b.size - a.size)[0];
      if (big && big.size > sp * 2.4) {
        title = above.filter((t) => Math.abs(t.size - big.size) < 0.2).map((t) => t.s).join(' ');
        // Printed music puts names at the right, a subtitle in the middle and notes for the player at the left.
        const small = above.filter((t) => t.size < big.size * 0.8 && !/[=♩]/.test(t.s)).sort((a, b) => a.y - b.y), names = small.filter((t) => t.x1 > stafs[0].x1 - sp * 2 && t.x0 > page.width * 0.4);
        const mid = small.filter((t) => !names.includes(t) && /[^\W\d_]{2}/u.test(t.s) && Math.abs((t.x0 + t.x1) / 2 - page.width / 2) < page.width * 0.03 && t.y > big.y - big.size), low = Math.max(0, ...names.map((t) => t.y));
        const notes = small.filter((t) => !names.includes(t) && !mid.includes(t) && t.x0 < stafs[0].x0 + sp * 6 && t.s.length > 11 && t.y <= low + 1 && t.y > big.y);
        const who = whoIsWho(names.map((t) => t.s)); composer = who.composer;
        head = { arranger: who.arranger, lyricist: who.lyricist, subtitle: mid.map((t) => t.s).join(' '), notes: notes.map((t) => t.s).join('\n') };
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
    // An accent between two lines of music belongs to the note it is centered on, even when a note of the other line is nearer.
    for (const g of glyphs) if (SYMBOL.has(g.name) && sys.length > 1) {
      const x = (g.x0 + g.x1) / 2, i = whichSys(x, g.cy), near = (k: number) => homes.filter((h) => h.sys === k).map((h) => ({ dx: Math.abs((h.g.x0 + h.g.x1) / 2 - x), dy: Math.abs(h.g.y - g.cy) })).filter((q) => q.dx < sp * 1.6 && q.dy < sp * 7).map((q) => ({ ...q, d: q.dy + q.dx * 3 })).sort((a, b) => a.d - b.d)[0];
      const here = near(i), other = [i - 1, i + 1].filter((k) => sys[k]).map((k) => ({ k, q: near(k) })).filter((z) => z.q && z.q.dx < sp * 0.3).sort((a, b) => a.q.d - b.q.d)[0];
      if (other && here && here.dx > sp * 0.4 && other.q.d < here.d) cache.set(g, other.k);
    }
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
        // A brace joins the staves of one instrument. With nothing to go by, two staves are a piano and three an organ.
        const all = staves.map((_, i) => i), br = braces.filter((b) => b.y1 > top && b.y0 < foot).map((b) => staves.flatMap((s, i) => (s.top + 2 * sp > b.y0 && s.top + 2 * sp < b.y1 ? [i] : []))).filter((l) => l.length > 1).sort((a, b) => b.length - a.length);
        const says = (l: number[]) => mine(texts).filter((t) => !/^\d+$/.test(t.s) && t.x1 < x0 + sp && t.y > staves[l[0]].top - sp && t.y < staves[l.at(-1)!].top + 5.5 * sp).sort((a, b) => a.y - b.y).map((t) => t.s).join(' ').replace(/\s+/g, ' ').trim().slice(0, 40);
        const singles = all.map((i) => says([i])), taken = new Set<number>();
        for (const l of br) if (!l.some((i) => taken.has(i))) { l.forEach((i) => taken.add(i)); groups0.push({ rows: l, name: says(l) }); }
        if (!br.length && staves.length <= 3 && singles.filter(Boolean).length < 2) groups0 = [{ rows: all, name: says(all) }];
        else for (const i of all) if (!taken.has(i)) groups0.push({ rows: [i], name: singles[i] });
        groups0.sort((a, b) => a.rows[0] - b.rows[0]);
        // Organ music braces the two manuals and leaves the pedals on their own below.
        if (staves.length === 3 && groups0.length === 2 && groups0[0].rows.length === 2 && (!groups0[1].name || /^ped/i.test(groups0[1].name))) groups0 = [{ rows: all, name: groups0[0].name || 'Organ' }];
        if (few) groups0 = groups0.filter((g) => g.rows.length > 1).slice(0, 1).concat(groups0).slice(0, 1);
        uses = groups0.flatMap((g) => g.rows); extra = staves.length > uses.length;
      } else if (!few && staves.length !== systems[0].staves.length) uneven = true;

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
        // A line may also join only the staves of one instrument.
        staves.every((s) => q.some((v) => onEnd(v.y0) && onEnd(v.y1) && v.y0 < s.top + sp * 0.2 && v.y1 > s.top + 3.8 * sp && (v.y1 - v.y0 > sp * 5 || (Math.abs(v.y0 - s.top) < sp * 0.2 && Math.abs(v.y1 - s.top - 4 * sp) < sp * 0.2 && !touches(v))))));
      const barLines = new Set(full.flat());
      for (const q of full) { const v = { ...q[0], w: Math.max(...q.map((z) => z.w)) }, b = S.bars.at(-1); if (b && v.x - b.x1 < sp * 1.3) { b.lines.push(v); b.x1 = v.x; } else S.bars.push({ x0: v.x, x1: v.x, lines: [v] }); }

      // ------------------------------------------------------------ chords ---
      const stems = vs.filter((v) => !barLines.has(v) && v.w < sp * 0.35), chords: Chord[] = [], used = new Set<Head>();
      const blank = (hsx: Head[], staff: number): Chord => { const c: Chord = { heads: hsx, staff, x: 0, x0: Math.min(...hsx.map((h) => h.g.x0)), x1: Math.max(...hsx.map((h) => h.g.x1)), top: Math.min(...hsx.map((h) => h.g.y)), bottom: Math.max(...hsx.map((h) => h.g.y)), up: null, dur: 0, rest: false, y: 0, marks: new Set(), id: uid(), sys: row, m: 0, at: 0, t: 0, voice: 0, grace: [], beams: [], shift: 0, dots: 0 }; c.y = (c.top + c.bottom) / 2; return c; };
      const width = heads.length ? median(heads.map((h) => (h.x1 - h.x0) / h.s)) : sp;
      const small = (h: Head) => h.g.s < 0.82;
      const graces: { c: Chord; slash: boolean }[] = [];
      for (const v of stems) {
        const on = placed.filter((h) => !h.g.name.endsWith('Whole') && (Math.abs(h.g.x0 - v.x) < sp * 0.22 || Math.abs(h.g.x1 - v.x) < sp * 0.22) && h.g.y > v.y0 - sp * 0.45 && h.g.y < v.y1 + sp * 0.45);
        for (const staff of new Set(on.map(staffOf))) {
          // Two voices on one note print the same head twice; each stem gets one.
          const here = on.filter((h) => staffOf(h) === staff).sort((a, b) => +used.has(a) - +used.has(b)), mineH = here.filter((h, i) => !here.slice(0, i).some((q) => Math.abs(q.g.y - h.g.y) < sp * 0.1 && Math.abs(q.g.x0 - h.g.x0) < sp * 0.15)), ys = mineH.map((h) => h.g.y), a = Math.min(...ys), b = Math.max(...ys), up = a - v.y0 > v.y1 - b;
          const c = blank(mineH.map((h) => (used.has(h) ? { ...h } : h)), staff);
          for (const h of c.heads) h.chord = c; for (const h of mineH) used.add(h);
          c.up = up; c.x = up ? v.x - width * mineH[0].g.s : v.x; c.top = Math.min(a, v.y0); c.bottom = Math.max(b, v.y1);
          const tip = up ? v.y0 : v.y1;
          c.beams = beams.filter((q) => { if (q.x0 - sp * 0.2 > v.x || q.x1 + sp * 0.2 < v.x) return false; const y = q.ya + ((q.yb - q.ya) * (v.x - q.x0)) / Math.max(0.01, q.x1 - q.x0); return y > v.y0 - sp * 0.45 && y < v.y1 + sp * 0.45 && Math.abs(y - tip) < sp * 4 && (up ? y < a + sp * 0.2 : y > b - sp * 0.2); });
          const flag = gs.filter((g) => g.name.startsWith('flag') && Math.abs(g.x0 - v.x) < sp * 0.35 && Math.abs(g.y - tip) < sp * (1.5 + Math.max(0, +g.name[4] - 2) * 0.75)).reduce((n, g) => Math.max(n, +g.name[4]), 0);
          c.dur = mineH[0].g.name.endsWith('Half') ? 960 : 480 / 2 ** Math.max(c.beams.length, flag);
          if (small(mineH[0])) graces.push({ c, slash: gs.some((g) => g.name === 'graceSlash' && Math.abs(g.x0 - v.x) < sp * 2) || slants.some((q) => q.x1 - q.x0 < sp * 3 && q.x0 < v.x && q.x1 > v.x && Math.min(q.y0, q.y1) > v.y0 - sp && Math.max(q.y0, q.y1) < v.y1 + sp) }); else chords.push(c);
        }
      }
      for (const h of placed) {
        if (used.has(h)) continue; used.add(h);
        const mates = placed.filter((q) => q === h || (!used.has(q) && staffOf(q) === staffOf(h) && q.g.name === h.g.name && Math.abs(q.g.x0 - h.g.x0) < width * 1.15 * 1.05));
        for (const q of mates) used.add(q);
        const c = blank(mates, staffOf(h)); for (const q of mates) q.chord = c;
        c.x = median(mates.map((q) => q.g.x0)); c.dur = h.g.name.endsWith('Whole') ? 1920 : h.g.name.endsWith('Half') ? 960 : 480;
        if (small(h)) graces.push({ c, slash: false }); else chords.push(c);
      }
      const nearStaff = (y: number) => staves.reduce((b, s, i) => (Math.abs(y - s.top - 2 * sp) < Math.abs(y - staves[b].top - 2 * sp) ? i : b), 0);
      const above = (y: number) => staves.reduce((b, s, i) => (y > s.top + 2 * sp ? i : b), 0);
      for (const g of gs) if (g.name.startsWith('rest')) {
        const c = blank([], nearStaff(g.cy)); Object.assign(c, { x: g.x0, x0: g.x0, x1: g.x1, top: g.cy - sp, bottom: g.cy + sp, y: g.cy, dur: +g.name.slice(4), rest: true }); chords.push(c);
      }
      const center = (c: Chord) => (c.x0 + c.x1) / 2, across = (c: Chord) => (c.up === null ? [center(c)] : [c.up ? c.x1 : c.x0, center(c)]);
      // Strokes between two notes that are both drawn too long: the two take turns.
      const loose = beams.filter((q) => { const y = (q.ya + q.yb) / 2; return y > top - sp * 9 && y < foot + sp * 9 && sysOf(q, (q.x0 + q.x1) / 2, y) === si; }).sort((a, b) => a.ya - b.ya), seen = new Set<Beam>();
      for (const q of loose) {
        if (seen.has(q)) continue;
        const pile = loose.filter((z) => Math.abs(z.x0 - q.x0) < sp * 0.4 && Math.abs(z.x1 - q.x1) < sp * 0.4 && Math.abs(z.ya - q.ya) < sp * 4); for (const z of pile) seen.add(z);
        const y = (q.ya + q.yb) / 2, close = chords.filter((c) => c.heads.length && c.top - sp * 3 < y && c.bottom + sp * 3 > y);
        const a = close.filter((c) => center(c) < q.x0 + sp * 0.3 && q.x0 - c.x1 < sp * 6).sort((p, z) => z.x - p.x)[0], b = close.filter((c) => center(c) > q.x1 - sp * 0.3 && c.x0 - q.x1 < sp * 6 && c.staff === a?.staff).sort((p, z) => p.x - z.x)[0]; if (!a || !b) continue;
        const kind = (c: Chord) => c.heads[0].g.name, open2 = !kind(a).endsWith('Black'), tied2 = pile.some((z) => a.beams.includes(z) || b.beams.includes(z));
        if (pile.length < 2 || kind(a) !== kind(b) || a.dur !== b.dur || (!open2 && (tied2 || a.dur !== 480 || a.beams.length || b.beams.length))) continue;
        a.marks.add('shake'); for (const c of [a, b]) { c.beams = c.beams.filter((z) => !pile.includes(z)); c.dur /= 2; }
      }
      for (const c of chords) if (!c.rest) {
        const n = strokes.filter((q) => across(c).some((x) => Math.abs(x - q.x) < sp * 0.4) && q.y > c.top - sp * 4.5 && q.y < c.bottom + sp * 4.5).length, g = gs.find((q) => q.name.startsWith('trem') && across(c).some((x) => Math.abs(x - (q.x0 + q.x1) / 2) < sp * 0.5) && q.cy > c.top - sp * 4.5 && q.cy < c.bottom + sp * 4.5);
        if (n || g) c.marks.add('trem' + (g ? g.name[4] : Math.min(3, n)));
      }
      for (const w of waves) for (const staff of staves.keys()) {
        const to = chords.filter((c) => c.staff === staff && !c.rest && c.x0 > w.x1 - sp * 0.4 && c.x0 - w.x1 < sp * 3.2 && Math.min(...c.heads.map((q) => q.g.y)) < w.y1 && Math.max(...c.heads.map((q) => q.g.y)) > w.y0).sort((p, z) => p.x0 - z.x0);
        for (const c of to) if (c.x0 - to[0].x0 < sp) c.marks.add(w.down ? 'rollDown' : 'roll');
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
          // A dot over or under another note may be its staccato, unless that note is a long way off and this one is right here.
          if (over && dx > sp * 0.8 && !(dx < sp * 1.6 && dy < sp * 0.6 && Math.min(...over.heads.map((h) => Math.abs(h.g.y - g.cy))) > sp * 3.5)) continue;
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
        ...mine(texts).filter((t) => /^[2-9]$/.test(t.s) && !finger(t) && !fret(t) && t.x0 > x0 + sp * 6 && t.size < sp * 3.4).map((t) => ({ n: +t.s, x: (t.x0 + t.x1) / 2, y: t.y - t.size * 0.35 }))];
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
      const beats = new Set(clefGlyphs.filter((g) => g.name === 'clefPerc').map((g) => nearStaff(g.y))), pitched = staves.length - beats.size; // drums show no key
      for (const i of beats) drumRows.add(i);
      const accs = gs.filter((g) => ALTER[g.name] !== undefined);
      const setClef = (g: Glyph) => { const s = nearStaff(g.y); clef[s] = CLEF[g.name]; clefAt[s] = g.y - staves[s].top; };
      const keepClef = (g: Glyph, t: number) => {
        const s = nearStaff(g.y); if (!uses!.includes(s) || g.name === 'clefPerc') return;
        const kind = g.name[4] === 'G' ? 'treble' : g.name[4] === 'F' ? 'bass' : Math.abs(g.y - staves[s].top - 2 * sp) < sp * 0.5 ? 'alto' : null, oct = g.name.endsWith('va') ? 1 : g.name.endsWith('vb') ? -1 : 0;
        if (kind) clefs.push({ t, staff: hand(s), clef: kind });
        if (!eighth.has(hand(s))) eighth.set(hand(s), oct); else if (eighth.get(hand(s)) !== oct) oddClef = true;
        if (!kind) oddClef = true;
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
        // Every line repeats the signature, so the one already in force is looked for first: it can end right beside the first note.
        const same = new Set<Glyph>();
        if (ei === 0 && fifths) staves.forEach((s, i) => {
          const c0 = clefGlyphs.filter((g) => inside(g.x0) && nearStaff(g.y) === i && g.x0 < before).at(-1); if (!c0) return;
          const run = accs.filter((a) => a.x0 > c0.x0 && a.x0 < before && Math.abs(a.y - s.top - 2 * sp) < sp * 3.2 && nearStaff(a.y) === i).sort((a, b) => a.x0 - b.x0).slice(0, Math.abs(fifths));
          if (run.length === Math.abs(fifths) && run.every((a, n) => ALTER[a.name] === Math.sign(fifths) && a.x0 - (n ? run[n - 1] : c0).x1 < sp * (n ? 1 : 3.5) && (fifths > 0 ? SHARPS : FLATS)[n] === mod7(CLEF[c0.name] - Math.round(((a.y - c0.y) / sp) * 2)))) for (const a of run) same.add(a);
        });
        const mineTo = new Map<Glyph, Head>();
        const here = accs.filter((a) => inside(a.x0)).sort((a, b) => b.x0 - a.x0);
        for (const a of here) {
          if (same.has(a)) continue;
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
        const agreed = votes.length && (votes.length === pitched || votes.length * 2 > pitched) ? median([...votes]) : null;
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
        if (rb?.close) sign('repeatEnd'); else if (rb && !(rb as { open?: boolean }).open && rb.lines.length > 1) sign(rb.lines.some((v) => v.w > sp * 0.24) ? 'final' : 'double');
        for (const u of unknown) if (inside(u.x) && sysOf(u, u.x, u.y) === si && u.y > top - sp * 6 && u.y < foot + sp * 6) strange.add(m);
        // Nothing on the page may go missing without a word.
        for (const a of here) if (!mineTo.has(a) && a.x0 > before && !words.some((w) => Math.abs(a.x0 - w.x1) < sp && Math.abs(a.y - w.y) < sp * 2)) strange.add(m);
        for (const g of orphans) if (inside(g.x0)) strange.add(m);
        for (const g of gs) if (/^\?/.test(g.name) && g.name !== '?e000' && !/^\?eaa/.test(g.name) && inside(g.x0)) strange.add(m);
        for (const n of [{ name: 'segno' }, { name: 'coda' }] as const) if (gs.some((g) => g.name === n.name && inside(g.x0 + sp))) sign(n.name);
        base += len; m++;
      });
      if (!S.measures.length) return;

      const tempoAt = (x: number) => (S.measures.findLast((q) => q.x0 - sp * 2.5 <= x) ?? S.measures[0]).m;
      // ------------------------------------ things hung on notes and moments ---
      const cx = (c: Chord) => (c.rest || !c.heads.length ? (c.x0 + c.x1) / 2 : c.x + width / 2);
      for (const g of gs) {
        if (!SYMBOL.has(g.name) || taken.has(g) || dots.includes(g)) continue;
        const gx = (g.x0 + g.x1) / 2, far = (c: Chord) => Math.max(0, c.top - g.cy, g.cy - c.bottom);
        // Marks usually sit by the head, not at the end of the stem, and nobody writes the same one twice.
        const cost = (c: Chord) => far(c) + Math.abs(gx - cx(c)) + (c.up === null || (c.up ? g.cy > c.top : g.cy < c.bottom) ? 0 : sp * 2.5), ks = g.name.split('+');
        const near = chords.filter((c) => !c.rest && (Math.abs(gx - cx(c)) < sp * 1.0 || (c.up !== null && Math.abs(gx - (c.up ? c.x + width : c.x)) < sp * 0.5)) && far(c) < sp * 7).sort((a, b) => cost(a) - cost(b));
        const best = near.find((c) => !ks.every((k) => c.marks.has(k))) ?? near[0];
        if (best) for (const k of ks) best.marks.add(k);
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

      // ------------------------------------------------------------ words ---
      const high = (y: number) => y < staves[0].top - sp * 0.3 && y > staves[0].top - sp * 20 && (si === 0 || y > sys[si - 1].at(-1)!.top + 4 * sp);
      const ours = words.filter((w) => w.x1 > x0 - sp && w.x0 < x1 + sp * 2 && (sysOf(w, (w.x0 + w.x1) / 2, w.y) === si || high(w.y)));
      staves.forEach((s, i) => {
        const end = i + 1 < staves.length ? staves[i + 1].top : si + 1 < sys.length ? sys[si + 1][0].top : s.top + 18 * sp, low = words.filter((w) => w.y > s.top + 4.6 * sp && w.y < end && w.x1 > x0 && !eaten.has(w));
        const under1 = chords.filter((c) => c.staff === i).map((c) => ({ x0: c.x0, cx: (c.x0 + c.x1) / 2, staff: i, rest: c.rest, up: c.up, c })), had = lyricsUnder(low, [...hs, ...slants.filter((q) => Math.abs(q.y1 - q.y0) < 0.3).map((q) => ({ y: q.y0, x0: q.x0, x1: q.x1 }))], under1, sp, sung);
        for (const w of had) eaten.add(w); for (const u of under1 as (typeof under1[0] & { words?: string[] })[]) if (u.words) u.c.words = u.words;
      });
      // Boxed words name a section. A bare number is an ending.
      for (const f of frames) {
        const l = boxed(f, words).filter((w) => !eaten.has(w)); if (!l.length || l[0].y > top || l[0].y < top - sp * 28 || (si > 0 && l[0].y < sys[si - 1].at(-1)!.top + 4 * sp) || f.x0 < x0 - sp * 3) continue;
        const name = l.sort((a, b) => a.y - b.y || a.x0 - b.x0).map((w) => w.s).join(' ').slice(0, 40), q = S.measures.reduce((a, b) => (Math.abs((b === S.measures[0] ? x0 : b.x0) - f.x0) < Math.abs((a === S.measures[0] ? x0 : a.x0) - f.x0) ? b : a)).m; if (/=/.test(name) || !/\p{L}/u.test(name)) continue; for (const w of l) eaten.add(w);
        if (!signs.some((z) => z.m === q && z.kind === 'section')) signs.push({ m: q, kind: 'section', name });
      }
      /** The moment above some point: where a note starts, or the beat it is nearest to in between. */
      const beatAt = (x: number) => {
        const me = S.measures.findLast((q) => q.x0 - sp * 1.5 <= x) ?? S.measures[0], from = base0(me), l = [...me.map, [me.x1, from + me.len] as [number, number]], j = l.findIndex((q) => q[0] > x - sp * 1.6);
        if (j < 0) return from; if (j === 0 || (l[j][0] - x < sp * 1.6 && j < l.length - 1)) return l[j][1];
        const [a, b] = [l[j - 1], l[j]], unit = time.den === 8 && time.num % 3 === 0 ? 720 : 1920 / time.den; return Math.min(from + me.len - 1, Math.max(a[1], from + Math.round((a[1] + ((x - a[0]) / Math.max(1, b[0] - a[0])) * (b[1] - a[1]) - from) / unit) * unit));
      };
      for (const c of chordsIn(ours.filter((w) => high(w.y) && !eaten.has(w) && w.size > sp * 1.4 && w.x0 > x0 - sp), glyphs.filter((g) => ALTER[g.name] !== undefined && high(g.y)))) {
        for (const w of c.used) eaten.add(w); const t = beatAt(c.x0 + sp * 0.3), me = S.measures.findLast((q) => q.x0 - sp * 1.5 <= c.x0) ?? S.measures[0];
        if (!symbols.some((q) => q.t === t)) symbols.push({ t, name: c.name, m: me.m, start: t === base0(me) });
      }
      const gone = (t: Text) => [...eaten].some((w) => Math.abs(w.y - t.y) < 1 && w.x0 < t.x1 && w.x1 > t.x0);
      // Fingers: small digits stacked over or under a note.
      const mineD = ours.filter((w) => digits.includes(w) && !eaten.has(w));
      const piles = new Map<Chord, [Word[], Word[]]>();
      for (const w of mineD) {
        const x = (w.x0 + w.x1) / 2, gap = (c: Chord) => (w.y < c.top + sp * 0.5 ? c.top - w.y : w.y - w.size * 0.7 > c.bottom - sp * 0.5 ? w.y - w.size * 0.7 - c.bottom : Infinity);
        // Between two staves, the nearest note has it.
        const c = chords.filter((q) => !q.rest && q.heads.length && Math.abs(x - center(q)) < sp * 0.9 && gap(q) < sp * 9).sort((p, q) => gap(p) - gap(q))[0]; if (!c) continue;
        const p = piles.get(c) ?? [[], []]; p[w.y < c.top + sp * 0.5 ? 0 : 1].push(w); piles.set(c, p);
      }
      for (const [c, both] of piles) both.forEach((l, below) => {
        if (!l.length || l.length > c.heads.length) return; for (const w of l) eaten.add(w); l.sort((p, q) => p.y - q.y);
        const hd = [...c.heads].sort((p, q) => p.g.y - q.g.y), from = below ? hd.length - l.length : 0; c.fingers ??= []; l.forEach((w, i) => { c.fingers![c.heads.indexOf(hd[from + i])] = +w.s; });
      });
      // A line from one note to the next, straight or wavy, is a glissando.
      const wiggles: Slant[] = [];
      for (const g of gs.filter((q) => /^\?eaa[0-8b-f]$/.test(q.name)).sort((a, b) => a.x0 - b.x0)) { const q = wiggles.at(-1); if (q && g.x0 - q.x1 < sp * 1.5 && Math.abs(g.y - q.y1) < sp * 1.5) { q.x1 = g.x1; q.y1 = g.y; } else wiggles.push({ x0: g.x0, y0: g.y, x1: g.x1, y1: g.y }); }
      for (const q of [...slants, ...wiggles]) if (q.x1 - q.x0 > sp) {
        const end = (x: number, y: number, right: boolean) => chords.filter((c) => !c.rest && c.heads.some((h) => Math.abs(h.g.y - y) < sp * 0.9) && (right ? c.x0 - x > -sp * 0.4 && c.x0 - x < sp * 2.2 : x - c.x1 > -sp * 0.4 && x - c.x1 < sp * 1.4)).sort((a, b) => Math.abs(center(a) - x) - Math.abs(center(b) - x))[0], a = end(q.x0, q.y0, false), b = end(q.x1, q.y1, true);
        if (a && b && a.staff === b.staff && b.at > a.at && !chords.some((c) => c.staff === a.staff && !c.rest && c.up === a.up && c.at > a.at && c.at < b.at)) slurs.push({ a: a.id, b: b.id, kind: 'gliss' });
      }

      const loud = glyphs.filter((g) => g.name.startsWith('dyn:') && under(g.cy, gs.includes(g))).sort((a, b) => a.x0 - b.x0), levels: { s: string; x: number; y: number; end: number }[] = [];
      for (const g of loud) { const w = levels.at(-1), s = g.name.slice(4); if (w && Math.abs(w.y - g.y) < sp * 0.3 && g.x0 - w.end < sp * 0.6) { w.s += s; w.end = g.x1; } else levels.push({ s, x: g.x0, y: g.y, end: g.x1 }); }
      for (const w of levels) { const s = above(w.y), dyn = DYNS.includes(w.s as Dyn) ? (w.s as Dyn) : LOUD[w.s]; if (dyn && ok(s)) dyns.push({ t: spot(Math.min(w.x + sp, (w.x + w.end) / 2)).t, staff: hand(s), dyn }); }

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
        if (g.name === 'pedal') ped = onward(g.x0); else { const t = after(g.x0), o = open.get('pedal'); if (ped !== null) spans.push({ kind: 'pedal', t: ped, end: t, staff: lowest(above(g.y)), any: true, row }); else if (o) o.end = t; ped = null; open.delete('pedal'); }
      }
      if (ped !== null) { const o: Span0 & { row: number } = { kind: 'pedal', t: ped, end: base, staff: lowest(staves.length - 1), any: true, row }; spans.push(o); open.set('pedal', o); }
      const eights = [...gs.filter((g) => /^(8|8va|8vb|15ma|15mb)$/.test(g.name)).map((g) => ({ s: g.name, x0: g.x0, x1: g.x1, y: g.cy })), ...mine(texts).filter((t) => /^\(?(8va|8vb|15ma|15mb|8|15)\)?$/.test(t.s) && t.x0 > x0 + sp * 3 && !nums.some((n) => Math.abs(n.x - (t.x0 + t.x1) / 2) < sp && chords.some((c) => c.tuplet))).map((t) => ({ s: t.s.replace(/[()]/g, ''), x0: t.x0, x1: t.x1, y: t.y - t.size * 0.3 }))];
      for (const o of eights) {
        const dash = [...hs, ...slants.map((q) => ({ y: q.y0, x0: q.x0, x1: q.x1 }))].filter((h) => Math.abs(h.y - o.y) < sp * 1.4 && h.x0 > o.x0).sort((a, b) => a.x0 - b.x0);
        let end = o.x1; for (const h of dash) if (h.x0 - end < sp * 2.5) end = Math.max(end, h.x1);
        if (end - o.x1 < sp * 0.5 && /^\d+$/.test(o.s)) continue;
        // "va" is always written above its staff and "vb" below, however close another staff comes.
        const below = staves.findIndex((q) => o.y < q.top + 2 * sp), s = /a/.test(o.s) && below >= 0 ? below : /b/.test(o.s) && o.y > staves[0].top + 2 * sp ? above(o.y) : nearStaff(o.y), over = o.y < staves[s].top + 2 * sp, two = o.s.startsWith('15'), kind: LineKind = /b/.test(o.s) || (!/a/.test(o.s) && !over) ? (two ? '15mb' : '8vb') : two ? '15ma' : '8va';
        for (const c of chords) if (c.staff === s && cx(c) > o.x0 - sp && cx(c) < end + sp * 0.8) c.shift = (kind.endsWith('a') ? 1 : -1) * (two ? 24 : 12);
        const prev = open.get('oct' + s); open.delete('oct' + s);
        if (prev && prev.kind === kind) { prev.end = after(end); if (end > x1 - sp * 2) open.set('oct' + s, prev); }
        else if (ok(s)) { const q = { kind, t: onward(o.x0), end: after(end), staff: hand(s), row }; spans.push(q); if (end > x1 - sp * 2) open.set('oct' + s, q); }
      }
      for (const t of mine(texts)) {
        if (gone(t)) continue;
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
        else if (/\p{L}{2}/u.test(t.s) && slanted(t.font) && t.size < sp * 4 && t.size > sp * 1.2 && t.y > staves[0].top - sp * 12 && t.y < foot + sp * 9 && !/^gliss/.test(low)) { const s = nearStaff(t.y); if (ok(s)) says.push({ t: onward(t.x0 + sp * 0.6), staff: hand(s), any: true, text: t.s }); }
      }
    }
  });

  if (!systems.length) throw new NotVector('No staves');
  if (uneven) return fromPages(pages, name, true);
  if (!uses) uses = [0, 1];
  const { parts, unsure } = instrumentsFrom(groups0, forOrgan, drumRows), staffs = layout({ parts });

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
  /** Guitars and basses sound an octave from where they are written, even when the clef does not say so. */
  const octaves = staffs.map((x) => (eighth.get(x.i) || x.inst.id === 'tenor-sax' ? 0 : x.octave * 12));
  let away = 0;
  for (const s of systems) for (const me of s.measures) {
    const f = keyAt(me.m), here = s.chords.filter((c) => c.m === me.m && !c.rest && c.x > me.x0 && c.x < Math.max(me.x1, me.x0 + 1)).sort((a, b) => a.x - b.x);
    const state = new Map<string, number>();
    const pitch = (h: Head, c: Chord) => {
      const kit = drumRows.has(c.staff) && staffs[hand(c.staff)]?.inst.kit;
      if (kit) return { p: pieceAt(kit, LETTERS[mod7(h.dia)] + Math.floor(h.dia / 7), shapeOf(h.g)).p, step: 'C', drum: true };
      const k = c.staff + '/' + h.dia, step = LETTERS[mod7(h.dia)];
      if (h.acc !== null) state.set(k, h.acc);
      h.alter = h.acc ?? (h.from && !state.has(k) ? h.from.alter : state.get(k) ?? keyAlter(step, f));
      return { p: 12 + Math.floor(h.dia / 7) * 12 + WHITE[mod7(h.dia)] + h.alter + c.shift + (octaves[hand(c.staff)] ?? 0), step };
    };
    for (const c of here) {
      const grace: number[] = []; let slash = false;
      for (const g of c.grace) { slash ||= g.slash; for (const h of g.heads.sort((a, b) => a.g.x0 - b.g.x0)) grace.push(pitch(h, c).p); }
      const row = uses.indexOf(c.staff), ns = c.heads.map((h) => { const { p, step, drum } = pitch(h, c) as { p: number; step: string; drum?: boolean }, color = h.g.color; return { ...(drum ? { p } : written(p, step, f)), ...(!drum && c.fingers?.[c.heads.indexOf(h)] ? { finger: c.fingers[c.heads.indexOf(h)] } : {}), ...(h.tie ? { tie: true } : {}), ...(color && /^#[0-9a-f]{6}$/.test(color) && parseInt(color.slice(1, 3), 16) + parseInt(color.slice(3, 5), 16) + parseInt(color.slice(5), 16) > 90 ? { color } : {}) }; }).filter((n, i, l) => n.p >= 0 && n.p < 128 && l.findIndex((q) => q.p === n.p) === i).sort((a, b) => a.p - b.p);
      if (row < 0) { away += ns.length; continue; }
      if (c.voice < 0 || !ns.length) continue;
      const start = c.at, dur = Math.round(c.t + c.dur) - Math.round(c.t);
      raws.push({ id: c.id, staff: row, rank: c.voice, start, dur, notes: ns, ...(c.tuplet === 2 || c.tuplet === 4 ? { duplet: true } : {}), ...(c.words ? { lyrics: c.words } : {}), ...(marksOf(c.marks)), ...(grace.length ? { grace: { notes: grace.slice(0, 8), slash } } : {}) });
    }
  }
  // Letters in order at the starts of measures name the parts of a piece. They aren't chords.
  const letters = symbols.length < 9 && symbols.every((q, i) => q.name === 'ABCDEFGH'[i] && q.start);
  if (letters) for (const q of symbols.splice(0)) signs.push({ m: q.m, kind: 'section', name: q.name });
  const { score: bare, lost, odd: near } = assemble({ title: title || name || 'Untitled', composer, head, measures: m, parts, times, keys, tempos, signs: signs.filter((x) => x.kind !== 'final' || x.m < m - 1), clefs, raws, /* the last one is always there */ dyns, spans, aTempos, slurs, texts: says });

  const score = fillHolds(bare); if (symbols.length) score.chords = symbols.filter((q) => q.t < base).sort((a, b) => a.t - b.t).map(({ t, name }) => ({ t, name }));
  const pages1 = (l: number[], text: string) => { if (l.length) notes.push(text.replace('#', list(l))); };
  pages1([...odd].sort((a, b) => a - b), 'Please check #. The rhythm on the page didn\'t quite add up there.');
  pages1(near.filter((q) => !odd.has(q)), 'Please check the rhythm in #. It uses something Sharp can\'t write exactly, so it\'s very close rather than exact.');
  pages1([...strange].filter((q) => !odd.has(q)).sort((a, b) => a - b), 'There was a symbol Sharp didn\'t recognize in #.');
  if (miscount.length) notes.push(`The measure numbers on the page don't match around ${list(miscount)}, so a measure may be missing or split there.`);
  if (lost + dropped) notes.push(`${lost + dropped} ${lost + dropped === 1 ? 'note' : 'notes'} didn't fit, because Sharp has two voices for each staff.`);
  if (parts.length > 1) notes.push(`This score has ${parts.length} instruments: ${parts.map((_, i) => partName({ parts }, i)).join(', ')}.`);
  if (unsure) notes.push('Sharp couldn\'t tell what every staff is for. You can choose the right sounds under Instruments.');
  const own2 = parts.map((p, i) => [instrument(p.inst), i] as const).filter(([x]) => /clarinet|sax|trumpet|horn/.test(x.id));
  if (own2.length) notes.push(`${own2.map(([, i]) => partName({ parts }, i)).join(', ')}: parts like this are often printed in their own key. If it clashes with the rest, select its notes and move them up or down.`);
  if (extra && away) notes.push(`The number of staves changes from line to line, so only the ${uses.length === 1 ? 'top staff' : 'piano staves'} came in.`);
  if (oddClef) notes.push('Some notes are written in a clef Sharp doesn\'t use there. They have the right pitch but may sit on extra lines.');
  if (!tempos.length) notes.push('There was no tempo on the page, so it\'s set to 100. You can change it with the Tempo button.');
  pages1(own, 'In #, the notes don\'t add up to the time signature, so it got its own.');
  return { score, notes };
}

/** Name the instruments from what is printed beside them. */
function instrumentsFrom(groups: { rows: number[]; name: string }[], forOrgan: boolean, drums: Set<number>): { parts: Part[]; unsure: boolean } {
  let unsure = false;
  const parts = groups.map(({ rows, name }): Part => {
    const n = rows.length, seen = name ? guessInstrument(name) : null;
    if (n === 1 && drums.has(rows[0])) return { inst: seen?.kit ? seen.id : /perc/i.test(name) ? 'percussion' : 'drums', ...(name && groups.length > 1 && name.toLowerCase() !== (seen?.kit ? seen.name.toLowerCase() : '') ? { name } : {}) };
    if (!seen && (groups.length > 1 && n === 1)) unsure = true;
    // Apps without an organ of their own print "Piano" beside three staves, but the heading says what it is.
    const inst = seen && !(seen.id === 'piano' && n === 3 && forOrgan) ? seen : instrument(n === 3 ? 'organ' : 'piano');
    const p: Part = { inst: inst.id };
    if (n !== inst.staves.length && !(groups.length === 1 && n === 1 && !seen)) p.staves = n;
    if (name && groups.length > 1 && name.toLowerCase() !== inst.name.toLowerCase() && !(inst.id === 'organ' && seen?.id === 'piano')) p.name = name;
    return p;
  });
  return { parts, unsure };
}

function marksOf(m: Set<string>): { marks?: Mark[] } {
  if (m.has('tenuto') && m.has('staccato')) { m.delete('tenuto'); m.delete('staccato'); m.add('portato'); }
  const out: Mark[] = [];
  for (const g of [['portato', 'staccatissimo', 'staccato', 'tenuto'], ['marcato', 'accent'], ['trill', 'mordent', 'lowerMordent', 'turn'], ['fermata'], ['rollDown', 'roll'], ['shake', 'trem3', 'trem2', 'trem1']] as Mark[][]) { const k = g.find((x) => m.has(x)); if (k) out.push(k); }
  return out.length ? { marks: out } : {};
}
