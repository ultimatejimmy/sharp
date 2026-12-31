// Turns the note timeline into written notation for one measure.
import { pieceOf, type Shape } from './drums';
import { PPQ, SMALLEST, at, clefAt, findTies, noteKey, shakeMate, placedLines, beatLen, endOf, isCompound, layerOf, measureLen, keyShift, staffOf, type Ev, type Clef, type Note, type Score, type Ties, layout, voicesOf } from './model';

export interface Spelled { step: string; alter: number; octave: number }
export interface Head extends Spelled {
  p: number;
  color?: string;
  accidental: string | null; // '#', 'b', 'n', '##', 'bb' when it must be printed
  tieFrom: boolean; // tied from the previous written note
  tieTo: boolean;
  shape?: Shape; // for drums
  shift: number; // octaves written away from the sound (8va and so on)
}
export interface Item {
  kind: 'note' | 'rest' | 'hidden';
  start: number; // within the measure
  ticks: number; // sounding length
  type: number; // written base length in ticks: 1920, 960, 480, ...
  dots: number;
  tuplet: number; // 0 = none, otherwise group number within the voice
  ratio?: [number, number]; // e.g. 3 in the time of 2
  first?: boolean; // the piece that starts the note
  last?: boolean;
  ev?: Ev;
  heads: Head[];
  wholeMeasure?: boolean;
  shake?: 0 | 1; // first or second note of a two-note tremolo: each is written as long as both together
  clef?: Clef; // the clef it is written in
  turn?: boolean; // that clef is new here and is printed before it
  grace?: { step: string; octave: number; accidental: string | null; shape?: Shape }[];
}

// --------------------------------------------------------------- spelling ---

const LOF = ['F', 'C', 'G', 'D', 'A', 'E', 'B']; // line of fifths; C = 0
const BASE: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function fromLof(l: number, p: number): Spelled {
  const i = l + 1;
  const step = LOF[((i % 7) + 7) % 7];
  const alter = Math.floor(i / 7);
  return { step, alter, octave: Math.round((p - alter - BASE[step]) / 12) - 1 };
}
export function spell(p: number, fifths: number, flip = false): Spelled {
  const pc = ((p % 12) + 12) % 12;
  let l = 0;
  for (let x = fifths - 3; x <= fifths + 8; x++) if ((((x * 7) % 12) + 12) % 12 === pc) l = x;
  if (flip) l = l > 2 ? l - 12 : l + 12;
  return fromLof(l, p);
}
export function keyAlter(step: string, fifths: number): number {
  const i = LOF.indexOf(step);
  return fifths > 0 ? (i < fifths ? 1 : 0) : 6 - i < -fifths ? -1 : 0;
}
const ACC: Record<number, string> = { [-2]: 'bb', [-1]: 'b', 0: 'n', 1: '#', 2: '##' };

// ----------------------------------------------------------------- rhythm ---

const TYPES = [1920, 960, 480, 240, 120, 60, 30];
export function writable(d: number): { type: number; dots: number } | null {
  for (const t of TYPES) {
    if (d === t) return { type: t, dots: 0 };
    if (d === t * 1.5 && t > 30) return { type: t, dots: 1 };
  }
  return null;
}

const doubled = (d: number) => { const type = TYPES.find((t) => d === t * 1.75); return type ? { type, dots: 2 } : null; };

interface Meter { len: number; beat: number; compound: boolean; mid: number }

/** How strong is this position? Higher is stronger. */
function strength(t: number, m: Meter): number {
  if (t % m.len === 0) return 6;
  if (m.mid && t % m.mid === 0) return 5;
  if (t % m.beat === 0) return 4;
  if (m.compound) return t % (m.beat / 3) === 0 ? 3 : t % (m.beat / 6) === 0 ? 2 : t % 60 === 0 ? 1 : 0;
  if (t % (m.beat / 2) === 0) return 3;
  if (t % (m.beat / 4) === 0) return 2;
  return t % 60 === 0 ? 1 : 0;
}

