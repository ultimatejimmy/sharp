// The score model.
//
// Notes are stored on a plain timeline (start + length in ticks), one lane per
// voice. Written notation - barlines, ties, rests, dots, triplets - is always
// derived from that timeline and never written back to it. That is what
// guarantees that editing one note cannot alter the rhythm of another.

import { movePins, type Video } from './video';
import type { Running } from './running';
import { TUNINGS, instrument, type Clef, type Instrument } from './instruments';
export type { Clef } from './instruments';

export const PPQ = 480;
export const SMALLEST = 30; // 64th note

/** Two voices per staff, counting staves from the top of the page: on a piano 0 and 1 are the right hand, 2 and 3 the left. */
export type VoiceId = number;
export const staffOf = (v: number) => v >> 1;
export const layerOf = (v: number) => v & 1;

export interface Note {
  p: number; // MIDI pitch
  color?: string;
  flip?: boolean; // use the other enharmonic spelling
  tie?: boolean; // held into the same pitch right after it
  str?: number; // the string it must be played on, 0 = top line of the tab
  finger?: number; // 1 to 5, thumb to little finger
}
export interface Ev {
  id: string;
  v: VoiceId;
  start: number;
  dur: number;
  notes: Note[]; // sorted low to high
  duplet?: boolean; // two in the time of three (6/8 and friends)
  one?: number; // as long as the note has this length, write it as a single note
  marks?: Mark[];
  dyn?: Dyn;
  grace?: { notes: number[]; slash: boolean };
  aTempo?: boolean;
  lyrics?: string[]; // a syllable for each verse, as described in lyrics.ts
  text?: string; // how to play it, in words
}
export const MARKS = ['staccato', 'staccatissimo', 'tenuto', 'portato', 'accent', 'marcato', 'fermata', 'trill', 'mordent', 'lowerMordent', 'turn', 'roll', 'rollDown', 'trem1', 'trem2', 'trem3', 'shake'] as const;
export type Mark = (typeof MARKS)[number];
/** Marks that cannot sit on the same note. */
const RIVALS: Mark[][] = [['staccato', 'staccatissimo', 'tenuto', 'portato'], ['accent', 'marcato'], ['trill', 'mordent', 'lowerMordent', 'turn'], ['roll', 'rollDown'], ['trem1', 'trem2', 'trem3', 'shake']];
/** The longest a written direction can be. */
export const WORDS = 80;
export const DYNS = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'sfz', 'fp'] as const;
export type Dyn = (typeof DYNS)[number];
export const LINES = ['slur', 'cresc', 'dim', 'pedal', '8va', '15ma', '8vb', '15mb', 'rit', 'accel', 'gliss'] as const;
export type LineKind = (typeof LINES)[number];
/** A line hangs on its first and last notes, so it follows them through any edit. */
export interface Line { id: string; kind: LineKind; a: string; b: string }
export const SIGNS = ['repeatStart', 'repeatEnd', 'double', 'final', 'segno', 'coda', 'toCoda', 'fine', 'dc', 'ds', 'dcFine', 'dsFine', 'dcCoda', 'dsCoda', 'ending', 'section'] as const;
export type SignKind = (typeof SIGNS)[number];
/** Belongs to a measure. An ending also has a number and a last measure, and a section has a name. */
export interface Sign { m: number; kind: SignKind; n?: number; to?: number; name?: string }
export interface TimeSig { m: number; num: number; den: number }
export interface KeySig { m: number; fifths: number }
export interface Tempo { m: number; bpm: number } // quarter notes per minute
/** From tick t on, this staff is written in this clef. Kept in ticks so it stays with the notes. */
export interface ClefChange { t: number; staff: number; clef: Clef }
/** A chord symbol, in concert pitch. In ticks too, because chords often change while a note is held. */
export interface Chord { t: number; name: string }
/** One instrument in the score. staves: when it has more or fewer than usual, like an organ without pedals. transposed: written the way its player reads it. */
export interface Part { inst: string; name?: string; staves?: number; tab?: boolean; tuning?: string; level?: number; transposed?: boolean }
/** What else is written at the top of the page, and the copyright line at its foot. */
export interface Head { subtitle?: string; arranger?: string; lyricist?: string; notes?: string; copyright?: string }
export const HEAD = ['subtitle', 'arranger', 'lyricist', 'notes', 'copyright'] as const;
/** The names to the left and right above the music. "Arranged by" is added unless it was typed. */
export function bylines(s: { composer: string; head?: Head }): { left: string[]; right: string[] } {
  const { arranger: a, lyricist: l } = s.head ?? {};
  return { left: l ? [/^(words|lyrics|text)\b/i.test(l) ? l : 'Words by ' + l] : [], right: [s.composer, a ? (/^arr(\.|anged|angement)/i.test(a) ? a : 'Arranged by ' + a) : ''].filter(Boolean) };
}
/** Sorts names found in someone else's file: "Arranged by" and "Words by" go to their own places. */
export function whoIsWho(lines: string[]): { composer: string; arranger?: string; lyricist?: string } {
  const out = { composer: [] as string[], arranger: [] as string[], lyricist: [] as string[] };
  for (const t of lines.flatMap((x) => x.split(/,\s*(?=arr(?:\.|anged)\s)/i))) {
    const a = t.match(/^arr(?:\.|anged)\s*(?:by\s+)?:?\s*(.+)/i), w = t.match(/^(?:words|lyrics|text)\s*(?:by\s+|:\s*)(.+)/i), c = t.match(/^(?:music|composed)\s*(?:by\s+|:\s*)(.+)/i);
    if (a) out.arranger.push(a[1]); else if (w) out.lyricist.push(w[1]); else out.composer.push(c ? c[1] : t);
  }
  const one = (l: string[]) => l.map((x) => x.trim()).filter(Boolean).join(', ').slice(0, 200) || undefined;
  return { composer: one(out.composer) ?? '', arranger: one(out.arranger), lyricist: one(out.lyricist) };
}
/** Only what has something in it, or nothing at all. */
/** A copyright notice for a film song can be long, and must not be cut. */
export function tidyHead(h?: Head): Head | undefined {
  const out: Head = {}; for (const k of HEAD) { const v = h?.[k]; if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, k === 'copyright' ? 2000 : k === 'notes' ? 1000 : 200); }
  return Object.keys(out).length ? out : undefined;
}

