// Finding and arranging scores: tags, playlists, searching and sorting.
import { at, endOf, measureLen, partName, partsOf, PPQ, type Score, uid } from './model';

export interface Playlist { id: string; name: string; scores: string[] }
export const SORTS = {
  changed: ['Last changed', 'Newest first', 'Oldest first'], added: ['Date added', 'Newest first', 'Oldest first'],
  title: ['Title', 'A to Z', 'Z to A'], subtitle: ['Subtitle', 'A to Z', 'Z to A'], composer: ['Composer', 'A to Z', 'Z to A'], arranger: ['Arranger', 'A to Z', 'Z to A'],
  length: ['Length', 'Longest first', 'Shortest first'], tempo: ['Tempo', 'Fastest first', 'Slowest first'],
} as const;
export type SortKey = keyof typeof SORTS;
export interface Sort { by: SortKey; flip: boolean }

/** Without capitals and accents, so “etude” finds “Étude”. */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const byName = (a: string, b: string) => collator.compare(a, b);

export function tidyTags(x: unknown): string[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const seen = new Map<string, string>();
  for (const t of x) if (typeof t === 'string') { const name = t.replace(/\s+/g, ' ').trim().slice(0, 40); if (name && !seen.has(fold(name))) seen.set(fold(name), name); }
  const out = [...seen.values()].slice(0, 30); return out.length ? out : undefined;
}
export function tidyLists(x: unknown): Playlist[] {
  if (!Array.isArray(x)) return [];
  return x.filter((l) => l && typeof l.id === 'string' && typeof l.name === 'string' && Array.isArray(l.scores))
    .map((l) => ({ id: l.id, name: l.name.trim().slice(0, 80) || 'Playlist', scores: [...new Set<string>(l.scores.filter((q: unknown) => typeof q === 'string'))] }));
}
/** Every tag in use, with how many scores have it. */
export function allTags(scores: Score[]): [string, number][] {
  const n = new Map<string, [string, number]>();
  for (const s of scores) for (const t of s.tags ?? []) { const k = fold(t), e = n.get(k); if (e) e[1]++; else n.set(k, [t, 1]); }
  return [...n.values()].sort((a, b) => byName(a[0], b[0]));
}
export const hasTag = (s: Score, tag: string) => !!s.tags?.some((t) => fold(t) === fold(tag));
export const withTag = (s: Score, tag: string, on: boolean) => { const rest = (s.tags ?? []).filter((t) => fold(t) !== fold(tag)); return tidyTags(on ? [...rest, tag] : rest); };

/** Every word has to turn up somewhere in what is known about the score. */
export function finds(s: Score, query: string): boolean {
  const h = s.head ?? {}, text = fold([s.title, s.composer, h.subtitle, h.arranger, h.lyricist, h.notes, ...(s.tags ?? []), ...partsOf(s).map((_, i) => partName(s, i))].filter(Boolean).join('\n'));
  return fold(query).split(/\s+/).every((w) => text.includes(w));
}
/** How long it plays, without repeats. */
export function seconds(s: Score): number {
  const end = s.events.reduce((m, e) => Math.max(m, endOf(e)), 0); let t = 0, sum = 0;
  for (let m = 0; m < s.measures && t < end; m++) { const len = measureLen(at(s.times, m)); sum += ((len / PPQ) * 60) / at(s.tempos, m).bpm; t += len; }
  return sum;
}
export const minutes = (sec: number) => (sec < 60 ? `${Math.max(1, Math.round(sec))} sec` : `${Math.round(sec / 60)} min`);

/** People are sorted by last name, the way music shelves are. */
const surname = (s: string) => { const one = s.split(/\s*(?:,|&|\/|;|\band\b)\s*/)[0].trim(), last = one.split(/\s+/).at(-1) ?? ''; return last ? `${last} ${one}` : ''; };
const VALUE: Record<SortKey, (s: Score) => string | number> = {
  changed: (s) => -s.updated, added: (s) => -s.created, title: (s) => s.title, subtitle: (s) => s.head?.subtitle ?? '',
  composer: (s) => surname(s.composer), arranger: (s) => surname(s.head?.arranger ?? ''), length: (s) => -seconds(s), tempo: (s) => -s.tempos[0].bpm,
};
export function sorted(scores: Score[], { by, flip }: Sort): Score[] {
  const val = new Map(scores.map((s) => [s, VALUE[by](s)]));
  return [...scores].sort((a, b) => {
    const x = val.get(a)!, y = val.get(b)!;
    if ((x === '') !== (y === '')) return x === '' ? 1 : -1; // unknown ones last, whichever way round
    return (typeof x === 'number' ? x - (y as number) : byName(x, y as string)) * (flip ? -1 : 1) || byName(a.title, b.title);
  });
}
/** The heading a score stands under when sorted this way, if there is one. */
export const shelf = (s: Score, by: SortKey): string | null => (by === 'composer' ? s.composer || 'No composer' : by === 'arranger' ? s.head?.arranger || 'No arranger' : by === 'subtitle' ? s.head?.subtitle || 'No subtitle' : null);

export const moved = <T,>(list: T[], from: number, to: number): T[] => { const out = [...list], [x] = out.splice(from, 1); out.splice(to, 0, x); return out; };
/** Playlists from a backup, pointing at the scores as they are called here. */
export function adoptLists(mine: Playlist[], theirs: Playlist[], ids: Map<string, string>): Playlist[] {
  return [...mine, ...theirs.map((l) => { const clash = mine.some((x) => x.id === l.id); return { id: clash ? uid() : l.id, name: l.name + (clash ? ' (restored)' : ''), scores: l.scores.flatMap((x) => ids.get(x) ?? []) }; })];
}