function readable(a: number, b: number, m: Meter, rest: boolean): boolean {
  const w = writable(b - a);
  if (!w) return false;
  let inner = -1;
  for (let t = Math.floor(a / 30) * 30 + 30; t < b; t += 30) inner = Math.max(inner, strength(t, m));
  if (rest) {
    if (w.dots && !m.compound) return false;
    if (m.compound && w.dots) return a % m.beat === 0 && (b - a) % m.beat === 0;
    // A rest must begin on a position at least as strong as anything it hides.
    return strength(a, m) > inner || inner === -1;
  }
  if (inner <= 3) return true;
  if (m.compound) return a % m.beat === 0 && b % m.beat === 0;
  if (inner === 5) return a % PPQ === 0 && b % PPQ === 0;
  return a % (m.beat / 2) === 0 && b % (m.beat / 2) === 0;
}

function split(a: number, b: number, m: Meter, rest: boolean, out: [number, number][]) {
  if (b <= a) return;
  if (readable(a, b, m, rest) || b - a <= 30) { out.push([a, b]); return; }
  let best = -1, cut = a + 30;
  for (let t = Math.floor(a / 30) * 30 + 30; t < b; t += 30) {
    const s = strength(t, m);
    if (s > best) { best = s; cut = t; }
  }
  split(a, cut, m, rest, out);
  split(cut, b, m, rest, out);
}

interface Span { a: number; b: number; ev?: Ev }

/** Regions of the measure that are written as triplets. */
interface Region { a: number; b: number; ratio: [number, number]; grid: number }
function tupletRegions(raw: Span[], m: Meter): Region[] {
  const bounds = raw.flatMap((x) => [x.a, x.b]);
  const out: Region[] = [];
  if (m.compound) {
    for (let a = 0; a < m.len; a += m.beat)
      if (raw.some((x) => x.ev?.duplet && x.a < a + m.beat && x.b > a) && bounds.some((t) => t > a && t < a + m.beat)) out.push({ a, b: a + m.beat, ratio: [2, 3], grid: 90 });
    return out;
  }
  if (m.beat !== PPQ) return [];
  const three = (a: number, b: number) => out.push({ a, b, ratio: [3, 2], grid: 40 });
  const odd = (a: number, b: number) => bounds.filter((t) => t > a && t < b && t % SMALLEST !== 0);
  for (let a = 0; a < m.len; a += PPQ) {
    // Three quarter-note triplets over two beats.
    if (a % 960 === 0 && a + 960 <= m.len) {
      const inside = bounds.filter((t) => t > a && t < a + 960);
      if (inside.length && inside.includes(a + 320) && inside.every((t) => t === a + 320 || t === a + 640)) {
        three(a, a + 960); a += PPQ; continue;
      }
      if (inside.length === 1 && inside[0] === a + 640) { three(a, a + 960); a += PPQ; continue; }
    }
    const o = odd(a, a + PPQ);
    if (!o.length) continue;
    if (o.every((t) => (t - a) % 96 === 0)) out.push({ a, b: a + PPQ, ratio: [5, 4], grid: 48 });
    else three(a, a + PPQ);
  }
  return out;
}