export interface Score {
  format: 1;
  id: string;
  title: string;
  composer: string;
  head?: Head;
  running?: Running; // header and footer of the printed pages
  video?: Video; // to listen to while writing
  tags?: string[];
  star?: boolean;
  measures: number;
  times: TimeSig[];
  keys: KeySig[];
  tempos: Tempo[];
  events: Ev[];
  lines?: Line[];
  signs?: Sign[];
  clefs?: ClefChange[]; // sorted; none means every staff keeps its usual clef
  chords?: Chord[]; // sorted, over the top staff
  parts?: Part[]; // top to bottom; none means one piano
  showAllRests?: boolean;
  created: number;
  updated: number;
}

// ------------------------------------------------------------- instruments ---

/** One staff on the page. i counts from the top of the page, k from the top of its instrument, which has n staves from first on. */
export interface Staff { i: number; k: number; n: number; first: number; pi: number; part: Part; inst: Instrument; clef: Clef; octave: number; label: string;
  /** What the player reads above the sound, besides octaves: semitones and fifths. eight: the octaves its clef sign shows. */
  up: number; fifths: number; eight: number }
const PIANO: Part[] = [{ inst: 'piano' }];
export const partsOf = (s: Pick<Score, 'parts'>): Part[] => (s.parts?.length ? s.parts : PIANO);
export const MAX_STAVES = 32;
/** The open strings, as tuned, from the top line of the tab down. */
export function stringsOf(p: Part): number[] | undefined {
  const usual = instrument(p.inst).strings;
  return usual?.length === 6 && p.tuning ? TUNINGS[p.tuning]?.strings ?? usual : usual;
}
const layouts = new WeakMap<Part[], Staff[]>();
/** Every staff in the score, top to bottom. */
export function layout(s: Pick<Score, 'parts'>): Staff[] {
  const parts = partsOf(s), old = layouts.get(parts); if (old) return old;
  const out: Staff[] = [];
  parts.forEach((part, pi) => {
    const inst = instrument(part.inst), n = part.staves ?? inst.staves.length, first = out.length, r = part.transposed ? inst.reads : undefined;
    for (let k = 0; k < n; k++) {
      const d = inst.staves[k] ?? { clef: 'bass' as const, octave: 0, label: '' };
      out.push({ i: first + k, k, n, first, pi, part, inst, clef: r?.clef ?? d.clef, octave: r?.octave ?? d.octave, label: d.label || (n > 1 ? `Staff ${k + 1}` : ''), up: r?.up ?? 0, fifths: r?.fifths ?? 0, eight: r ? 0 : d.octave });
    }
  });
  layouts.set(parts, out);
  return out;
}
/** An instrument as it starts out in a score. */
export const freshPart = (id: string): Part => ({ inst: id, ...(instrument(id).strings ? { tab: true } : {}), ...(instrument(id).reads ? { transposed: true } : {}) });
/** How far a staff's key signature is from everyone else's, in fifths. Eight sharps are written as four flats. */
export const keyShift = (x: Staff, fifths: number) => (fifths + x.fifths > 7 ? x.fifths - 12 : x.fifths);
export const staffInfo = (s: Pick<Score, 'parts'>, staff: number): Staff => layout(s)[staff] ?? layout(s)[0];
export const voicesOf = (s: Pick<Score, 'parts'>): VoiceId[] => layout(s).flatMap((x) => [x.i * 2, x.i * 2 + 1]);
/** What an instrument is called in this score. Two violins become Violin 1 and Violin 2. */
export function partName(s: Pick<Score, 'parts'>, pi: number, short = false): string {
  const parts = partsOf(s), p = parts[pi], inst = instrument(p.inst);
  if (p.name) return short && p.name.length > 9 ? p.name.slice(0, 8).trim() + '.' : p.name;
  const same = parts.flatMap((x, i) => (x.inst === p.inst && !x.name ? [i] : [])), base = short ? inst.short : inst.name;
  return same.length > 1 ? `${base} ${same.indexOf(pi) + 1}` : base;
}
/** A single ordinary piano is stored the way it always was. */
export const plainParts = (parts: Part[]): Part[] | undefined => (parts.length === 1 && parts[0].inst === 'piano' && Object.keys(parts[0]).every((k) => k === 'inst') ? undefined : parts);

/** Swap in a new list of instruments. from[i] is where the new list's staff i comes from; staves nothing comes from start empty. */
function rearrange(s: Score, parts: Part[], from: (number | null)[]): Score {
  const to = new Map(from.flatMap((x, i) => (x === null ? [] : [[x, i] as const])));
  const next: Score = { ...s, parts: plainParts(parts) };
  if (!next.parts) delete next.parts;
  const events = s.events.flatMap((e) => { const n = to.get(staffOf(e.v)); return n === undefined ? [] : [n === staffOf(e.v) ? e : { ...e, v: n * 2 + layerOf(e.v) }]; });
  next.clefs = s.clefs && tidyClefs(s.clefs.flatMap((c) => { const n = to.get(c.staff); return n === undefined ? [] : [{ ...c, staff: n }]; }), next);
  return withEvents(next, events);
}
const range = (a: number, n: number) => Array.from({ length: n }, (_, i) => a + i);
const stavesOf = (s: Pick<Score, 'parts'>, pi: number) => layout(s).filter((x) => x.pi === pi).map((x) => x.i);
export function addPart(s: Score, p: Part): Score {
  const parts = [...partsOf(s), p], n = layout(s).length;
  return rearrange(s, parts, [...range(0, n), ...range(0, layout({ parts }).length - n).map(() => null)]);
}
export function removePart(s: Score, pi: number): Score {
  return rearrange(s, partsOf(s).filter((_, i) => i !== pi), layout(s).filter((x) => x.pi !== pi).map((x) => x.i));
}
export function movePart(s: Score, pi: number, to: number): Score {
  const order = range(0, partsOf(s).length).filter((i) => i !== pi); order.splice(to, 0, pi);
  return rearrange(s, order.map((i) => partsOf(s)[i]), order.flatMap((i) => stavesOf(s, i)));
}
/** Change an instrument, or how many staves it has. Staves with music on them are never dropped. */
export function changePart(s: Score, pi: number, p: Part): Score {
  const own = stavesOf(s, pi), full = own.reduce((n, i, k) => (s.events.some((e) => staffOf(e.v) === i) ? k + 1 : n), 0);
  const want = p.staves ?? instrument(p.inst).staves.length, n = Math.max(want, full), usual = n === instrument(p.inst).staves.length;
  const { staves: _, ...rest } = p, part: Part = usual ? rest : { ...rest, staves: n };
  if (!instrument(p.inst).strings) delete part.tab;
  if (!instrument(p.inst).reads) delete part.transposed;
  const parts = partsOf(s).map((x, i) => (i === pi ? part : x));
  return rearrange(s, parts, parts.flatMap((_, i) => (i === pi ? range(0, n).map((k) => own[k] ?? null) : stavesOf(s, i))));
}
/** The same score with only one of its instruments, for printing a part. */
export function onlyPart(s: Score, pi: number): Score {
  const own = stavesOf(s, pi), one = rearrange(s, [{ ...partsOf(s)[pi], name: partName(s, pi) }], own);
  return { ...one, measures: s.measures };
}
/** Notes this instrument cannot play, as selection keys. */
export function outOfRange(s: Score, pi: number): string[] {
  if (instrument(partsOf(s)[pi].inst).kit) return [];
  const own = new Set(stavesOf(s, pi)), part = partsOf(s)[pi], open = stringsOf(part), [usual, hi] = instrument(part.inst).range, lo = open ? Math.min(...open) : usual;
  return s.events.flatMap((e) => (own.has(staffOf(e.v)) ? e.notes.filter((n) => n.p < lo || n.p > hi).map((n) => noteKey(e.id, n.p)) : []));
}

