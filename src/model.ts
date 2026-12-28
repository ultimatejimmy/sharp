// The score model.
//
// Notes are stored on a plain timeline (start + length in ticks), one lane per
// voice. Written notation - barlines, ties, rests, dots, triplets - is always
// derived from that timeline and never written back to it. That is what
// guarantees that editing one note cannot alter the rhythm of another.

export const PPQ = 480;
export const SMALLEST = 60; // 32nd note

/** 0 = right hand voice 1, 1 = right hand voice 2, 2 = left 1, 3 = left 2 */
export type VoiceId = 0 | 1 | 2 | 3;
export const VOICES: VoiceId[] = [0, 1, 2, 3];
export const staffOf = (v: number) => v >> 1;
export const layerOf = (v: number) => v & 1;

export interface Note {
  p: number; // MIDI pitch
  color?: string;
  flip?: boolean; // use the other enharmonic spelling
}
export interface Ev {
  id: string;
  v: VoiceId;
  start: number;
  dur: number;
  notes: Note[]; // sorted low to high
}
export interface TimeSig { m: number; num: number; den: number }
export interface KeySig { m: number; fifths: number }
export interface Tempo { m: number; bpm: number } // quarter notes per minute
export interface Score {
  format: 1;
  id: string;
  title: string;
  composer: string;
  measures: number;
  times: TimeSig[];
  keys: KeySig[];
  tempos: Tempo[];
  events: Ev[];
  showAllRests?: boolean;
  created: number;
  updated: number;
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
  const out = { ...s, events };
  return growToFit(out);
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
  for (const v of VOICES) {
    const mine = evs.filter((e) => e.v === v);
    if (!mine.length) continue;
    const from = Math.min(...mine.map((e) => e.start));
    const to = Math.max(...mine.map(endOf));
    out = clearRange(out, v, from, to);
  }
  return withEvents(out, [...out.events, ...evs]);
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
    const triplets = later.some((e) => offGrid(e.start) || offGrid(e.dur));
    for (const e of later) {
      if (e.start >= edge) break;
      let d = edge - e.start;
      if (triplets) d = Math.ceil(d / PPQ) * PPQ; // keep triplets intact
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

export function setDuration(s: Score, ids: Set<string>, dur: number, shift: boolean): Score | null {
  let out: Score | null = s;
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
  if (factor < 1 && picked.some((e) => e.dur * factor < SMALLEST || (e.dur * factor) % 20 !== 0)) return null;
  const s0 = Math.min(...picked.map((e) => e.start));
  for (const v of VOICES) {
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

export function mapNotes(s: Score, sel: Sel, fn: (n: Note) => Note | null): { score: Score; sel: Sel } {
  const next: Sel = new Set();
  const events = s.events.map((e) => {
    if (!e.notes.some((n) => sel.has(noteKey(e.id, n.p)))) return e;
    const kept: Note[] = [], changed: Note[] = [];
    for (const n of e.notes) {
      if (!sel.has(noteKey(e.id, n.p))) { kept.push(n); continue; }
      const r = fn(n);
      if (r) { changed.push(r); next.add(noteKey(e.id, r.p)); }
    }
    return { ...e, notes: mergeNotes(changed, kept) };
  });
  return { score: withEvents(s, events), sel: next };
}

/** Move the selected notes to another voice, merging into matching chords. */
export function moveToVoice(s: Score, sel: Sel, v: VoiceId): { score: Score; sel: Sel } | null {
  const lifted: Ev[] = [];
  for (const e of s.events) {
    const notes = e.notes.filter((n) => sel.has(noteKey(e.id, n.p)));
    if (notes.length && e.v !== v) lifted.push({ ...e, id: uid(), v, notes });
  }
  if (!lifted.length) return { score: s, sel };
  let out = mapNotes(s, new Set([...sel].filter((k) => {
    const e = s.events.find((x) => x.id === k.slice(0, k.lastIndexOf(':')));
    return e && e.v !== v;
  })), () => null).score;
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
  return { score: out, sel: next };
}

/** Move the selected notes to the other clef, using its free voice if one is taken. */
export function moveToStaff(s: Score, sel: Sel, staff: 0 | 1): { score: Score; sel: Sel } | null {
  let out = s;
  const next: Sel = new Set();
  const voiceOf = new Map(s.events.map((e) => [e.id, e.v]));
  const from = (k: string) => voiceOf.get(k.slice(0, k.lastIndexOf(':')));
  for (const k of sel) if (staffOf(from(k) ?? 0) === staff) next.add(k);
  for (const v of VOICES) {
    if (staffOf(v) === staff) continue;
    const mine = new Set([...sel].filter((k) => from(k) === v));
    if (!mine.size) continue;
    const to = (v ^ 2) as VoiceId;
    const r = moveToVoice(out, mine, to) ?? moveToVoice(out, mine, (to ^ 1) as VoiceId);
    if (!r) return null;
    out = r.score;
    for (const k of r.sel) next.add(k);
  }
  return { score: out, sel: next };
}

// ---------------------------------------------------------------- measures ---

const shiftMarks = <T extends { m: number }>(list: T[], fromM: number, d: number): T[] =>
  list.map((x) => (x.m >= fromM && x.m > 0 ? { ...x, m: x.m + d } : x));

export function insertMeasure(s: Score, m: number): Score {
  const start = measureStarts(s)[m];
  const len = measureLen(at(s.times, m));
  const events = s.events.map((e) =>
    e.start >= start ? { ...e, start: e.start + len } : endOf(e) > start ? { ...e, dur: start - e.start } : e);
  const next = m + 1; // marks on the measure itself stay on the new one
  return withEvents({
    ...s, measures: s.measures + 1,
    times: shiftMarks(s.times, next, 1), keys: shiftMarks(s.keys, next, 1), tempos: shiftMarks(s.tempos, next, 1),
  }, events);
}

export function deleteMeasure(s: Score, m: number): Score {
  if (s.measures <= 1) return { ...s, events: [] };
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
  return withEvents({ ...s, measures: s.measures - 1, times: drop(s.times), keys: drop(s.keys), tempos: drop(s.tempos) }, events);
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
