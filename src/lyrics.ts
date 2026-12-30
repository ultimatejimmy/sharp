// Words under the notes. Each note keeps its own syllable for each verse:
//   "zing"  the end of a word      "A-"  a word that goes on at the next syllable
//   "_"     the syllable before it is held over this note          nothing: no words here
import { findTies, noteKey, type Ev, type Score, type VoiceId } from './model';

export const VERSES = 4;
const SKIP = '*', HOLD = '_';

/** Typed words, one entry per note. "A-ma-zing grace_ *" is A- ma- zing grace _ and a note without words. */
export function syllables(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean).flatMap((w) => {
    if (w === SKIP) return [''];
    if (/^[-–—]+$/.test(w)) return [];
    const held = w.match(/_*$/)![0].length, bare = w.slice(0, w.length - held).replace(/_/g, '');
    const parts = bare.split(/(?<=[^-])-+/).filter(Boolean), open = /-$/.test(bare);
    return [...parts.map((p, i) => (p + (i < parts.length - 1 || open ? '-' : '')).slice(0, 40)), ...Array.from({ length: held }, () => HOLD)];
  });
}

/** The notes of a voice that can take a syllable, from a moment on. A note tied over from the one before can't. */
export function singable(s: Score, v: VoiceId, from: number): Ev[] {
  const mine = s.events.filter((e) => e.v === v), { into } = findTies(mine);
  return mine.filter((e) => e.start >= from && !e.notes.every((n) => into.has(noteKey(e.id, n.p))));
}
export function readWords(s: Score, v: VoiceId, from: number, verse: number): string {
  const all = singable(s, v, from).map((e) => e.lyrics?.[verse] ?? ''); while (all.length && !all[all.length - 1]) all.pop();
  let out = '', was = '';
  for (const x of all) {
    // The parts of a word stand together, and so does a line behind a finished word.
    const cut = was.endsWith('-'), joined = x === HOLD ? !!was && !cut : !!x && cut;
    out += (out && !joined ? ' ' : '') + (x || SKIP); was = x;
  }
  return out;
}
/** Spread words over a voice from a moment on, replacing what was there. over: how many found no note. */
export function writeWords(s: Score, v: VoiceId, from: number, verse: number, text: string): { score: Score; over: number } {
  const words = syllables(text), notes = singable(s, v, from), put = new Map(notes.map((e, i) => [e.id, words[i] ?? '']));
  const events = s.events.map((e) => {
    const w = put.get(e.id) ?? (e.v === v && e.start >= from ? '' : undefined); if (w === undefined || (e.lyrics?.[verse] ?? '') === w) return e;
    const list = Array.from({ length: Math.max(verse + 1, e.lyrics?.length ?? 0) }, (_, i) => (i === verse ? w : e.lyrics?.[i] ?? ''));
    while (list.length && !list[list.length - 1]) list.pop();
    const { lyrics: _, ...r } = e; return list.length ? { ...r, lyrics: list } : r;
  });
  return { score: { ...s, events }, over: Math.max(0, words.length - notes.length) };
}

/** A syllable with what the page needs to join it to the next one. */
export interface Sung { v: VoiceId; n: number; id: string; start: number; text: string; join: '' | '-' | '_'; to: number; until: string | null }
/** join "-": hyphens up to the syllable at tick `to`. join "_": a line up to the note `until`, which starts at `to`. */
export function sung(s: Score): Sung[] {
  const out: Sung[] = [];
  if (!s.events.some((e) => e.lyrics)) return out;
  const lanes = new Map<VoiceId, Ev[]>(); for (const e of s.events) { const l = lanes.get(e.v); if (l) l.push(e); else lanes.set(e.v, [e]); }
  for (const [v, lane] of lanes) for (let n = 0; n < VERSES; n++) {
    let last: Sung | null = null;
    for (const e of lane) {
      const w = e.lyrics?.[n]; if (!w) continue;
      if (w === HOLD) { if (last && last.join !== '-') { last.join = '_'; last.to = e.start; last.until = e.id; } continue; }
      if (last?.join === '-') { last.to = e.start; last.until = e.id; }
      const open = w.endsWith('-') && w.length > 1;
      last = { v, n, id: e.id, start: e.start, text: open ? w.slice(0, -1) : w, join: open ? '-' : '', to: e.start, until: null }; out.push(last);
    }
  }
  return out;
}
/** Every verse that has words, top to bottom under each staff. */
export function verses(s: Score): { v: VoiceId; n: number }[] {
  const seen = new Map<string, { v: VoiceId; n: number }>();
  for (const e of s.events) e.lyrics?.forEach((w, n) => { if (w && w !== HOLD) seen.set(`${e.v}.${n}`, { v: e.v, n }); });
  return [...seen.values()].sort((a, b) => a.v - b.v || a.n - b.n);
}

/**
 * Other apps don't say which notes a syllable is held over, only that it goes on.
 * So a word cut by a hyphen is held up to its next syllable, and one that ends in "_" up to the next words or rest.
 */
export function fillHolds(s: Score): Score {
  if (!s.events.some((e) => e.lyrics)) return s;
  const change = new Map<string, string[]>();
  for (const v of new Set(s.events.map((e) => e.v))) {
    const lane = singable(s, v, 0), whole = s.events.filter((e) => e.v === v), sounds = (t: number) => whole.some((e) => e.start < t && e.start + e.dur >= t);
    for (let n = 0; n < VERSES; n++) {
      const put = (e: Ev, w: string) => { const l = change.get(e.id) ?? [...(e.lyrics ?? [])]; while (l.length <= n) l.push(''); l[n] = w; change.set(e.id, l); };
      lane.forEach((e, i) => {
        const w = e.lyrics?.[n]; if (!w) return;
        const next = lane.findIndex((x, k) => k > i && !!x.lyrics?.[n]);
        if (w.endsWith('-') && next > 0) for (let k = i + 1; k < next; k++) put(lane[k], HOLD);
        else if (w.endsWith(HOLD) && w !== HOLD) { put(e, w.slice(0, -1)); for (let k = i + 1; k < (next < 0 ? lane.length : next) && sounds(lane[k].start); k++) put(lane[k], HOLD); }
      });
    }
  }
  return change.size ? { ...s, events: s.events.map((e) => { const l = change.get(e.id); return l ? { ...e, lyrics: l } : e; }) } : s;
}