let counter = 0;
export const uid = () =>
  Date.now().toString(36) + (counter++).toString(36) + Math.random().toString(36).slice(2, 7);

export function newScore(p: Partial<Score> & { num?: number; den?: number; fifths?: number; bpm?: number } = {}): Score {
  const now = Date.now();
  return {
    format: 1,
    id: uid(),
    title: p.title ?? 'Untitled',
    composer: p.composer ?? '',
    measures: p.measures ?? 8,
    times: [{ m: 0, num: p.num ?? 4, den: p.den ?? 4 }],
    keys: [{ m: 0, fifths: p.fifths ?? 0 }],
    tempos: [{ m: 0, bpm: p.bpm ?? 100 }],
    events: [],
    ...(tidyHead(p.head) ? { head: tidyHead(p.head) } : {}),
    ...(p.running ? { running: p.running } : {}),
    ...(p.parts && plainParts(p.parts) ? { parts: p.parts } : {}),
    created: now,
    updated: now,
  };
}

export function at<T extends { m: number }>(list: T[], m: number): T {
  let r = list[0];
  for (const x of list) if (x.m <= m) r = x;
  return r;
}
export const measureLen = (t: { num: number; den: number }) => (t.num * PPQ * 4) / t.den;
export const isCompound = (t: { num: number; den: number }) => t.den >= 8 && t.num % 3 === 0;
/** Length of one felt beat. */
export const beatLen = (t: { num: number; den: number }) =>
  isCompound(t) ? (PPQ * 4 * 3) / t.den : Math.min(PPQ, (PPQ * 4) / t.den);

/** Start tick of every measure, plus the end of the last one. */
export function measureStarts(s: Pick<Score, 'measures' | 'times'>): number[] {
  const out = [0];
  for (let m = 0; m < s.measures; m++) out.push(out[m] + measureLen(at(s.times, m)));
  return out;
}
export function measureAt(starts: number[], tick: number): number {
  let lo = 0, hi = starts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= tick) lo = mid; else hi = mid - 1;
  }
  return lo;
}

const byTime = (a: Ev, b: Ev) => a.start - b.start || a.v - b.v;
export const endOf = (e: Ev) => e.start + e.dur;

function withEvents(s: Score, events: Ev[]): Score {
  events = events.filter((e) => e.notes.length > 0 && e.dur > 0).sort(byTime);
  const out: Score = { ...s, events };
  if (s.lines?.length) out.lines = rehang(s, events);
  return growToFit(out);
}
/** Keep every line attached when the note at one end of it goes away. */
function rehang(old: Score, events: Ev[]): Line[] {
  const now = new Set(events.map((e) => e.id));
  if (old.lines!.every((l) => now.has(l.a) && now.has(l.b))) return old.lines!;
  const was = new Map(old.events.map((e) => [e.id, e]));
  const out: Line[] = [];
  for (const l of old.lines!) {
    if (now.has(l.a) && now.has(l.b)) { out.push(l); continue; }
    const a = was.get(l.a), b = was.get(l.b);
    if (!a || !b) continue;
    const left = old.events.filter((e) => now.has(e.id) && e.start >= a.start && e.start <= b.start && staffOf(e.v) === staffOf(a.v));
    if (!left.length || (l.kind === 'slur' && left.length < 2)) continue;
    out.push({ ...l, a: now.has(l.a) ? l.a : left[0].id, b: now.has(l.b) ? l.b : left[left.length - 1].id });
  }
  return out;
}

export interface Placed extends Line { from: Ev; to: Ev; start: number; end: number; staff: number }
/** Lines with their notes looked up, in playing order. */
export function placedLines(s: Score): Placed[] {
  if (!s.lines?.length) return [];
  const by = new Map(s.events.map((e) => [e.id, e]));
  return s.lines.flatMap((l) => {
    let a = by.get(l.a), b = by.get(l.b);
    if (!a || !b) return [];
    if (b.start < a.start) [a, b] = [b, a];
    return [{ ...l, from: a, to: b, start: a.start, end: endOf(b), staff: staffOf(a.v) }];
  }).sort((x, y) => x.start - y.start);
}

export interface Ties { out: Set<string>; into: Set<string> }
/** Ties that really join: the same pitch must follow directly in the same voice. */
export function findTies(events: Ev[]): Ties {
  const out = new Set<string>(), into = new Set<string>();
  if (!events.some((e) => e.notes.some((n) => n.tie))) return { out, into };
  const at = new Map(events.map((e) => [e.v + '/' + e.start, e]));
  for (const e of events) for (const n of e.notes) if (n.tie) {
    const next = at.get(e.v + '/' + endOf(e));
    if (next?.notes.some((x) => x.p === n.p)) { out.add(noteKey(e.id, n.p)); into.add(noteKey(next.id, n.p)); }
  }
  return { out, into };
}

