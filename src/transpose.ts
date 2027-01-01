// Moving the whole piece to another key: notes, key signatures and chord symbols together.
import { moveChord } from './chords';
import { at, kitOf, keyShift, layout, measureAt, measureStarts, staffOf, type Note, type Score } from './model';
import { context, spell } from './notate';

const LOF = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const place = (x: { step: string; alter: number }) => LOF.indexOf(x.step) - 1 + 7 * x.alter;
const mod = (a: number, b: number) => ((a % b) + b) % b;
const inside = (f: number) => (f > 7 ? f - 12 : f < -7 ? f + 12 : f);

/** How far notes move between two keys, in half steps. */
export const halfSteps = (from: number, to: number, up: boolean) => { const n = mod((to - from) * 7, 12); return up || !n ? n : n - 12; };

/** Null when a note would end up beyond the ends of a piano. */
export function toKey(s: Score, from: number, to: number, up: boolean): Score | null {
  const by = halfSteps(from, to, up), st = measureStarts(s), staves = layout(s), keyIn = (f: number) => inside(f + to - from);
  if (from === to) return s;
  let fits = true;
  const move = (p: number) => { if (p + by < 21 || p + by > 108) fits = false; return p + by; };
  const events = s.events.map((e) => {
    if (kitOf(s, e.v)) return e;
    const x = staves[staffOf(e.v)], f = at(s.keys, measureAt(st, e.start)).fifths, g = keyIn(f), was = f + keyShift(x, f), now = g + keyShift(x, g);
    const notes = e.notes.map(({ flip, str: _, ...n }): Note => {
      const p = move(n.p), want = place(spell(n.p + x.up, was, flip)) + now - was, plain = place(spell(p + x.up, now));
      return { ...n, p, ...(plain !== want && place(spell(p + x.up, now, true)) === want ? { flip: true } : {}) };
    });
    return { ...e, notes, ...(e.grace ? { grace: { ...e.grace, notes: e.grace.notes.map(move) } } : {}) };
  });
  if (!fits) return null;
  return { ...s, events, keys: s.keys.map((k) => ({ ...k, fifths: keyIn(k.fifths) })), ...(s.chords ? { chords: s.chords.map((c) => { const f = at(s.keys, measureAt(st, c.t)).fifths; return { ...c, name: moveChord(c.name, keyIn(f) - f) }; }) } : {}) };
}

/**
 * After a change to an 8va or the like: every note stays where it was on the page, and sounds in another octave where the line came or went.
 * by: how far each of those notes moved, in half steps. Null when a piano has no such keys.
 */
export function stayPut(was: Score, now: Score): { score: Score; by: Map<string, number> } | null {
  const a = context(was).shift, b = context(now).shift, by = new Map<string, number>(); let fits = true;
  const events = now.events.map((e) => {
    const d = kitOf(now, e.v) ? 0 : 12 * (b(e) - a(e)); if (!d) return e;
    const move = (p: number) => { if (p + d < 21 || p + d > 108) fits = false; return p + d; }; by.set(e.id, d);
    return { ...e, notes: e.notes.map(({ str: _, ...n }): Note => ({ ...n, p: move(n.p) })), ...(e.grace ? { grace: { ...e.grace, notes: e.grace.notes.map(move) } } : {}) };
  });
  return fits ? { score: by.size ? { ...now, events } : now, by } : null;
}
