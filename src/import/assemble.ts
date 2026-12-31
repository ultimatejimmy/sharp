// The last step for every importer: put notes in voices, hang symbols on them.
import { layout, measureAt, measureStarts, newScore, staffOf, tidyClefs, tidyHead, uid, type ClefChange, type Dyn, type Ev, type Head, type KeySig, type Line, type LineKind, type Note, type Part, type Score, type Sign, type SignKind, type Tempo, type TimeSig, WORDS } from '../model';
import { spell } from '../notate';
import { joinTies, keepWhole, seat, settle, type Loose } from './tidy';

export interface Imported { score: Score; notes: string[] }
/** Something at a moment on a staff. any: fall back to the other staff's notes. */
export interface Mark0 { t: number; staff: number; any?: boolean }
export interface Span0 extends Mark0 { kind: LineKind; end?: number }
export interface Parts {
  title: string; composer: string; head?: Head; measures: number; parts?: Part[];
  times: TimeSig[]; keys: KeySig[]; tempos: Tempo[]; signs: Sign[]; clefs: ClefChange[];
  raws: Loose[]; dyns: (Mark0 & { dyn: Dyn })[]; spans: Span0[]; aTempos: Mark0[]; slurs: { a: string; b: string; kind?: LineKind }[]; texts?: (Mark0 & { text: string })[];
}

export function assemble(x: Parts): { score: Score; lost: number; odd: number[] } {
  const { events, lost, as } = seat(x.raws), { times, keys, tempos, signs } = x;
  const score = newScore({ title: x.title, composer: x.composer, head: tidyHead(x.head), measures: x.measures, parts: x.parts });
  score.times = times.length ? times : score.times;
  score.keys = keys[0]?.m === 0 ? keys : [{ m: 0, fifths: 0 }, ...keys];
  score.tempos = tempos[0]?.m === 0 ? tempos : [{ m: 0, bpm: 100 }, ...tempos];
  score.events = events;
  score.clefs = tidyClefs(x.clefs, score);
  const fine = signs.some((s) => s.kind === 'fine'), coda = signs.some((s) => s.kind === 'coda');
  if (signs.length) score.signs = signs.map((s) => (s.kind === 'dc' || s.kind === 'ds' ? { ...s, kind: (s.kind + (fine ? 'Fine' : coda ? 'Coda' : '')) as SignKind } : s)).sort((a, b) => a.m - b.m);

  const onStaff = layout(score).map((s) => events.filter((e) => staffOf(e.v) === s.i));
  const from = (q: Mark0, end = Infinity) => { const f = (l: Ev[]) => l.find((e) => e.start >= q.t && e.start < end); return f(onStaff[q.staff]) ?? (q.any ? f(events) : undefined); };
  const lines: Line[] = [];
  const line = (kind: LineKind, a: string, b: string) => { if (!lines.some((l) => l.kind === kind && l.a === a && l.b === b)) lines.push({ id: uid(), kind, a, b }); };
  // Loudness printed at a note goes there. In a measure where that hand is silent, it's meant for the other one.
  const st = measureStarts(score), home = layout(score), near = (d: Mark0) => from({ t: d.t, staff: d.staff }, st[measureAt(st, d.t) + 1]);
  const far = x.dyns.filter((d) => { const e = near(d); if (e) e.dyn ??= d.dyn; return !e; });
  for (const d of far) {
    const mate = home.filter((s) => s.pi === home[d.staff].pi && s.i !== d.staff).map((s) => near({ ...d, staff: s.i })).find((q) => q && !q.dyn);
    const e = mate ?? from(d) ?? onStaff[d.staff].findLast((q) => q.start < d.t); if (e) e.dyn ??= d.dyn;
  }
  for (const q of x.texts ?? []) { const e = from({ ...q, any: true }); if (e && !e.text) e.text = q.text.slice(0, WORDS); }
  for (const q of x.aTempos) { const e = from({ ...q, any: true }); if (e) e.aTempo = true; }
  for (const s of x.spans) {
    const a = from(s, s.end); if (!a) continue;
    const pool = onStaff[staffOf(a.v)].filter((e) => e.start >= a.start && e.start < s.end!);
    const b = pool.reduce((q, e) => (e.v === a.v && e.start >= q.start ? e : e.start > q.start ? e : q), a);
    line(s.kind, a.id, b.id);
  }
  const by = new Map(events.map((e) => [e.id, e]));
  for (const s of x.slurs) { const a = by.get(as.get(s.a) ?? s.a), b = by.get(as.get(s.b) ?? s.b); if (a && b && a !== b) line(s.kind ?? 'slur', a.id, b.id); }
  if (lines.length) score.lines = lines;
  const flat = settle(score);
  return { score: joinTies(keepWhole(flat.score)), lost, odd: flat.odd };
}

/** A note that keeps the spelling it was written with. */
export function written(p: number, step: string, fifths: number): Note {
  return spell(p, fifths).step !== step && spell(p, fifths, true).step === step ? { p, flip: true } : { p };
}
/** What tempo and loudness words mean, in lower case. */
export const lineFrom = (low: string): LineKind | null =>
  /\b(rit|rall|ritard|slowing|allarg)/.test(low) ? 'rit' : /\b(accel|string)/.test(low) ? 'accel' : /\bcresc/.test(low) ? 'cresc' : /\b(dim|decresc)/.test(low) ? 'dim' : null;
export const isATempo = (low: string) => /a tempo|tempo (i|primo|1)\b/.test(low);
export function jumpFrom(low: string): SignKind | null {
  const j = /\bd\.? ?c\.?(\s|$)|da capo/.test(low) ? 'dc' : /\bd\.? ?s\.?(\s|$)|dal segno/.test(low) ? 'ds' : null;
  if (j) return (j + (/al coda/.test(low) ? 'Coda' : /al fine/.test(low) ? 'Fine' : '')) as SignKind;
  return /^to coda/.test(low) ? 'toCoda' : /^fine\b/.test(low) ? 'fine' : null;
}
