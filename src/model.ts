// The score model.
//
// Notes are stored on a plain timeline (start + length in ticks), one lane per
// voice. Written notation - barlines, ties, rests, dots, triplets - is always
// derived from that timeline and never written back to it. That is what
// guarantees that editing one note cannot alter the rhythm of another.

export const PPQ = 480;
export const SMALLEST = 30; // 64th note

/** 0 = right hand voice 1, 1 = right hand voice 2, 2 = left 1, 3 = left 2 */
export type VoiceId = 0 | 1 | 2 | 3;
export const VOICES: VoiceId[] = [0, 1, 2, 3];
export const staffOf = (v: number) => v >> 1;
export const layerOf = (v: number) => v & 1;

export interface Note {
  p: number; // MIDI pitch
  color?: string;
  flip?: boolean; // use the other enharmonic spelling
  tie?: boolean; // held into the same pitch right after it
}
export interface Ev {
  id: string;
  v: VoiceId;
  start: number;
  dur: number;
  notes: Note[]; // sorted low to high
  duplet?: boolean; // two in the time of three (6/8 and friends)
  marks?: Mark[];
  dyn?: Dyn;
  grace?: { notes: number[]; slash: boolean };
  aTempo?: boolean;
}
export const MARKS = ['staccato', 'staccatissimo', 'tenuto', 'portato', 'accent', 'marcato', 'fermata', 'trill', 'mordent', 'lowerMordent', 'turn'] as const;
export type Mark = (typeof MARKS)[number];
/** Marks that cannot sit on the same note. */
const RIVALS: Mark[][] = [['staccato', 'staccatissimo', 'tenuto', 'portato'], ['accent', 'marcato'], ['trill', 'mordent', 'lowerMordent', 'turn']];
export const DYNS = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'sfz', 'fp'] as const;
export type Dyn = (typeof DYNS)[number];
export const LINES = ['slur', 'cresc', 'dim', 'pedal', '8va', '15ma', '8vb', '15mb', 'rit', 'accel'] as const;
export type LineKind = (typeof LINES)[number];
/** A line hangs on its first and last notes, so it follows them through any edit. */
export interface Line { id: string; kind: LineKind; a: string; b: string }
export const SIGNS = ['repeatStart', 'repeatEnd', 'double', 'final', 'segno', 'coda', 'toCoda', 'fine', 'dc', 'ds', 'dcFine', 'dsFine', 'dcCoda', 'dsCoda', 'ending'] as const;
export type SignKind = (typeof SIGNS)[number];
/** Belongs to a measure. An ending also has a number and a last measure. */
export interface Sign { m: number; kind: SignKind; n?: number; to?: number }
export interface TimeSig { m: number; num: number; den: number }
export interface KeySig { m: number; fifths: number }
export interface Tempo { m: number; bpm: number } // quarter notes per minute
export type Clef = 'treble' | 'bass';
/** From tick t on, this hand is written in this clef. Kept in ticks so it stays with the notes. */
export interface ClefChange { t: number; staff: 0 | 1; clef: Clef }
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
  lines?: Line[];
  signs?: Sign[];
  clefs?: ClefChange[]; // sorted; none means treble over bass throughout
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

// ------------------------------------------------------------------ clefs ---

export const homeClef = (staff: number): Clef => (staff ? 'bass' : 'treble');
/** The clef a hand is written in at a tick. */
export function clefAt(s: Pick<Score, 'clefs'>, staff: number, t: number): Clef {
  let r = homeClef(staff);
  for (const c of s.clefs ?? []) if (c.staff === staff && c.t <= t) r = c.clef;
  return r;
}
/** Sort, and drop changes that change nothing. Of two at one moment, the later in the list wins. */
export function tidyClefs(list: ClefChange[]): ClefChange[] | undefined {
  const out: ClefChange[] = [];
  for (const staff of [0, 1] as const) {
    const at = new Map(list.filter((c) => c.staff === staff).map((c) => [c.t, c]));
    let now = homeClef(staff);
    for (const c of [...at.values()].sort((a, b) => a.t - b.t)) if (c.clef !== now) { out.push(c); now = c.clef; }
  }
  return out.length ? out.sort((a, b) => a.t - b.t || a.staff - b.staff) : undefined;
}
/** Write a hand in this clef from one tick to another, or until its next clef change. */
export function setClef(s: Score, staff: 0 | 1, from: number, to: number | null, clef: Clef): Score {
  const list = s.clefs ?? [], end = to ?? from + 1;
  const kept = list.filter((c) => c.staff !== staff || c.t < from || c.t >= end);
  const back: ClefChange[] = to === null ? [] : [{ t: to, staff, clef: clefAt(s, staff, to) }];
  return { ...s, clefs: tidyClefs([...kept, { t: from, staff, clef }, ...back]) };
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
    // A note that moves whole keeps its identity, and so its slurs and other lines.
    if (notes.length && e.v !== v) lifted.push({ ...e, id: notes.length === e.notes.length ? e.id : uid(), v, notes });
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
    ...s, measures: s.measures + 1, ...moveSigns(s, (x) => (x >= m ? x + 1 : x)),
    clefs: s.clefs?.map((c) => (c.t > start ? { ...c, t: c.t + len } : c)),
    times: shiftMarks(s.times, next, 1), keys: shiftMarks(s.keys, next, 1), tempos: shiftMarks(s.tempos, next, 1),
  }, events);
}

export function deleteMeasure(s: Score, m: number): Score {
  if (s.measures <= 1) return { ...s, events: [], clefs: undefined };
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
  const clefs = s.clefs && tidyClefs(s.clefs.map((c) => (c.t <= a ? c : { ...c, t: Math.max(a, c.t - (b - a)) })));
  return withEvents({ ...s, clefs, ...moveSigns(s, (x) => (x === m ? null : x > m ? x - 1 : x)), measures: s.measures - 1, times: drop(s.times), keys: drop(s.keys), tempos: drop(s.tempos) }, events);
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

const FAMILY: LineKind[][] = [['slur'], ['cresc', 'dim'], ['pedal'], ['8va', '15ma', '8vb', '15mb'], ['rit', 'accel']];
/** Draw a line over these notes. Repeating the same line removes it. */
export function toggleLine(s: Score, a: Ev, b: Ev, kind: LineKind): Score {
  const family = FAMILY.find((f) => f.includes(kind))!;
  const placed = placedLines(s), end = endOf(b);
  const anywhere = family[0] === 'pedal' || family[0] === 'rit'; // these belong to the whole piano
  const hits = placed.filter((l) => family.includes(l.kind) && (anywhere || l.staff === staffOf(a.v)) && l.start < end && l.end > a.start);
  const same = hits.find((l) => l.kind === kind && l.start === a.start && l.end === end && (kind !== 'slur' || l.from.v === a.v));
  if (same) return { ...s, lines: s.lines!.filter((l) => l.id !== same.id) };
  // Slurs may nest and overlap; the others replace what was there.
  const gone = new Set(kind === 'slur' ? [] : hits.map((l) => l.id));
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
      const { marks: _m, dyn: _d, grace: _g, aTempo: _a, ...r } = e;
      return { ...r, notes: r.notes.map(({ tie: _, ...n }) => n) };
    }),
    lines: s.lines?.filter((l) => !ids.has(l.a) && !ids.has(l.b)),
  };
}