function growToFit(s: Score): Score {
  const end = s.events.reduce((x, e) => Math.max(x, endOf(e)), 0);
  let { measures } = s;
  let total = measureStarts(s)[measures];
  while (total < end) total += measureLen(at(s.times, measures++));
  return measures === s.measures ? s : { ...s, measures };
}

/** Clear [from, to) in one voice. Notes ringing into the range are shortened. */
export function clearRange(s: Score, v: VoiceId, from: number, to: number): Score {
  const events: Ev[] = [];
  for (const e of s.events) {
    if (e.v !== v || e.start >= to || endOf(e) <= from) events.push(e);
    else if (e.start < from) events.push({ ...e, dur: from - e.start });
  }
  return withEvents(s, events);
}

/** Put events in the score, replacing only what they cover in their own voice. */
export function placeEvents(s: Score, evs: Ev[]): Score {
  let out = s;
  for (const v of new Set(evs.map((e) => e.v))) {
    const mine = evs.filter((e) => e.v === v);
    if (!mine.length) continue;
    const from = Math.min(...mine.map((e) => e.start));
    const to = Math.max(...mine.map(endOf));
    out = clearRange(out, v, from, to);
  }
  return withEvents(out, [...out.events, ...evs]);
}

/** The next beat after this moment. */
export function beatEnd(s: Score, t: number): number {
  const st = measureStarts(s), m = measureAt(st, t), from = st[m], beat = beatLen(at(s.times, m));
  return Math.min(from + (Math.floor((t - from) / beat) + 1) * beat, t < st[m + 1] ? st[m + 1] : Infinity);
}
/**
 * Write drum hits over whatever is there, the way a drummer adds a part: hits that fall together join, and nothing is wiped.
 * A hit without a length lasts until the next one, or until the beat is over.
 */
export function layHits(s: Score, v: VoiceId, hits: { start: number; dur?: number; notes: Note[] }[]): { score: Score; ids: Set<string> } {
  const mine = new Map(s.events.filter((e) => e.v === v).map((e) => [e.start, e])), ids = new Set<string>(), fresh = new Set<number>();
  for (const h of hits) {
    const old = mine.get(h.start);
    if (old) mine.set(h.start, { ...old, notes: mergeNotes(old.notes, h.notes) });
    else { fresh.add(h.start); mine.set(h.start, { id: uid(), v, start: h.start, dur: h.dur ?? beatEnd(s, h.start) - h.start, notes: mergeNotes([], h.notes) }); }
    ids.add(mine.get(h.start)!.id);
  }
  const all = [...mine.values()].sort((a, b) => a.start - b.start).map((e, i, l) => (i + 1 < l.length && endOf(e) > l[i + 1].start ? { ...e, dur: l[i + 1].start - e.start } : e));
  return { score: withEvents(s, [...s.events.filter((e) => e.v !== v), ...all]), ids };
}

/** Add a pitch to the chord that starts exactly here, if there is one. */
export function addToChord(s: Score, id: string, notes: Note[]): Score {
  return withEvents(s, s.events.map((e) => (e.id === id ? { ...e, notes: mergeNotes(e.notes, notes) } : e)));
}
export function mergeNotes(a: Note[], b: Note[]): Note[] {
  const m = new Map<number, Note>();
  for (const n of [...a, ...b]) if (!m.has(n.p)) m.set(n.p, n);
  return [...m.values()].sort((x, y) => x.p - y.p);
}

// ------------------------------------------------------------------ clefs ---

/** The clef a staff is written in at a tick. */
export function clefAt(s: Pick<Score, 'clefs' | 'parts'>, staff: number, t: number): Clef {
  let r = staffInfo(s, staff).clef;
  for (const c of s.clefs ?? []) if (c.staff === staff && c.t <= t) r = c.clef;
  return r;
}
/** Sort, and drop changes that change nothing. Of two at one moment, the later in the list wins. */
export function tidyClefs(list: ClefChange[], s: Pick<Score, 'parts'>): ClefChange[] | undefined {
  const out: ClefChange[] = [];
  for (const { i: staff, clef: home, inst } of layout(s)) {
    if (inst.kit) continue; // drums have one clef
    const at = new Map(list.filter((c) => c.staff === staff && c.clef !== 'percussion').map((c) => [c.t, c]));
    let now = home;
    for (const c of [...at.values()].sort((a, b) => a.t - b.t)) if (c.clef !== now) { out.push(c); now = c.clef; }
  }
  return out.length ? out.sort((a, b) => a.t - b.t || a.staff - b.staff) : undefined;
}
/** Write a staff in this clef from one tick to another, or until its next clef change. */
export function setClef(s: Score, staff: number, from: number, to: number | null, clef: Clef): Score {
  const list = s.clefs ?? [], end = to ?? from + 1;
  const kept = list.filter((c) => c.staff !== staff || c.t < from || c.t >= end);
  const back: ClefChange[] = to === null ? [] : [{ t: to, staff, clef: clefAt(s, staff, to) }];
  return { ...s, clefs: tidyClefs([...kept, { t: from, staff, clef }, ...back], s) };
}

/** Put a chord symbol at a tick, or take it away. */
export function setChord(s: Score, t: number, name: string | null): Score {
  const { chords, ...r } = s, list = [...(chords ?? []).filter((c) => c.t !== t), ...(name ? [{ t, name }] : [])].sort((a, b) => a.t - b.t);
  return list.length ? { ...r, chords: list } : r;
}

// ---------------------------------------------------------------- lengths ---

const offGrid = (t: number) => t % SMALLEST !== 0;

/**
 * Change the start/length of a run of notes in one voice.
 * shift = true:  later notes move to make room (or close the gap).
 * shift = false: nothing else moves. Returns null if there is no room.
 */
