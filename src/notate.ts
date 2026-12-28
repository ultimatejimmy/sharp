// Turns the note timeline into written notation for one measure.
import { PPQ, at, beatLen, endOf, isCompound, layerOf, measureLen, staffOf, type Ev, type Note, type Score, type VoiceId, VOICES } from './model';

export interface Spelled { step: string; alter: number; octave: number }
export interface Head extends Spelled {
  p: number;
  color?: string;
  accidental: string | null; // '#', 'b', 'n', '##', 'bb' when it must be printed
  tieFrom: boolean; // tied from the previous written note
  tieTo: boolean;
}
export interface Item {
  kind: 'note' | 'rest' | 'hidden';
  start: number; // within the measure
  ticks: number; // sounding length
  type: number; // written base length in ticks: 1920, 960, 480, ...
  dots: number;
  tuplet: number; // 0 = none, otherwise group number within the voice
  ev?: Ev;
  heads: Head[];
  wholeMeasure?: boolean;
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

const TYPES = [1920, 960, 480, 240, 120, 60];
export function writable(d: number): { type: number; dots: number } | null {
  for (const t of TYPES) {
    if (d === t) return { type: t, dots: 0 };
    if (d === t * 1.5 && t > 60) return { type: t, dots: 1 };
  }
  return null;
}

interface Meter { len: number; beat: number; compound: boolean; mid: number }

/** How strong is this position? Higher is stronger. */
function strength(t: number, m: Meter): number {
  if (t % m.len === 0) return 6;
  if (m.mid && t % m.mid === 0) return 5;
  if (t % m.beat === 0) return 4;
  if (m.compound) return t % (m.beat / 3) === 0 ? 3 : t % (m.beat / 6) === 0 ? 2 : 1;
  if (t % (m.beat / 2) === 0) return 3;
  if (t % (m.beat / 4) === 0) return 2;
  return 1;
}

function readable(a: number, b: number, m: Meter, rest: boolean): boolean {
  const w = writable(b - a);
  if (!w) return false;
  let inner = 0;
  for (let t = Math.floor(a / 60) * 60 + 60; t < b; t += 60) inner = Math.max(inner, strength(t, m));
  if (rest) {
    if (w.dots && !m.compound) return false;
    if (m.compound && w.dots) return a % m.beat === 0 && (b - a) % m.beat === 0;
    // A rest must begin on a position at least as strong as anything it hides.
    return strength(a, m) > inner || inner === 0;
  }
  if (inner <= 3) return true;
  if (m.compound) return a % m.beat === 0 && b % m.beat === 0;
  if (inner === 5) return a % PPQ === 0 && b % PPQ === 0;
  return a % (m.beat / 2) === 0 && b % (m.beat / 2) === 0;
}

function split(a: number, b: number, m: Meter, rest: boolean, out: [number, number][]) {
  if (b <= a) return;
  if (readable(a, b, m, rest) || b - a <= 60) { out.push([a, b]); return; }
  let best = -1, cut = a + 60;
  for (let t = Math.floor(a / 60) * 60 + 60; t < b; t += 60) {
    const s = strength(t, m);
    if (s > best) { best = s; cut = t; }
  }
  split(a, cut, m, rest, out);
  split(cut, b, m, rest, out);
}

interface Span { a: number; b: number; ev?: Ev }

/** Regions of the measure that are written as triplets. */
function tripletRegions(bounds: number[], m: Meter): [number, number][] {
  if (m.compound || m.beat !== PPQ) return [];
  const out: [number, number][] = [];
  const odd = (a: number, b: number) => bounds.filter((t) => t > a && t < b && t % 60 !== 0);
  for (let a = 0; a < m.len; a += PPQ) {
    // Three quarter-note triplets over two beats.
    if (a % 960 === 0 && a + 960 <= m.len) {
      const inside = bounds.filter((t) => t > a && t < a + 960);
      if (inside.length && inside.includes(a + 320) && inside.every((t) => t === a + 320 || t === a + 640)) {
        out.push([a, a + 960]); a += PPQ; continue;
      }
      if (inside.length === 1 && inside[0] === a + 640) { out.push([a, a + 960]); a += PPQ; continue; }
    }
    if (odd(a, a + PPQ).length) out.push([a, a + PPQ]);
  }
  return out;
}

export function layoutVoice(evs: Ev[], from: number, meter: Meter, others: Ev[], secondary: boolean, showAll: boolean): Item[] {
  const to = from + meter.len;
  const mine = evs.filter((e) => e.start < to && endOf(e) > from).sort((x, y) => x.start - y.start);
  if (!mine.length) {
    if (secondary) return [];
    if (!others.length || showAll)
      return [{ kind: 'rest', start: 0, ticks: meter.len, type: 1920, dots: 0, tuplet: 0, heads: [], wholeMeasure: true }];
  }
  const raw: Span[] = mine.map((e) => ({ a: Math.max(0, e.start - from), b: Math.min(meter.len, endOf(e) - from), ev: e }));
  const regions = tripletRegions(raw.flatMap((x) => [x.a, x.b]), meter);
  // Inside a triplet everything sits on the triplet grid.
  const snap = (t: number) => {
    const r = regions.find(([a, b]) => t > a && t < b);
    return r ? r[0] + Math.round((t - r[0]) / 80) * 80 : Math.round(t / 60) * 60;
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
    const add = (a: number, b: number, tuplet: number) => {
      const d = b - a;
      const w = writable(tuplet ? (d * 3) / 2 : d) ?? { type: 60, dots: 0 };
      pieces.push({ kind: 'note', start: a, ticks: d, ...w, tuplet, ev: sp.ev, heads: [] });
    };
    let a = sp.a;
    while (a < sp.b) {
      const ri = regions.findIndex(([x, y]) => a >= x && a < y);
      if (ri >= 0) {
        const end = Math.min(sp.b, regions[ri][1]);
        while (a < end) {
          let d = end - a;
          while (!writable((d * 3) / 2)) d -= 80;
          add(a, a + d, ri + 1);
          a += d;
        }
      } else {
        const next = regions.map(([x]) => x).filter((x) => x > a);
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
        it.heads = sp.ev.notes.map((n: Note) => ({
          p: n.p, color: n.color, step: '', alter: 0, octave: 0, accidental: null, tieFrom, tieTo,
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

export interface MeasureView { voices: Item[][] } // indexed by VoiceId

export function notateMeasure(s: Score, m: number, start: number, evs = s.events): MeasureView {
  const time = at(s.times, m), fifths = at(s.keys, m).fifths;
  const len = measureLen(time);
  const compound = isCompound(time), beat = beatLen(time);
  const mid = !compound && len === 1920 ? 960 : 0;
  const meter: Meter = { len, beat, compound, mid };
  const here = evs.filter((e) => e.start < start + len && endOf(e) > start);
  const voices = VOICES.map((v: VoiceId) =>
    layoutVoice(here.filter((e) => e.v === v), start, meter, here.filter((e) => e.v === ((v ^ 1) as VoiceId)), layerOf(v) === 1, !!s.showAllRests));

  // Spelling and accidentals, per staff, in reading order.
  for (const staff of [0, 1]) {
    const state = new Map<string, number>();
    const items = voices.flatMap((x, v) => (staffOf(v) === staff ? x : [])).filter((i) => i.kind === 'note');
    items.sort((a, b) => a.start - b.start);
    for (const it of items) {
      it.heads.forEach((h, i) => {
        Object.assign(h, spell(h.p, fifths, it.ev!.notes[i].flip));
        const k = h.step + h.octave;
        const cur = state.get(k) ?? keyAlter(h.step, fifths);
        if (h.tieFrom) return;
        if (cur !== h.alter) { h.accidental = ACC[h.alter]; state.set(k, h.alter); }
      });
    }
  }
  return { voices };
}
