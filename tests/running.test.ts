import { expect, it } from 'vitest';
import * as M from '../src/model';
import { toMusicXML } from '../src/export/musicxml';
import { fromMusicXML } from '../src/import/musicxml';
import { infoOf, mentions, printCss, rowOn, type Running, tidyRunning, USUAL } from '../src/running';
import { parseBackup } from '../src/storage';

const mine: Running = { header: { ...USUAL.header, left: '[title] – [Composer]', right: 'Page [page] of [pages]', first: true }, footer: { ...USUAL.footer, middle: 'Do <not> "copy" [nonsense]' }, swap: true };
const score = M.newScore({ title: 'Tune', composer: 'C. Major', running: mine }), info = infoOf(score);
it('fills in the words and swaps the sides on even pages', () => {
  expect(rowOn(mine, 'header', 0, 3, info)).toEqual({ left: 'Tune – C. Major', middle: '', right: 'Page 1 of 3' });
  expect(rowOn(mine, 'header', 1, 3, info)).toEqual({ left: 'Page 2 of 3', middle: '', right: 'Tune – C. Major' });
  expect(rowOn({ ...mine, swap: false }, 'header', 1, 3, info)!.right).toBe('Page 2 of 3');
  expect(rowOn(mine, 'footer', 0, 3, info)!.middle).toBe('Do <not> "copy" [nonsense]');
});
it('usually numbers the pages from the second on', () => {
  expect(rowOn(USUAL, 'header', 0, 3, info)).toBeNull(); expect(rowOn(USUAL, 'footer', 1, 3, info)).toBeNull();
  expect(rowOn(USUAL, 'header', 1, 3, info)!.left).toBe('2'); expect(rowOn(USUAL, 'header', 2, 3, info)!.right).toBe('3');
});
it('a line with nothing to say takes no room', () => { expect(rowOn({ ...USUAL, footer: { ...USUAL.footer, middle: '[arranger]' } }, 'footer', 0, 1, info)).toBeNull(); expect(mentions(mine, 'copyright')).toBe(false); expect(mentions(mine, 'composer')).toBe(true); });
it('survives MusicXML and backups, and damage', () => {
  expect(fromMusicXML(toMusicXML(score), 'x').score.running).toEqual(mine);
  expect(parseBackup(JSON.stringify(score))[0].running).toEqual(mine);
  expect('running' in parseBackup(JSON.stringify({ ...score, running: 'no' }))[0]).toBe(false);
  expect(tidyRunning({ header: { left: 5, right: 'x'.repeat(500), size: 900 }, footer: null })).toEqual({ ...USUAL, header: { ...USUAL.header, right: 'x'.repeat(120) } });
  expect(tidyRunning(USUAL)).toBeUndefined();
});
it('keeps typed words out of the style sheet’s way', () => {
  const css = printCss(mine, info); expect(css).toContain('counter(page) " of " counter(pages)'); expect(css).not.toContain('<not>'); expect(css).not.toContain('"copy"');
});