function retime(s: Score, v: VoiceId, changes: Map<string, { start: number; dur: number }>, shift: boolean): Score | null {
  const lane = s.events.filter((e) => e.v === v).sort(byTime);
  const touched = lane.filter((e) => changes.has(e.id));
  if (!touched.length) return s;
  const oldEnd = Math.max(...touched.map(endOf));
  const newEnd = Math.max(...touched.map((e) => { const c = changes.get(e.id)!; return c.start + c.dur; }));
  const later = lane.filter((e) => !changes.has(e.id) && e.start >= oldEnd);
  const moved = new Map<string, number>();

  if (later.length && newEnd > later[0].start) {
    if (!shift) return null;
    // Push only as far as needed: the first gap soaks it up.
    let edge = newEnd;
    const triplets = later.some((e) => offGrid(e.start) || offGrid(e.dur) || e.duplet);
    const whole = later.some((e) => e.duplet) ? 720 : PPQ;
    for (const e of later) {
      if (e.start >= edge) break;
      let d = edge - e.start;
      if (triplets) d = Math.ceil(d / whole) * whole; // keep triplets intact
      moved.set(e.id, d);
      edge = e.start + d + e.dur;
    }
  } else if (shift && newEnd < oldEnd && later.length && later[0].start === oldEnd) {
    // Shortened: the notes joined on behind close up.
    const run: Ev[] = [];
    let edge = oldEnd;
    for (const e of later) { if (e.start !== edge) break; run.push(e); edge = endOf(e); }
    let d = oldEnd - newEnd;
    if (run.some((e) => offGrid(e.start) || offGrid(e.dur))) d = Math.floor(d / PPQ) * PPQ;
    if (d) for (const e of run) moved.set(e.id, -d);
  }
  return withEvents(s, s.events.map((e) => {
    const c = changes.get(e.id);
    if (c) return { ...e, ...c };
    const d = moved.get(e.id);
    return d ? { ...e, start: e.start + d } : e;
  }));
}

export function setDuration(s: Score, ids: Set<string>, dur: number, shift: boolean, duplet = false): Score | null {
  let out: Score | null = s;
  if (s.events.some((e) => ids.has(e.id) && !!e.duplet !== duplet))
    out = { ...s, events: s.events.map((e) => { if (!ids.has(e.id)) return e; const { duplet: _, ...r } = e; return duplet ? { ...r, duplet } : r; }) };
  // Later notes may move as we go, so look each one up afresh.
  for (const id of s.events.filter((e) => ids.has(e.id)).map((e) => e.id)) {
    const e: Ev = out!.events.find((x) => x.id === id)!;
    out = retime(out!, e.v, new Map([[id, { start: e.start, dur }]]), shift);
    if (!out) return null;
  }
  return out;
}

/** Double or halve a passage, rhythm and all. */
export function scaleTime(s: Score, ids: Set<string>, factor: number, shift: boolean): Score | null {
  let out: Score | null = s;
  const picked = s.events.filter((e) => ids.has(e.id));
  if (!picked.length) return s;
  if (factor < 1 && picked.some((e) => e.dur * factor < SMALLEST || !Number.isInteger(e.dur * factor))) return null;
  const s0 = Math.min(...picked.map((e) => e.start));
  for (const v of new Set(picked.map((e) => e.v))) {
    const mine = picked.filter((e) => e.v === v);
    if (!mine.length) continue;
    const ch = new Map(mine.map((e) => [e.id, { start: s0 + (e.start - s0) * factor, dur: e.dur * factor }]));
    // Unselected notes sitting inside the passage would collide.
    const lo = mine[0].start, hi = Math.max(...mine.map(endOf));
    if (out!.events.some((e) => e.v === v && !ids.has(e.id) && e.start < hi && endOf(e) > lo)) return null;
    out = retime(out!, v, ch, shift);
    if (!out) return null;
  }
  return out;
}

// ------------------------------------------------------- note-level edits ---

export const noteKey = (id: string, p: number) => id + ':' + p;
export type Sel = Set<string>;
export const selEvents = (sel: Sel) => new Set([...sel].map((k) => k.slice(0, k.lastIndexOf(':'))));

export function mapNotes(s: Score, sel: Sel, fn: (n: Note, e: Ev) => Note | null): { score: Score; sel: Sel } {
  const next: Sel = new Set();
  const events = s.events.map((e) => {
    if (!e.notes.some((n) => sel.has(noteKey(e.id, n.p)))) return e;
    const kept: Note[] = [], changed: Note[] = [];
    for (const n of e.notes) {
      if (!sel.has(noteKey(e.id, n.p))) { kept.push(n); continue; }
      const r = fn(n, e);
      if (r) { changed.push(r); next.add(noteKey(e.id, r.p)); }
    }
    return { ...e, notes: mergeNotes(changed, kept) };
  });
  return { score: withEvents(s, events), sel: next };
}

/** The kit a voice is written for, when it is drums. */
export const kitOf = (s: Pick<Score, 'parts'>, v: VoiceId) => staffInfo(s, staffOf(v)).inst.kit;

/** Move the selected notes to another voice, merging into matching chords. */
export function moveToVoice(s: Score, sel: Sel, v: VoiceId): { score: Score; sel: Sel } | null {
  const lifted: Ev[] = [];
  for (const e of s.events) {
    const notes = e.notes.filter((n) => sel.has(noteKey(e.id, n.p)));
    // A note that moves whole keeps its identity, and so its slurs and other lines.
    if (!notes.length || e.v === v) continue;
    // Only a whole chord takes its words along.
    const whole = notes.length === e.notes.length, { lyrics, ...r } = e;
    lifted.push({ ...r, ...(whole && lyrics ? { lyrics } : {}), id: whole ? e.id : uid(), v, notes });
  }
  if (!lifted.length) return { score: s, sel };
  const rest = s.events.flatMap((e) => {
    if (e.v === v) return [e];
    const notes = e.notes.filter((n) => !sel.has(noteKey(e.id, n.p)));
    return notes.length ? [notes.length === e.notes.length ? e : { ...e, notes }] : [];
  });
  let out: Score = { ...s, events: rest, lines: undefined };
  const next: Sel = new Set([...sel].filter((k) => s.events.some((e) => e.v === v && k.startsWith(e.id + ':'))));
  for (const e of lifted) {
    const clash = out.events.filter((x) => x.v === v && x.start < endOf(e) && endOf(x) > e.start);
    if (clash.length === 0) out = withEvents(out, [...out.events, e]);
    else if (clash.length === 1 && clash[0].start === e.start && clash[0].dur === e.dur) {
      out = addToChord(out, clash[0].id, e.notes);
      e.id = clash[0].id;
    } else return null;
    for (const n of e.notes) next.add(noteKey(e.id, n.p));
  }
  return { score: withEvents(s, out.events), sel: next };
}

