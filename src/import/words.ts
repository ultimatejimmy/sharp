// The words on a page of music: chord symbols, lyrics, names of sections and directions.
import { NONE, parseChord } from '../chords';
import { VERSES } from '../lyrics';
import type { Char, Shape } from './pdf';

/** A piece of text without gaps. */
export interface Word { s: string; x0: number; x1: number; y: number; size: number; font: string }
export interface Rule { x0: number; x1: number; y: number }
/** An accidental drawn as a music symbol. */
export interface Accidental { name: string; x0: number; x1: number; y: number }
/** A note words can go under. */
export interface Under { x0: number; cx: number; staff: number; rest: boolean; up: boolean | null; words?: string[] }

const SIGN: Record<string, string> = { flat: 'b', sharp: '#', dflat: 'bb', dsharp: '##', natural: '' };
export const slanted = (font: string) => /ital|obliq|slant/i.test(font);

/** Every word on the page, split at spaces and gaps. */
export function wordsOf(chars: Char[]): Word[] {
  const out: Word[] = []; let w: Word | null = null;
  for (const c of chars) {
    const n = c.c.charCodeAt(0); if (n >= 0xe000 && n < 0xf800) { w = null; continue; }
    const s = c.c.normalize('NFKC').replace('\ufffd', ''); if (!s.trim()) { w = null; continue; }
    if (w && w.font === c.font && Math.abs(w.size - c.size) < 0.1 && Math.abs(w.y - c.y) < c.size * 0.08 && c.x > w.x1 - c.size * 0.4 && c.x < w.x1 + c.size * 0.13) { w.s += s; w.x1 = Math.max(w.x1, c.x + c.w); }
    else { w = { s, x0: c.x, x1: c.x + c.w, y: c.y, size: c.size, font: c.font }; out.push(w); }
  }
  return out;
}