export function layoutVoice(evs: Ev[], from: number, meter: Meter, others: Ev[], secondary: boolean, showAll: boolean, { ties, shift, shake }: Context): Item[] {
  const to = from + meter.len;
  const mine = evs.filter((e) => e.start < to && endOf(e) > from).sort((x, y) => x.start - y.start);
  if (!mine.length) {
    if (secondary) return [];
    if (!others.length || showAll)
      return [{ kind: 'rest', start: 0, ticks: meter.len, type: 1920, dots: 0, tuplet: 0, heads: [], wholeMeasure: true }];
  }
  const raw: Span[] = mine.map((e) => ({ a: Math.max(0, e.start - from), b: Math.min(meter.len, endOf(e) - from), ev: e }));
  const regions = tupletRegions(raw, meter);
  // Inside a tuplet everything sits on that tuplet's grid.
  const snap = (t: number) => {
    const r = regions.find(({ a, b }) => t > a && t < b);
    return r ? r.a + Math.round((t - r.a) / r.grid) * r.grid : Math.round(t / SMALLEST) * SMALLEST;
  };
  const spans: Span[] = [];
  let pos = 0;
  for (const x of raw) {
    const a = Math.max(pos, snap(x.a)), b = snap(x.b);
    if (b <= a) continue;
    if (a > pos) spans.push({ a: pos, b: a });
    spans.push({ a, b, ev: x.ev });
    pos = b;
  }
  if (pos < meter.len) spans.push({ a: pos, b: meter.len });

  const items: Item[] = [];
  for (const sp of spans) {
    const pieces: Item[] = [];
    const add = (a: number, b: number, tuplet: number, ratio?: [number, number]) => {
      const d = b - a;
      const w = writable(ratio ? (d * ratio[0]) / ratio[1] : d) ?? { type: SMALLEST, dots: 0 };
      pieces.push({ kind: 'note', start: a, ticks: d, ...w, tuplet, ratio, ev: sp.ev, heads: [] });
    };
    let a = sp.a;
    const half = sp.ev && sp.b - sp.a === sp.ev.dur ? shake.get(sp.ev.id) : undefined;
    if (half !== undefined) { pieces.push({ kind: 'note', start: a, ticks: sp.b - a, ...writable(sp.ev!.dur * 2)!, tuplet: 0, ev: sp.ev, heads: [], shake: half }); a = sp.b; }
    const one = half === undefined && sp.ev?.one && sp.ev.one === sp.b - sp.a && sp.ev.one === sp.ev.dur && !regions.some((r) => r.a < sp.b && r.b > sp.a) && (writable(sp.ev.one) ?? doubled(sp.ev.one));
    if (one) { pieces.push({ kind: 'note', start: a, ticks: sp.b - a, ...one, tuplet: 0, ev: sp.ev, heads: [] }); a = sp.b; }
    while (a < sp.b) {
      const ri = regions.findIndex((r) => a >= r.a && a < r.b);
      if (ri >= 0) {
        const { b, ratio, grid } = regions[ri], end = Math.min(sp.b, b);
        while (a < end) {
          let d = end - a;
          while (d > grid && !writable((d * ratio[0]) / ratio[1])) d -= grid;
          add(a, a + d, ri + 1, ratio);
          a += d;
        }
      } else {
        const next = regions.map((r) => r.a).filter((x) => x > a);
        const end = Math.min(sp.b, ...next);
        const cuts: [number, number][] = [];
        split(a, end, meter, !sp.ev, cuts);
        for (const [x, y] of cuts) add(x, y, 0);
        a = end;
      }
    }
    for (const it of pieces) {
      if (sp.ev) {
        const first = it === pieces[0], last = it === pieces[pieces.length - 1];
        const tieFrom = !first || sp.ev.start < from;
        const tieTo = !last || endOf(sp.ev) > to;
        it.first = first && sp.ev.start >= from; it.last = last && endOf(sp.ev) <= to;
        const id = sp.ev.id, by = shift(sp.ev);
        it.heads = sp.ev.notes.map((n: Note) => ({
          p: n.p, color: n.color, step: '', alter: 0, octave: 0, accidental: null, shift: by,
          tieFrom: tieFrom || ties.into.has(noteKey(id, n.p)), tieTo: tieTo || ties.out.has(noteKey(id, n.p)),
        }));
      } else {
        // A resting voice stays invisible while the other voice is playing.
        const s0 = from + it.start, s1 = s0 + it.ticks;
        const covered = coveredBy(others, s0, s1);
        it.kind = showAll || (!secondary && !covered) ? 'rest' : 'hidden';
      }
      items.push(it);
    }
  }
  return items;
}

function coveredBy(evs: Ev[], a: number, b: number): boolean {
  let pos = a;
  for (const e of [...evs].sort((x, y) => x.start - y.start)) {
    if (endOf(e) <= pos) continue;
    if (e.start > pos) return false;
    pos = endOf(e);
    if (pos >= b) return true;
  }
  return pos >= b;
}

export interface MeasureView {
  voices: Item[][]; // indexed by VoiceId
  clefs: Clef[]; // of each staff, at the start of the measure
  ends: (Clef | null)[]; // a change to print at the end, for what comes next
}