/** Move the selected notes to another staff, using its free voice if one is taken. */
export function moveToStaff(s: Score, sel: Sel, staff: number): { score: Score; sel: Sel } | null {
  let out = s;
  const next: Sel = new Set();
  const voiceOf = new Map(s.events.map((e) => [e.id, e.v]));
  const from = (k: string) => voiceOf.get(k.slice(0, k.lastIndexOf(':')));
  for (const k of sel) if (staffOf(from(k) ?? 0) === staff) next.add(k);
  for (const v of voicesOf(s)) {
    if (staffOf(v) === staff) continue;
    const mine = new Set([...sel].filter((k) => from(k) === v));
    if (!mine.size) continue;
    const to = staff * 2 + layerOf(v);
    const r = moveToVoice(out, mine, to) ?? moveToVoice(out, mine, to ^ 1);
    if (!r) return null;
    out = r.score;
    for (const k of r.sel) next.add(k);
  }
  return { score: out, sel: next };
}

// ---------------------------------------------------------------- measures ---

const shiftMarks = <T extends { m: number }>(list: T[], fromM: number, d: number): T[] =>
  list.map((x) => (x.m >= fromM && x.m > 0 ? { ...x, m: x.m + d } : x));

const moveSigns = (s: Score, fn: (m: number) => number | null): { signs?: Sign[] } => (!s.signs ? {} : {
  signs: s.signs.flatMap((x) => {
    const m = fn(x.m), to = x.to === undefined ? undefined : fn(x.to);
    if (x.to !== undefined) { // an ending shrinks rather than vanishing
      const a = m ?? x.m, b = to ?? x.to - 1;
      return b >= a ? [{ ...x, m: a, to: b }] : [];
    }
    return m === null ? [] : [{ ...x, m }];
  }),
});

export function insertMeasure(s: Score, m: number): Score {
  const start = measureStarts(s)[m];
  const len = measureLen(at(s.times, m));
  const events = s.events.map((e) =>
    e.start >= start ? { ...e, start: e.start + len } : endOf(e) > start ? { ...e, dur: start - e.start } : e);
  const next = m + 1; // marks on the measure itself stay on the new one
  return withEvents({
    ...s, measures: s.measures + 1, ...moveSigns(s, (x) => (x >= m ? x + 1 : x)), ...(s.video ? { video: movePins(s.video, (x) => (x >= m ? x + 1 : x)) } : {}),
    clefs: s.clefs?.map((c) => (c.t > start ? { ...c, t: c.t + len } : c)),
    ...(s.chords ? { chords: s.chords.map((c) => (c.t >= start ? { ...c, t: c.t + len } : c)) } : {}),
    times: shiftMarks(s.times, next, 1), keys: shiftMarks(s.keys, next, 1), tempos: shiftMarks(s.tempos, next, 1),
  }, events);
}

export function deleteMeasure(s: Score, m: number): Score {
  if (s.measures <= 1) return { ...s, events: [], clefs: undefined, chords: undefined };
  const st = measureStarts(s), a = st[m], b = st[m + 1];
  const events: Ev[] = [];
  for (const e of s.events) {
    if (e.start >= b) events.push({ ...e, start: e.start - (b - a) });
    else if (e.start >= a) continue;
    else events.push(endOf(e) > a ? { ...e, dur: a - e.start } : e);
  }
  const drop = <T extends { m: number }>(list: T[]): T[] => {
    // A mark on the deleted measure passes to the measure that takes its place.
    const byM = new Map<number, T>();
    for (const x of list) {
      const nm = x.m > m ? x.m - 1 : x.m;
      byM.set(nm, { ...x, m: nm });
    }
    return [...byM.values()].sort((x, y) => x.m - y.m);
  };
  // The clef in force after the deleted measure stays in force.
  const clefs = s.clefs && tidyClefs(s.clefs.map((c) => (c.t <= a ? c : { ...c, t: Math.max(a, c.t - (b - a)) })), s);
  const chords = s.chords?.flatMap((c) => (c.t < a ? [c] : c.t < b ? [] : [{ ...c, t: c.t - (b - a) }]));
  return withEvents({ ...s, clefs, ...(chords ? { chords } : {}), ...moveSigns(s, (x) => (x === m ? null : x > m ? x - 1 : x)), ...(s.video ? { video: movePins(s.video, (x) => (x === m ? null : x > m ? x - 1 : x)) } : {}), measures: s.measures - 1, times: drop(s.times), keys: drop(s.keys), tempos: drop(s.tempos) }, events);
}

export function setMark<T extends { m: number }>(list: T[], mark: T, same: (a: T, b: T) => boolean): T[] {
  const out = [...list.filter((x) => x.m !== mark.m), mark].sort((a, b) => a.m - b.m);
  return out.filter((x, i) => i === 0 || !same(x, out[i - 1]));
}
export const setTempo = (s: Score, m: number, bpm: number): Score =>
  ({ ...s, tempos: setMark(s.tempos, { m, bpm }, (a, b) => a.bpm === b.bpm) });
export const setKey = (s: Score, m: number, fifths: number): Score =>
  ({ ...s, keys: setMark(s.keys, { m, fifths }, (a, b) => a.fifths === b.fifths) });
export function setTime(s: Score, m: number, num: number, den: number): Score {
  const out = { ...s, times: setMark(s.times, { m, num, den }, (a, b) => a.num === b.num && a.den === b.den) };
  return growToFit(out);
}

// ------------------------------------------------------------------- time ---

/** Seconds from the start of the score to a tick. */
export function tickToSec(s: Score, tick: number): number {
  const st = measureStarts(s);
  let sec = 0;
  for (let i = 0; i < s.tempos.length; i++) {
    const a = st[Math.min(s.tempos[i].m, s.measures)];
    const b = i + 1 < s.tempos.length ? st[Math.min(s.tempos[i + 1].m, s.measures)] : Infinity;
    if (tick <= a) break;
    sec += ((Math.min(tick, b) - a) / PPQ) * (60 / s.tempos[i].bpm);
  }
  return sec;
}
export function secToTick(s: Score, sec: number): number {
  const st = measureStarts(s);
  for (let i = 0; i < s.tempos.length; i++) {
    const a = st[Math.min(s.tempos[i].m, s.measures)];
    const b = i + 1 < s.tempos.length ? st[Math.min(s.tempos[i + 1].m, s.measures)] : Infinity;
    const len = ((b - a) / PPQ) * (60 / s.tempos[i].bpm);
    if (sec < len) return a + (sec * s.tempos[i].bpm * PPQ) / 60;
    sec -= len;
  }
  return st[s.measures];
}

// ----------------------------------------------------------------- symbols ---