export interface Named { name: string; x0: number; used: Word[] }
/** Chord symbols among some words. Their sharps and flats may be music symbols, and the parts may differ in size and height. */
export function chordsIn(words: Word[], signs: Accidental[]): Named[] {
  type Bit = { s: string; x0: number; x1: number; y: number; w?: Word };
  const bits: Bit[] = [...words.map((w) => ({ s: w.s, x0: w.x0, x1: w.x1, y: w.y, w })), ...signs.flatMap((g) => (g.name in SIGN ? [{ s: SIGN[g.name], x0: g.x0, x1: g.x1, y: g.y }] : []))].sort((a, b) => a.x0 - b.x0);
  const out: Named[] = [], taken = new Set<Bit>(), grow = (first: Bit): Bit[] => {
    const l = [first], size = first.w!.size;
    for (let end = first.x1; ;) {
      const next = bits.find((b) => !l.includes(b) && !taken.has(b) && b.x0 > first.x0 && b.x0 - end > -size * 0.25 && b.x0 - end < size * 0.3 && Math.abs(b.y - first.y) < size * (b.w ? 0.65 : 1));
      if (!next) return l; l.push(next); end = Math.max(end, next.x1);
    }
  };
  const read = (l: Bit[]) => parseChord(l.map((b) => b.s).join(''));
  for (const b of bits) {
    if (taken.has(b) || !b.w || !/^\(?[A-GN]/.test(b.s)) continue;
    const l = grow(b), name = read(l); if (!name) continue;
    // Part of a sentence, like "A little slower".
    const size = b.w.size, end = Math.max(...l.map((q) => q.x1)), beside = words.filter((w) => !l.some((q) => q.w === w) && Math.abs(w.y - b.y) < size * 0.2 && ((w.x0 >= end && w.x0 - end < size * 0.5) || (w.x1 <= b.x0 && b.x0 - w.x1 < size * 0.5)));
    if (name !== NONE && beside.some((w) => !parseChord(w.s) && /\p{L}/u.test(w.s) && !signs.some((g) => g.x0 >= w.x0 && g.x0 < w.x1 + size))) continue;
    for (const q of l) taken.add(q); out.push({ name, x0: b.x0, used: l.flatMap((q) => (q.w ? [q.w] : [])) });
  }
  return out;
}

export interface Frame { x0: number; x1: number; y0: number; y1: number }
/** Boxes drawn around a few words. */
export const framesOf = (shapes: Shape[], sp: number): Frame[] => shapes.filter((s) => (s.fill ? s.subs === 2 : s.subs === 1) && s.pts.length >= 8 && s.y1 - s.y0 > sp * 1.4 && s.y1 - s.y0 < sp * 6 && s.x1 - s.x0 > sp * 1.2 && s.x1 - s.x0 < sp * 60);
export const boxed = (f: Frame, words: Word[]) => words.filter((w) => w.x0 > f.x0 - 0.5 && w.x1 < f.x1 + 0.5 && w.y > f.y0 && w.y - w.size * 0.4 < f.y1);

/** Lyrics under one staff. Where two voices share it, they belong to the upper one.
 *  known: how lyrics have looked so far in this file, so that a line with a single word is recognised too. */
export function lyricsUnder(words: Word[], rules: Rule[], notes: Under[], sp: number, known: Set<string>): Word[] {
  const rows: Word[][] = [], heads = notes.filter((c) => !c.rest), mine = heads.filter((c) => c.up !== false || !heads.some((q) => q.up && Math.abs(q.cx - c.cx) < sp * 0.7)).sort((a, b) => a.cx - b.cx), first = mine[0]?.cx ?? 0;
  for (const w of [...words].sort((a, b) => a.y - b.y)) { const r = rows.find((q) => Math.abs(q[0].y - w.y) < w.size * 0.25 && Math.abs(q[0].size - w.size) < 0.6); if (r) r.push(w); else rows.push([w]); }
  const look = (w: Word) => `${w.font}/${Math.round(w.size * 2)}`, used: Word[] = [];
  let n = 0;
  for (const row of rows) {
    row.sort((a, b) => a.x0 - b.x0);
    type Sung = { s: string; x0: number; x1: number; join: boolean; hold: number; on?: Under };
    const { y, size } = row[0], list: Sung[] = [], near = rules.filter((h) => h.y > y - size * 0.6 && h.y < y + size * 0.3).sort((a, b) => a.x0 - b.x0);
    for (const w of row) {
      const last = list.at(-1);
      if (/^[-‐‑–—]+$/.test(w.s)) { if (last) last.join = true; continue; }
      if (/^_+$/.test(w.s)) { if (last) last.hold = w.x1; continue; }
      if (/^\d+[.)]?$/.test(w.s)) continue; // the number of a verse
      const t = /^(.*?)([-‐‑–—]*)(_*)$/.exec(w.s)!, parts = t[1].split(/(?<=[^-‐‑–—])[-‐‑–—]+(?=[^-‐‑–—])/), each = (w.x1 - w.x0) / Math.max(1, w.s.length); let at = w.x0;
      parts.forEach((p, i) => { const end = i === parts.length - 1; list.push({ s: p, x0: at, x1: at + p.length * each, join: !end || !!t[2], hold: end && t[3] ? w.x1 : 0 }); at += (p.length + 1) * each; });
    }
    const said = list.filter((w) => /\p{L}/u.test(w.s)); if (!said.length || said.filter((w) => /^[A-G]/.test(w.s) && parseChord(w.s)).length > said.length * 0.6) continue;
    let i = 0, fits = 0;
    for (const w of said) {
      const mid = (w.x0 + w.x1) / 2, cost = (c: Under) => Math.min(Math.abs(mid - c.cx), Math.abs(w.x0 - c.x0) + sp * 0.3), free = mine.slice(i), best = free.reduce<Under | null>((a, b) => (a && cost(a) <= cost(b) + (Math.abs(a.cx - b.cx) < sp ? sp * 0.3 : 0) ? a : b), null);
      if (!best || cost(best) > sp * 2.6) continue;
      if (cost(best) < sp * 1.4) fits++;
      w.on = best; const past = mine.findIndex((c) => c.cx > best.cx + sp * 0.3); i = past < 0 ? mine.length : past;
    }
    const sure = said.length >= 3 && fits >= said.length * 0.75 && (!slanted(row[0].font) || said.length >= 6);
    if (!sure && !(known.has(look(row[0])) && fits >= said.length * 0.5)) continue;
    known.add(look(row[0])); used.push(...row);
    if (n >= VERSES) continue;
    for (const [k, w] of said.entries()) {
      const next = said[k + 1], between = near.filter((h) => h.x0 > w.x1 - sp * 0.3 && h.x1 < (next?.x0 ?? Infinity) + sp * 0.3);
      // A dash halfway up joins syllables. A line along the bottom holds one.
      for (const h of between) if (h.x1 - h.x0 < sp * 0.95 || y - h.y > size * 0.16) w.join = true; else if (h.x0 - w.x1 < sp * 1.6) w.hold = Math.max(w.hold, h.x1);
    }
    const put = (c: Under, s: string) => { const l = (c.words ??= []); while (l.length <= n) l.push(''); if (!l[n]) l[n] = s; };
    for (const w of said) if (w.on) { put(w.on, w.s + (w.join ? '-' : '')); if (w.hold && !w.join) for (const c of mine) if (c.cx > w.on.cx + sp * 0.5 && c.cx < w.hold + sp * 0.9) put(c, '_'); }
    // A syllable held over from the line of music before.
    const on = near.find((h) => h.x0 < first && h.x1 > first - sp * 0.5 && h.x1 - h.x0 > sp && h.x1 < (said[0].x0 ?? Infinity) + sp * 0.3 && y - h.y <= size * 0.16);
    if (on) for (const c of mine) if (c.cx < on.x1 + sp * 0.9) put(c, '_');
    n++;
  }
  return used;
}
