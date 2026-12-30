import { expect, it } from 'vitest';
import * as M from '../src/model';
import { blankEnd, forSale, looksLikeNotice, missing, trimEnd } from '../src/publish';
import { infoOf, mentions, USUAL } from '../src/running';
import { parseBackup } from '../src/storage';

const NOTICE = 'HARBOR THEME\nWords and Music by C. Major\nCopyright © 1999 Made-Up Songs and Invented Music Co.\nAll Rights Administered by Nobody Publishing\nInternational Copyright Secured   All Rights Reserved';
const ev = (start: number): M.Ev => ({ id: 'e' + start, v: 0, start, dur: 480, notes: [{ p: 60 }] });
const score = (p: Partial<M.Score> = {}): M.Score => ({ ...M.newScore({ title: 'Harbor theme', composer: 'C. Major' }), measures: 8, events: [ev(0), ev(1920)], head: { arranger: 'A. Player', copyright: NOTICE }, ...p });

it('asks for what a licensed arrangement needs, and less for your own music', () => {
  expect(missing(score(), false)).toEqual([]);
  const bare = score({ title: 'Untitled', composer: ' ', head: undefined, events: [] });
  expect(missing(bare, false)).toEqual(['title', 'composer', 'arranger', 'copyright', 'notes']); expect(missing(bare, true)).toEqual(['title', 'composer', 'notes']);
});
it('keeps the whole notice, line breaks and all', () => {
  const long = NOTICE + '\n' + 'x'.repeat(900);
  expect(M.tidyHead({ copyright: long })!.copyright).toBe(long); expect(parseBackup(JSON.stringify(score({ head: { copyright: long } })))[0].head!.copyright).toBe(long);
  expect(infoOf(score()).copyright).not.toContain('\n'); expect(looksLikeNotice(NOTICE)).toBe(true); expect(looksLikeNotice('Made-Up Songs')).toBe(false);
});
it('finds and removes only the empty measures at the end', () => {
  expect(blankEnd(score())).toBe(6); const t = trimEnd(score()); expect([t.measures, t.events.length, blankEnd(t)]).toEqual([2, 2, 0]);
  expect(blankEnd(score({ events: [ev(1920 * 7)] }))).toBe(0); expect(blankEnd(score({ events: [] }))).toBe(0);
  expect(blankEnd(score({ signs: [{ m: 4, kind: 'repeatEnd' }, { m: 7, kind: 'final' }] }))).toBe(3); expect(blankEnd(score({ chords: [{ t: 1920 * 5, name: 'C' }] }))).toBe(2);
});
it('takes the notice out of the footer so that it is printed whole on page 1', () => {
  const s = score({ running: { ...USUAL, footer: { ...USUAL.footer, middle: '[Copyright]', left: 'Page [page]' } } });
  expect(mentions(s.running!, 'copyright')).toBe(true); const f = forSale(s); expect(mentions(f.running!, 'copyright')).toBe(false); expect(f.running!.footer.left).toBe('Page [page]'); expect(s.running!.footer.middle).toBe('[Copyright]');
});