/** Put a mark on every chosen note, or take it off if they all have it. */
export function toggleMark(s: Score, ids: Set<string>, mark: Mark): Score {
  const all = s.events.every((e) => !ids.has(e.id) || e.marks?.includes(mark));
  const rivals = RIVALS.find((g) => g.includes(mark)) ?? [mark];
  return { ...s, events: s.events.map((e) => {
    if (!ids.has(e.id)) return e;
    const marks = (e.marks ?? []).filter((x) => !rivals.includes(x));
    if (!all) marks.push(mark);
    const { marks: _, ...r } = e;
    return marks.length ? { ...r, marks } : r;
  }) };
}
export const patchEvent = (s: Score, id: string, p: Partial<Ev>): Score => ({ ...s, events: s.events.map((e) => {
  if (e.id !== id) return e;
  const n = { ...e, ...p };
  for (const k of Object.keys(p) as (keyof Ev)[]) if (p[k] === undefined) delete n[k];
  return n;
}) });

const FAMILY: LineKind[][] = [['slur'], ['gliss'], ['cresc', 'dim'], ['pedal'], ['8va', '15ma', '8vb', '15mb'], ['rit', 'accel']];
/** Can a line of this kind that hangs on staff x also hang on staff y? Tempo belongs to everyone, and a pedal to the whole instrument. */
const together = (s: Score, kind: LineKind, x: number, y: number) => kind === 'rit' || kind === 'accel' || x === y || (kind === 'pedal' && staffInfo(s, x).pi === staffInfo(s, y).pi);
const inTheWay = (s: Score, a: Ev, b: Ev, kind: LineKind) => {
  const family = FAMILY.find((f) => f.includes(kind))!, end = endOf(b);
  return placedLines(s).filter((l) => family.includes(l.kind) && together(s, kind, l.staff, staffOf(a.v)) && l.start < end && l.end > a.start);
};
/** The notes an end of this line can hang on. A slur stays in its voice. */
export const lineNotes = (s: Score, kind: LineKind, v: VoiceId) => s.events.filter((e) => (kind === 'slur' || kind === 'gliss' ? e.v === v : together(s, kind, staffOf(e.v), staffOf(v))));
/** Hang a line on other notes. Null where it cannot go: over another of its kind, or an octave line over drums. */
export function moveLine(s: Score, id: string, a: string, b: string): Score | null {
  const l = s.lines?.find((x) => x.id === id), from = s.events.find((e) => e.id === a), to = s.events.find((e) => e.id === b);
  if (!l || !from || !to || to.start < from.start) return null;
  if (l.kind === 'gliss') { // always runs from one note into the very next
    const lane = lineNotes(s, 'gliss', from.v), i = l.a === a && l.b !== b ? lane.indexOf(to) - 1 : lane.indexOf(from); if (!lane[i] || !lane[i + 1]) return null;
    const p = lane[i].id, q = lane[i + 1].id; if (l.a === p && l.b === q) return s;
    return kitOf(s, from.v) || s.lines!.some((x) => x.kind === 'gliss' && x.a === p) ? null : { ...s, lines: s.lines!.map((x) => (x.id === id ? { ...x, a: p, b: q } : x)) };
  }
  if (l.a === a && l.b === b) return s;
  if (l.kind === 'slur' ? a === b : inTheWay(s, from, to, l.kind).some((x) => x.id !== id)) return null;
  if (/^\d/.test(l.kind) && kitOf(s, from.v)) return null;
  return { ...s, lines: s.lines!.map((x) => (x.id === id ? { ...x, a, b } : x)) };
}
/** Carry a whole line along, so that what was over one note is now over another. It keeps its length in time. */
export function carryLine(s: Score, id: string, over: string, now: string): Score | null {
  const l = placedLines(s).find((x) => x.id === id), was = s.events.find((e) => e.id === over), to = s.events.find((e) => e.id === now);
  if (!l || !was || !to) return null;
  const goes = ['pedal', 'rit', 'accel'].includes(l.kind) ? staffOf(l.from.v) : staffOf(to.v), shift = (goes - staffOf(l.from.v)) * 2;
  let v = l.from.v + shift; if ((l.kind === 'slur' || l.kind === 'gliss') && !s.events.some((e) => e.v === v)) v ^= 1;
  const all = lineNotes(s, l.kind, v); if (!all.length) return null;
  const by = Math.max(all[0].start - l.from.start, Math.min(all[all.length - 1].start - l.to.start, to.start - was.start));
  const pick = (t: number, like: Ev, can: Ev[]) => can.reduce<Ev | null>((x, e) => { const d = x ? Math.abs(e.start - t) - Math.abs(x.start - t) : -1; return d < 0 || (!d && e.v === like.v + shift) ? e : x; }, null);
  const a = pick(l.from.start + by, l.from, all)!, b = pick(l.to.start + by, l.to, all.filter((e) => e.start >= a.start && e.start <= Math.max(a.start, l.to.start + by)));
  return b && moveLine(s, id, a.id, b.id);
}
/** Draw a line over these notes. Repeating the same line removes it. */
export function toggleLine(s: Score, a: Ev, b: Ev, kind: LineKind): Score {
  const end = endOf(b), hits = inTheWay(s, a, b, kind);
  const same = hits.find((l) => l.kind === kind && l.start === a.start && l.end === end && (!['slur', 'gliss'].includes(kind) || l.from.v === a.v));
  if (same) return { ...s, lines: s.lines!.filter((l) => l.id !== same.id) };
  // Slurs may nest and overlap; the others replace what was there.
  const gone = new Set(kind === 'slur' || kind === 'gliss' ? [] : hits.map((l) => l.id));
  return { ...s, lines: [...(s.lines ?? []).filter((l) => !gone.has(l.id)), { id: uid(), kind, a: a.id, b: b.id }] };
}

