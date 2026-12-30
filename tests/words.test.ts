import { describe, expect, test } from 'vitest';
import { chordFrom, chordXml, moveChord, nameChord, parseChord, showChord } from '../src/chords';
import { fillHolds, readWords, sung, syllables, writeWords } from '../src/lyrics';
import { deleteMeasure, freshPart, insertMeasure, layout, newScore, setChord, toggleTie, type Ev, type Score } from '../src/model';
import { toMusicXML } from '../src/export/musicxml';
import { fromMusicXML } from '../src/import/musicxml';
import { notateMeasure } from '../src/notate';
import { parseBackup } from '../src/storage';

const line = (...ps: number[]): Ev[] => ps.map((p, i) => ({ id: 'n' + i, v: 0, start: i * 480, dur: 480, notes: [{ p }] }));
const tune = (n = 8) => ({ ...newScore({ measures: 4 }), events: line(...Array.from({ length: n }, (_, i) => 60 + i)) });

describe('chord symbols', () => {
  test('are read the way people type them', () => {
    for (const [a, b] of [['c', 'C'], ['bb', 'Bb'], ['bbm7', 'Bbm7'], ['F♯m', 'F#m'], ['Cmin7', 'Cm7'], ['C-7', 'Cm7'], ['CM7', 'Cmaj7'], ['Cmaj', 'C'], ['d/f#', 'D/F#'], ['Bø', 'Bm7b5'], ['B°7', 'Bdim7'], ['G+', 'Gaug'], ['Asus', 'Asus4'], ['E7#9', 'E7#9'], ['C6/9', 'C6/9'], ['Am(add9)', 'Am(add9)'], ['nc', 'N.C.']]) expect(parseChord(a), a).toBe(b);
    for (const x of ['', 'H', 'hello', 'Bad', 'Dear', 'C?', '7']) expect(parseChord(x), x).toBeNull();
    expect([showChord('Bbm7b5/Db'), showChord('F#7#9'), showChord('Gsus4')]).toEqual(['B♭m7♭5/D♭', 'F♯7♯9', 'Gsus4']);
  });
  test('are named from the notes', () => {
    const n = (ps: number[], f = 0) => nameChord(ps, f)[0];
    expect(n([48, 64, 67])).toBe('C'); expect(n([57, 60, 64])).toBe('Am'); expect(n([52, 60, 67])).toBe('C/E'); expect(n([43, 59, 62, 65])).toBe('G7');
    expect(n([54, 62, 69], 2)).toBe('D/F#'); expect(n([56, 64, 71])).toBe('E/G#'); expect(n([56, 60, 63], -3)).toBe('Ab'); expect(n([49, 52, 56], 4)).toBe('C#m');
    expect(n([48, 67])).toBe('C5'); expect(n([48, 64])).toBe('C'); expect(n([60, 62, 67])).toBe('Csus2'); expect(n([46, 62, 65, 69], -1)).toBe('Bbmaj7'); expect(n([59, 62, 65, 69])).toBe('Bm7b5');
    expect(nameChord([60], 0)).toEqual([]);
  });
  test('move for players who read in another key, and back', () => {
    expect([moveChord('C', 2), moveChord('Bbm7/Db', 2), moveChord('Eb', 3), moveChord('N.C.', 3)]).toEqual(['D', 'Cm7/Eb', 'C', 'N.C.']);
    for (const x of ['C', 'F#m7', 'Ab/C', 'Gsus4']) for (const d of [1, 2, 3]) expect(moveChord(moveChord(x, d), -d)).toBe(x);
  });
  test('go through MusicXML', () => {
    const back = (x: string) => {
      const q = chordXml(x, 0, 1), get = (t: string) => q.match(new RegExp(`<${t}[^>]*>([^<]*)`))?.[1];
      return chordFrom({ root: get('root-step')!, alter: +(get('root-alter') ?? 0), kind: get('kind')!, text: q.match(/kind text="([^"]*)"/)?.[1], bass: get('bass-step'), bassAlter: +(get('bass-alter') ?? 0), degrees: get('degree-value') ? [{ value: +get('degree-value')!, alter: +get('degree-alter')!, type: get('degree-type')! }] : [] });
    };
    for (const x of ['C', 'Bbm7/Db', 'F#m7b5', 'Gsus4', 'Cadd9', 'Am(add9)', 'E7#9', 'Dbmaj7', 'C6/9', 'N.C.', 'Bdim7', 'G13']) expect(back(x), x).toBe(x);
  });
  test('stay with their measures', () => {
    let s = setChord(setChord(setChord(tune(), 0, 'C'), 1920, 'G'), 3840, 'Am');
    expect(insertMeasure(s, 1).chords!.map((c) => c.t)).toEqual([0, 3840, 5760]);
    expect(deleteMeasure(s, 1).chords).toEqual([{ t: 0, name: 'C' }, { t: 1920, name: 'Am' }]);
    for (const t of [0, 1920, 3840]) s = setChord(s, t, null);
    expect('chords' in s).toBe(false);
  });
});

describe('lyrics', () => {
  test('split into syllables', () => {
    expect(syllables('A-ma-zing  grace__ * how')).toEqual(['A-', 'ma-', 'zing', 'grace', '_', '_', '', 'how']);
    expect(syllables("don't - rock-")).toEqual(["don't", 'rock-']); expect(syllables('  ')).toEqual([]);
  });
  test('land on the notes and read back the same', () => {
    for (const text of ['A-ma-zing grace__ * how sweet', 'glo- _ _ ria a', '* * late', 'one', '']) {
      const { score, over } = writeWords(tune(10), 0, 0, 0, text); expect(over).toBe(0);
      const again = readWords(score, 0, 0, 0); expect(writeWords(tune(10), 0, 0, 0, again).score.events, text).toEqual(score.events); expect(readWords(writeWords(tune(10), 0, 0, 0, again).score, 0, 0, 0)).toBe(again);
    }
    expect(readWords(writeWords(tune(), 0, 0, 0, 'A-ma-zing grace__ * how').score, 0, 0, 0)).toBe('A-ma-zing grace__ * how');
    const two = writeWords(writeWords(tune(4), 0, 0, 0, 'a b c d').score, 0, 960, 0, 'x y z'); expect(two.over).toBe(1); expect(readWords(two.score, 0, 0, 0)).toBe('a b x y');
    expect(writeWords(two.score, 0, 0, 0, '').score.events.some((e) => e.lyrics)).toBe(false);
    const verse = writeWords(two.score, 0, 0, 1, 'second verse').score; expect(verse.events[0].lyrics).toEqual(['a', 'second']); expect(readWords(verse, 0, 0, 0)).toBe('a b x y');
  });
  test('skip a note that is tied over', () => {
    const same = { ...newScore({ measures: 2 }), events: line(60, 60, 62) }, tied = toggleTie(same, new Set(['n0:60']))!;
    expect(writeWords(tied, 0, 0, 0, 'long day').score.events.map((e) => e.lyrics?.[0])).toEqual(['long', undefined, 'day']);
  });
  test('know where their hyphens and lines go', () => {
    const all = sung(writeWords(tune(), 0, 0, 0, 'glo- _ ria__ end').score);
    expect(all.map((x) => [x.text, x.join, x.to])).toEqual([['glo', '-', 960], ['ria', '_', 1920], ['end', '', 2400]]);
  });
  test('from other apps are held as far as they go', () => {
    const s = tune(6); s.events = s.events.map((e, i) => { const w = ['glo-', '', 'ria_', '', '', 'x'][i]; return w ? { ...e, lyrics: [w] } : e; });
    expect(readWords(fillHolds(s), 0, 0, 0)).toBe('glo- _ ria__ x');
  });
});

describe('instruments whose players read another key', () => {
  const band = (id: string, fifths = 0): Score => { const s = newScore({ measures: 2, fifths, parts: [freshPart(id)] }); s.events = line(60, 64, 67).map((e) => ({ ...e, notes: [{ p: e.notes[0].p - (id === 'bari-sax' ? 12 : 0) }] })); return s; };
  const shown = (s: Score) => notateMeasure(s, 0, 0).voices[0].filter((i) => i.kind === 'note').map((i) => i.heads.map((h) => h.step + (h.accidental ?? '') + h.octave).join());
  test('see their own notes', () => {
    expect(shown(band('clarinet'))).toEqual(['D4', 'F4', 'A4']); // F sharp, from the key signature
    expect(shown(band('alto-sax'))).toEqual(['A4', 'C5', 'E5']); expect(shown(band('tenor-sax'))).toEqual(['D5', 'F5', 'A5']);
    expect(shown(band('bari-sax'))).toEqual(['A4', 'C5', 'E5']); expect(shown(band('horn'))).toEqual(['G4', 'B4', 'D5']); expect(shown(band('flute'))).toEqual(['C4', 'E4', 'G4']);
    expect(layout(band('bari-sax'))[0].clef).toBe('treble');
    // Six sharps and three more would be nine, so three flats it is.
    expect(shown(band('alto-sax', 6))[0]).toBe('An4');
    const plain = band('clarinet'); delete plain.parts![0].transposed; expect(shown(plain)).toEqual(['C4', 'E4', 'G4']);
  });
  test('and chords and lyrics survive MusicXML and a backup', () => {
    for (const id of ['piano', 'clarinet', 'alto-sax', 'tenor-sax', 'bari-sax', 'horn', 'trumpet']) for (const f of [0, -3, 5]) {
      let s = band(id, f); s = setChord(setChord(setChord(s, 0, 'C'), 1440, 'F#m7/E'), 720, 'Gsus4'); s = writeWords(s, 0, 0, 0, 'glo- _ ria').score; s = writeWords(s, 0, 0, 1, 'day_ x').score;
      const r = fromMusicXML(toMusicXML(s)), what = `${id} ${f}`;
      expect(r.notes, what).toEqual([]); expect(r.score.keys, what).toEqual(s.keys); expect(r.score.events.map((e) => [e.start, e.notes.map((n) => n.p), e.lyrics]), what).toEqual(s.events.map((e) => [e.start, e.notes.map((n) => n.p), e.lyrics]));
      expect(r.score.chords, what).toEqual(s.chords); expect(shown(r.score), what).toEqual(shown(s)); expect(r.score.parts?.[0].transposed, what).toBe(s.parts?.[0].transposed);
      const [b] = parseBackup(JSON.stringify(s)); expect([b.chords, b.events, b.parts]).toEqual([s.chords, s.events, s.parts]);
    }
  });
});
