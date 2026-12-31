// Finding chord symbols and lyrics among the words on a printed page.
import { describe, expect, it } from 'vitest';
import { chordsIn, lyricsUnder, wordsOf, type Under, type Word } from '../src/import/words';

const w = (s: string, x0: number, y = 100, size = 12, font = 'Text'): Word => ({ s, x0, x1: x0 + s.length * size * 0.5, y, size, font });
const notes = (...xs: number[]): Under[] => xs.map((x) => ({ x0: x - 3, cx: x, staff: 0, rest: false, up: true }));
const names = (l: Word[], signs: Parameters<typeof chordsIn>[1] = []) => chordsIn(l, signs).map((c) => c.name);

it('splits text into words at spaces and gaps', () => {
  const chars = [...'Lit tle'].map((c, i) => ({ c, x: i * 6, y: 10, size: 12, w: 6, font: 'T' })); expect(wordsOf(chars).map((x) => x.s)).toEqual(['Lit', 'tle']);
  expect(wordsOf([{ c: 'a', x: 0, y: 10, size: 12, w: 6, font: 'T' }, { c: 'b', x: 9, y: 10, size: 12, w: 6, font: 'T' }, { c: '\ufb02', x: 15, y: 10, size: 12, w: 6, font: 'T' }]).map((x) => x.s)).toEqual(['a', 'bfl']);
});

describe('chord symbols', () => {
  it('reads plain ones, and ones in pieces', () => {
    expect(names([w('Am7', 10), w('B♭', 60), w('/', 72.5), w('D', 79), w('maj7', 200, 97, 8)])).toEqual(['Am7', 'Bb/D']);
    expect(names([w('E', 10), w('maj7', 22, 96, 8)], [{ name: 'flat', x0: 16.5, x1: 21, y: 96 }])).toEqual(['Ebmaj7']);
  });
  it('leaves sentences alone', () => { expect(names([w('A', 10), w('little', 20), w('slower', 62)])).toEqual([]); expect(names([w('Gently', 10)])).toEqual([]); });
});

describe('lyrics', () => {
  it('go to the notes they are under, with hyphens, held notes and verses', () => {
    const n = notes(20, 60, 100, 140, 180), at = (s: string, x: number, y: number) => w(s, x - s.length * 3, y);
    const used = lyricsUnder([at('Row', 20, 50), at('lit', 60, 50), at('tle', 100, 50), at('boat', 140, 50), at('Two', 20, 64), at('more', 60, 64), at('oars', 100, 64), at('now', 180, 64)], [{ x0: 78, x1: 82, y: 46 }, { x0: 153, x1: 184, y: 50.5 }], n, 5, new Set());
    expect(used.length).toBe(8); expect(n.map((c) => c.words)).toEqual([['Row', 'Two'], ['lit-', 'more'], ['tle', 'oars'], ['boat'], ['_', 'now']]);
  });
  it('are not directions or chords that happen to be there', () => {
    const n = notes(20, 60, 100); expect(lyricsUnder([w('cresc.', 30, 50)], [], n, 5, new Set())).toEqual([]);
    expect(lyricsUnder([w('C', 17, 50), w('G7', 57, 50), w('Am', 97, 50)], [], n, 5, new Set())).toEqual([]);
  });
  it('know a line with a single word by how the others looked', () => { const n = notes(20, 60), known = new Set(['Text/24']); lyricsUnder([w('me', 14, 50)], [], n, 5, known); expect(n[0].words).toEqual(['me']); });
});