/** as: the length for a new note, when the tie runs into empty space. */
export function toggleTie(s: Score, ids: Sel, as?: { dur: number; duplet: boolean }): Score | null {
  const sorted = [...s.events].sort(byTime), at = new Map(sorted.map((e) => [e.v + '/' + e.start, e]));
  const can: string[] = [];
  let made: Ev | null = null;
  for (const e of sorted) for (const n of e.notes) {
    const k = noteKey(e.id, n.p); if (!ids.has(k)) continue;
    const next = at.get(e.v + '/' + endOf(e));
    if (next?.notes.some((x) => x.p === n.p)) can.push(k);
  }
  if (!can.length) {
    // One chord with nothing after it: hold it on into a new note of the same length.
    const picked = sorted.filter((e) => e.notes.some((n) => ids.has(noteKey(e.id, n.p))));
    const e = picked[0];
    if (picked.length !== 1 || s.events.some((x) => x.v === e.v && x.start < endOf(e) + (as?.dur ?? e.dur) && endOf(x) > endOf(e))) return null;
    const notes = e.notes.filter((n) => ids.has(noteKey(e.id, n.p)));
    made = { id: uid(), v: e.v, start: endOf(e), dur: as?.dur ?? e.dur, notes: notes.map(({ tie: _, ...n }) => n), ...((as ? as.duplet : e.duplet) ? { duplet: true } : {}) };
    for (const n of notes) can.push(noteKey(e.id, n.p));
  }
  const tied = findTies(s.events).out, on = !can.every((k) => tied.has(k)), set = new Set(can);
  const events = s.events.map((e) => (e.notes.some((n) => set.has(noteKey(e.id, n.p)))
    ? { ...e, notes: e.notes.map((n) => { if (!set.has(noteKey(e.id, n.p))) return n; const { tie: _, ...r } = n; return on ? { ...r, tie: true } : r; }) } : e));
  return withEvents(s, made ? [...events, made] : events);
}

/** Signs come and go per measure; ones that contradict each other replace each other. */
export function toggleSign(s: Score, kind: SignKind, m: number, to = m, n = 1): Score {
  const list = s.signs ?? [];
  const jumps: SignKind[] = ['dc', 'ds', 'dcFine', 'dsFine', 'dcCoda', 'dsCoda', 'fine', 'toCoda'], bars: SignKind[] = ['repeatEnd', 'double', 'final'];
  const has = list.some((x) => x.kind === kind && x.m === m && (kind !== 'ending' || (x.n === n && x.to === to)));
  const kept = list.filter((x) => {
    if (kind === 'ending') return x.kind !== 'ending' || x.to! < m || x.m > to;
    if (x.m !== m) return !((kind === 'segno' || kind === 'coda') && x.kind === kind); // only one of each
    const g = [jumps, bars].find((q) => q.includes(kind));
    return g ? !g.includes(x.kind) : x.kind !== kind;
  });
  return { ...s, signs: has ? kept : [...kept, kind === 'ending' ? { m, kind, n, to } : { m, kind }].sort((a, b) => a.m - b.m) };
}
export function clearSymbols(s: Score, ids: Set<string>): Score {
  return {
    ...s,
    events: s.events.map((e) => {
      if (!ids.has(e.id)) return e;
      const { marks: _m, dyn: _d, grace: _g, aTempo: _a, text: _t, ...r } = e;
      return { ...r, notes: r.notes.map(({ tie: _, finger: _f, ...n }) => n) };
    }),
    lines: s.lines?.filter((l) => !ids.has(l.a) && !ids.has(l.b)),
  };
}

/** Name the section that starts at this measure, or take the name away. */
export function setSection(s: Score, m: number, name: string): Score {
  const signs = [...(s.signs ?? []).filter((x) => x.kind !== 'section' || x.m !== m), ...(name.trim() ? [{ m, kind: 'section' as const, name: name.trim().slice(0, 40) }] : [])];
  return { ...s, signs: signs.sort((a, b) => a.m - b.m) };
}
export const sections = (s: Pick<Score, 'signs'>) => (s.signs ?? []).filter((x) => x.kind === 'section');

/** The note a two-note tremolo goes back and forth with: the very next one, just as long and in the same measure. Null when it can't be written that way. */
export function shakeMate(s: Pick<Score, 'times' | 'measures'>, lane: Ev[], e: Ev): Ev | null {
  const to = lane.find((x) => x.v === e.v && x.start === endOf(e)); if (!to || to.dur !== e.dur || e.duplet || to.duplet || !e.notes.length || !to.notes.length) return null;
  const st = measureStarts(s as Score), m = measureAt(st, e.start), t = e.dur * 2;
  return endOf(to) <= st[m + 1] && [1920, 960, 480, 240].some((x) => t === x || t === x * 1.5) ? to : null;
}
/** Go back and forth between two notes. One chord is split into its lowest note and the rest. Null when these notes can't. */
export function toggleShake(s: Score, ids: Set<string>): Score | null {
  const on = s.events.filter((e) => ids.has(e.id)), set = (list: Ev[], id: string, mark: boolean) => list.map((e) => { if (e.id !== id) return e; const { marks = [], ...r } = e, rest = marks.filter((x) => !/^(trem|shake)/.test(x)); if (mark) rest.push('shake'); return rest.length ? { ...r, marks: rest } : r; });
  const had = on.find((e) => e.marks?.includes('shake')) ?? s.events.find((e) => e.marks?.includes('shake') && on.some((x) => x.v === e.v && x.start === endOf(e)));
  if (had) return { ...s, events: set(s.events, had.id, false) };
  const lanes = new Set(on.map((e) => e.v)); let events = s.events;
  for (const v of lanes) {
    const mine = on.filter((e) => e.v === v);
    if (mine.length === 1 && mine[0].notes.length > 1) {
      const [e] = mine, half = e.dur / 2, { lyrics: _, ...r } = e; if (!Number.isInteger(half) || half < 120) return null;
      const second: Ev = { id: uid(), v, start: e.start + half, dur: half, notes: e.notes.slice(1).map(({ tie: _t, ...n }) => n) };
      events = events.flatMap((x) => (x === e ? [{ ...r, dur: half, notes: [e.notes[0]].map(({ tie: _t, ...n }) => n) }, second] : [x]));
      if (!shakeMate(s, events, events.find((x) => x.id === e.id)!)) return null;
      events = set(events, e.id, true);
    } else {
      if (mine.length !== 2 || shakeMate(s, s.events, mine[0]) !== mine[1]) return null;
      events = set(events, mine[0].id, true);
    }
  }
  return lanes.size ? withEvents(s, events) : null;
}

/** A dynamic or a direction carried over to another note. */
export type Tag = 'dyn' | 'text';
export function moveTag(s: Score, kind: Tag, from: string, to: string): Score {
  const x = s.events.find((e) => e.id === from)?.[kind]; if (from === to || !x || !s.events.some((e) => e.id === to)) return s;
  return patchEvent(patchEvent(s, from, { [kind]: undefined }), to, { [kind]: x });
}