/** What a measure needs to know about the rest of the piece. */
export interface Context { ties: Ties; shift: (e: Ev) => number; shake: Map<string, 0 | 1> }
export const OCTAVES: Record<string, number> = { '8va': 1, '15ma': 2, '8vb': -1, '15mb': -2 };
export function context(s: Score): Context {
  const oct = placedLines(s).filter((l) => OCTAVES[l.kind]), home = layout(s).map((x) => (x.inst.kit ? null : x.octave));
  const shake = new Map<string, 0 | 1>();
  for (const e of s.events) if (e.marks?.includes('shake')) { const to = shakeMate(s, s.events, e); if (to) shake.set(e.id, 0).set(to.id, 1); }
  return {
    shake, ties: findTies(s.events),
    // Guitars, basses and piccolos are written an octave away from where they sound.
    shift: (e) => { const k = staffOf(e.v), l = home[k] === null ? undefined : oct.find((x) => x.staff === k && e.start >= x.start && e.start < x.end); return (home[k] ?? 0) + (l ? OCTAVES[l.kind] : 0); },
  };
}

export function notateMeasure(s: Score, m: number, start: number, evs = s.events, ctx = context(s)): MeasureView {
  const time = at(s.times, m), fifths = at(s.keys, m).fifths;
  const len = measureLen(time);
  const compound = isCompound(time), beat = beatLen(time);
  const mid = !compound && len === 1920 ? 960 : 0;
  const meter: Meter = { len, beat, compound, mid };
  const here = evs.filter((e) => e.start < start + len && endOf(e) > start);
  const home = layout(s), staves = home.map((x) => x.i);
  const voices = voicesOf(s).map((v) =>
    layoutVoice(here.filter((e) => e.v === v), start, meter, here.filter((e) => e.v === (v ^ 1)), layerOf(v) === 1, !!s.showAllRests, ctx));

  // Spelling and accidentals, per staff, in reading order.
  for (const staff of staves) {
    const kit = home[staff].inst.kit;
    if (kit) {
      const place = (p: number) => { const x = pieceOf(kit, p); return { step: x.at[0], octave: +x.at[1], ...(x.head ? { shape: x.head } : {}) }; };
      for (const it of voices.flatMap((x, v) => (staffOf(v) === staff ? x : []))) {
        for (const h of it.heads) Object.assign(h, place(h.p));
        if (it.first && it.ev!.grace) it.grace = it.ev!.grace.notes.map((p) => ({ ...place(p), accidental: null }));
      }
      continue;
    }
    const state = new Map<string, number>(), { up } = home[staff], own = fifths + keyShift(home[staff], fifths);
    const items = voices.flatMap((x, v) => (staffOf(v) === staff ? x : [])).filter((i) => i.kind === 'note');
    items.sort((a, b) => a.start - b.start);
    for (const it of items) {
      if (it.first && it.ev!.grace) it.grace = it.ev!.grace.notes.map((p) => {
        const x = spell(p + up - 12 * ctx.shift(it.ev!), own), k = x.step + x.octave, accidental = (state.get(k) ?? keyAlter(x.step, own)) === x.alter ? null : ACC[x.alter];
        if (accidental) state.set(k, x.alter);
        return { step: x.step, octave: x.octave, accidental };
      });
      it.heads.forEach((h, i) => {
        Object.assign(h, spell(h.p + up, own, it.ev!.notes[i].flip));
        h.octave -= h.shift;
        const k = h.step + h.octave;
        const cur = state.get(k) ?? keyAlter(h.step, own);
        if (h.tieFrom) return;
        if (cur !== h.alter) { h.accidental = ACC[h.alter]; state.set(k, h.alter); }
      });
    }
  }
  // Clefs. A change is printed before the next thing written on its staff, or else at the end of the measure.
  const clefs: MeasureView['clefs'] = staves.map((x) => clefAt(s, x, start)), ends: MeasureView['ends'] = staves.map(() => null);
  for (const staff of staves) {
    const items = voices.flatMap((x, v) => (staffOf(v) === staff ? x : [])).sort((a, b) => a.start - b.start);
    let was = clefs[staff];
    for (const it of items) {
      it.clef = it.wholeMeasure ? was : clefAt(s, staff, start + it.start);
      if (it.kind === 'hidden' || it.clef === was) continue;
      it.turn = true; was = it.clef;
    }
    const next = clefAt(s, staff, start + len);
    if (next !== was) ends[staff] = next;
  }
  return { voices, clefs, ends };
}
