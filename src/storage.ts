import { tidyVideo } from './video';
import { tidyRunning } from './running';
import { tidyTags } from './library';
import { parseChord } from './chords';
import { VERSES } from './lyrics';
import { INSTRUMENTS } from './instruments';
import { DYNS, LINES, MARKS, MAX_STAVES, SIGNS, layout, staffOf, tidyClefs, tidyHead, type Part, type Score, WORDS } from './model';

const open = () => new Promise<IDBDatabase>((ok, no) => {
  const r = indexedDB.open('sharp', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('scores', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
let db: Promise<IDBDatabase> | null = null;
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await (db ??= open());
  return new Promise((ok, no) => {
    const t = d.transaction('scores', mode);
    const r = fn(t.objectStore('scores'));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
export const allScores = () => tx<Score[]>('readonly', (s) => s.getAll() as IDBRequest<Score[]>);
export const saveScore = (x: Score) => tx('readwrite', (s) => s.put(x));
export const removeScore = (id: string) => tx('readwrite', (s) => s.delete(id));

/** Check a backup before trusting it; a bad file must not damage the library. */
export function parseBackup(text: string): Score[] {
  const data = JSON.parse(text);
  const list: unknown[] = Array.isArray(data?.scores) ? data.scores : [data];
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
  const marks = (x: unknown, f: string[]) => Array.isArray(x) && x.length > 0 && x[0].m === 0 && x.every((k) => num(k.m) && f.every((n) => num(k[n])));
  const part = (p: Part) => !!p && INSTRUMENTS.some((i) => i.id === p.inst) && (p.name === undefined || typeof p.name === 'string') && (p.tuning === undefined || typeof p.tuning === 'string') && (p.staves === undefined || (Number.isInteger(p.staves) && p.staves > 0 && p.staves < 6)) && (p.level === undefined || (num(p.level) && p.level >= 0 && p.level <= 1)) && (p.transposed === undefined || typeof p.transposed === 'boolean');
  const parts = (x: Score) => x.parts === undefined || (Array.isArray(x.parts) && x.parts.length > 0 && x.parts.length <= MAX_STAVES && x.parts.every(part));
  const ok = list.filter((s): s is Score => {
    const x = s as Score;
    return !!x && parts(x) && x.format === 1 && typeof x.id === 'string' && typeof x.title === 'string' && num(x.measures) && x.measures > 0 && x.measures < 5000 &&
      marks(x.times, ['num', 'den']) && marks(x.keys, ['fifths']) && marks(x.tempos, ['bpm']) && Array.isArray(x.events) &&
      x.events.every((e) => typeof e.id === 'string' && Number.isInteger(e.v) && e.v >= 0 && staffOf(e.v) < layout(x).length && num(e.start) && e.start >= 0 && num(e.dur) && e.dur > 0 &&
        Array.isArray(e.notes) && e.notes.every((n) => num(n.p) && n.p >= 0 && n.p < 128 && (n.color === undefined || /^#[0-9a-f]{6}$/i.test(n.color))));
  });
  // Symbols from a damaged or newer file are dropped rather than trusted.
  for (const s of ok) {
    if (typeof s.composer !== 'string') s.composer = '';
    if (s.head) { s.head = tidyHead(s.head); if (!s.head) delete s.head; }
    if ('tags' in s) { s.tags = tidyTags(s.tags); if (!s.tags) delete s.tags; }
    if (s.star !== true) delete s.star;
    if ('video' in s) { s.video = tidyVideo(s.video); if (!s.video) delete s.video; }
    if ('running' in s) { s.running = tidyRunning(s.running); if (!s.running) delete s.running; }
    for (const e of s.events) {
      if (e.marks) e.marks = Array.isArray(e.marks) ? e.marks.filter((m) => MARKS.includes(m)) : undefined;
      if (e.dyn && !DYNS.includes(e.dyn)) delete e.dyn;
      if ('text' in e) { if (typeof e.text === 'string' && e.text.trim()) e.text = e.text.trim().slice(0, WORDS); else delete e.text; }
      for (const n of e.notes) if ('finger' in n && !(Number.isInteger(n.finger) && n.finger! > 0 && n.finger! < 6)) delete n.finger;
      if (e.lyrics) { if (Array.isArray(e.lyrics)) e.lyrics = e.lyrics.slice(0, VERSES).map((w) => (typeof w === 'string' ? w.slice(0, 41) : '')); else delete e.lyrics; }
      if (e.grace && !(Array.isArray(e.grace.notes) && e.grace.notes.length < 20 && e.grace.notes.every((p) => num(p) && p >= 0 && p < 128))) delete e.grace;
    }
    s.lines = Array.isArray(s.lines) ? s.lines.filter((l) => LINES.includes(l?.kind) && typeof l.id === 'string' && typeof l.a === 'string' && typeof l.b === 'string') : undefined;
    s.clefs = Array.isArray(s.clefs) ? tidyClefs(s.clefs.filter((c) => Number.isInteger(c?.staff) && c.staff >= 0 && c.staff < layout(s).length && ['treble', 'bass', 'alto'].includes(c.clef) && num(c.t) && c.t >= 0), s) : undefined;
    if (s.chords) { s.chords = Array.isArray(s.chords) ? s.chords.filter((c) => num(c?.t) && c.t >= 0 && typeof c.name === 'string' && parseChord(c.name) === c.name).sort((a, b) => a.t - b.t) : []; if (!s.chords.length) delete s.chords; }
    s.signs = Array.isArray(s.signs) ? s.signs.filter((x) => SIGNS.includes(x?.kind) && num(x.m) && x.m >= 0 && (x.kind !== 'ending' || (num(x.to) && num(x.n) && x.to >= x.m)) && (x.kind !== 'section' || (typeof x.name === 'string' && !!x.name.trim() && x.name.length <= 40))) : undefined;
  }
  if (!ok.length) throw new Error('No scores found in that file.');
  return ok;
}
