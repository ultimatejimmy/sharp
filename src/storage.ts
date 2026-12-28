import { DYNS, LINES, MARKS, SIGNS, tidyClefs, type Score } from './model';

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
  const ok = list.filter((s): s is Score => {
    const x = s as Score;
    return !!x && x.format === 1 && typeof x.id === 'string' && typeof x.title === 'string' && num(x.measures) && x.measures > 0 && x.measures < 5000 &&
      marks(x.times, ['num', 'den']) && marks(x.keys, ['fifths']) && marks(x.tempos, ['bpm']) && Array.isArray(x.events) &&
      x.events.every((e) => typeof e.id === 'string' && [0, 1, 2, 3].includes(e.v) && num(e.start) && e.start >= 0 && num(e.dur) && e.dur > 0 &&
        Array.isArray(e.notes) && e.notes.every((n) => num(n.p) && n.p >= 0 && n.p < 128 && (n.color === undefined || /^#[0-9a-f]{6}$/i.test(n.color))));
  });
  // Symbols from a damaged or newer file are dropped rather than trusted.
  for (const s of ok) {
    for (const e of s.events) {
      if (e.marks) e.marks = Array.isArray(e.marks) ? e.marks.filter((m) => MARKS.includes(m)) : undefined;
      if (e.dyn && !DYNS.includes(e.dyn)) delete e.dyn;
      if (e.grace && !(Array.isArray(e.grace.notes) && e.grace.notes.length < 20 && e.grace.notes.every((p) => num(p) && p >= 0 && p < 128))) delete e.grace;
    }
    s.lines = Array.isArray(s.lines) ? s.lines.filter((l) => LINES.includes(l?.kind) && typeof l.id === 'string' && typeof l.a === 'string' && typeof l.b === 'string') : undefined;
    s.clefs = Array.isArray(s.clefs) ? tidyClefs(s.clefs.filter((c) => (c?.staff === 0 || c?.staff === 1) && (c.clef === 'treble' || c.clef === 'bass') && num(c.t) && c.t >= 0)) : undefined;
    s.signs = Array.isArray(s.signs) ? s.signs.filter((x) => SIGNS.includes(x?.kind) && num(x.m) && x.m >= 0 && (x.kind !== 'ending' || (num(x.to) && num(x.n) && x.to >= x.m))) : undefined;
  }
  if (!ok.length) throw new Error('No scores found in that file.');
  return ok;
}
