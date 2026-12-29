import { expect, it } from 'vitest';
import * as M from '../src/model';
import { adoptLists, allTags, finds, moved, seconds, sorted, tidyLists, tidyTags, withTag } from '../src/library';
import { parseBackup } from '../src/storage';

const make = (title: string, composer = '', more: Partial<M.Score> = {}): M.Score => ({ ...M.newScore({ title, composer }), ...more });
const names = (l: M.Score[]) => l.map((s) => s.title);
it('sorts people by last name and puts unknown ones last both ways', () => {
  const l = [make('1', ''), make('2', 'Zed Able'), make('3', 'Al Zimm'), make('4', 'Bo Baker, Cy Yo')];
  expect(names(sorted(l, { by: 'composer', flip: false }))).toEqual(['2', '4', '3', '1']);
  expect(names(sorted(l, { by: 'composer', flip: true }))).toEqual(['3', '4', '2', '1']);
});
it('sorts titles the way people count', () => { expect(names(sorted([make('Étude 10'), make('etude 2'), make('Zoo')], { by: 'title', flip: false }))).toEqual(['etude 2', 'Étude 10', 'Zoo']); });
it('knows how long a score plays, through changes of time and tempo', () => {
  const s = make('x', '', { measures: 4, times: [{ m: 0, num: 4, den: 4 }, { m: 1, num: 3, den: 4 }], tempos: [{ m: 0, bpm: 60 }, { m: 1, bpm: 90 }], events: [{ id: 'a', v: 0, start: 1920 + 480, dur: 480, notes: [{ p: 60 }] }] });
  expect(seconds(s)).toBeCloseTo(4 + 2); expect(seconds(make('empty'))).toBe(0);
});
it('searches every field', () => {
  const s = make('Ünder', 'C. Major', { head: { subtitle: 'Sky Ship' }, tags: ['Needs work'] });
  for (const q of ['under', 'SHIP major', 'needs', 'piano', '']) expect(finds(s, q)).toBe(true);
  expect(finds(s, 'under violin')).toBe(false);
});
it('treats tags that differ only in capitals as one', () => {
  expect(tidyTags([' Loud ', 'loud', 5, ''])).toEqual(['Loud']); expect(tidyTags('no')).toBeUndefined(); expect(tidyTags([])).toBeUndefined();
  expect(withTag(make('a', '', { tags: ['Loud'] }), 'LOUD', false)).toBeUndefined();
  expect(allTags([make('a', '', { tags: ['Loud'] }), make('b', '', { tags: ['loud', 'Calm'] })])).toEqual([['Calm', 1], ['Loud', 2]]);
});
it('reads tags and playlists only when they make sense', () => {
  const s = parseBackup(JSON.stringify({ ...make('a'), tags: ['x', 'X'], star: 'yes' }))[0]; expect(s.tags).toEqual(['x']); expect('star' in s).toBe(false);
  expect(tidyLists([{ id: 'l', name: ' ', scores: ['a', 'a', 4] }, { id: 'm' }, null])).toEqual([{ id: 'l', name: 'Playlist', scores: ['a'] }]);
  const got = adoptLists([{ id: 'l', name: 'Mine', scores: ['a'] }], [{ id: 'l', name: 'Mine', scores: ['a', 'gone'] }], new Map([['a', 'a2']]));
  expect(got[1]).toMatchObject({ name: 'Mine (restored)', scores: ['a2'] }); expect(got[1].id).not.toBe('l');
});
it('moves one thing in a list', () => { expect(moved([1, 2, 3, 4], 3, 0)).toEqual([4, 1, 2, 3]); expect(moved([1, 2, 3], 0, 1)).toEqual([2, 1, 3]); });
