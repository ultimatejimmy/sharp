// Getting a score ready for ArrangeMe, the Hal Leonard site that licenses and sells arrangements.
// It has no way for another app to send scores, so this checks what it asks for and makes the PDF.
import * as M from './model';

export const SITE = 'https://www.arrangeme.com', SONGS = SITE + '/search', LIMIT = 15e6; // bytes, for the PDF
export type Missing = 'title' | 'composer' | 'arranger' | 'copyright' | 'notes';

/** What still has to be filled in. own: the music belongs to the arranger, or to no one any more. */
export function missing(s: M.Score, own: boolean): Missing[] {
  const out: Missing[] = [];
  if (!s.title.trim() || s.title === 'Untitled') out.push('title');
  if (!s.composer.trim()) out.push('composer');
  if (!own && !s.head?.arranger) out.push('arranger');
  if (!own && !s.head?.copyright) out.push('copyright');
  if (!s.events.length) out.push('notes');
  return out;
}
/** A notice names the year and has the sign or the word. Anything else was probably typed from memory. */
export const looksLikeNotice = (t: string) => /©|\(c\)|copyright/i.test(t) && /\b(1[89]|20)\d\d\b/.test(t);

/** How many measures at the end have nothing in them. */
export function blankEnd(s: M.Score): number {
  if (!s.events.length) return 0;
  const starts = M.measureStarts(s);
  const end = Math.max(...s.events.map((e) => e.start + e.dur), ...(s.chords ?? []).map((c) => c.t + 1));
  let last = Math.max(0, ...(s.signs ?? []).filter((x) => x.kind !== 'final').map((x) => x.to ?? x.m));
  while (last < s.measures - 1 && starts[last + 1] < end) last++;
  return s.measures - 1 - last;
}
export function trimEnd(s: M.Score): M.Score {
  for (let n = blankEnd(s); n > 0; n--) s = M.deleteMeasure(s, s.measures - 1);
  return s;
}
/** The copyright notice has to stand whole at the foot of page 1, so it isn't left to a header or footer that may cut it short or skip that page. */
export function forSale(s: M.Score): M.Score {
  if (!s.running) return s;
  const row = (r: NonNullable<M.Score['running']>['header']) => ({ ...r, left: r.left.replace(/\[copyright\]/gi, '').trim(), middle: r.middle.replace(/\[copyright\]/gi, '').trim(), right: r.right.replace(/\[copyright\]/gi, '').trim() });
  return { ...s, running: { ...s.running, header: row(s.running.header), footer: row(s.running.footer) } };
}
