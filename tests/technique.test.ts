// Rolled chords, tremolos, glissandos, fingers, directions, sections, changing key, and matching a video.
import { describe, expect, it } from 'vitest';
import { newScore, clearSymbols, deleteMeasure, insertMeasure, moveTag, sections, setSection, toggleLine, toggleMark, toggleShake, type Ev, type Score } from '../src/model';
import { halfSteps, stayPut, toKey } from '../src/transpose';
import { perform } from '../src/perform';
import { notateMeasure } from '../src/notate';
import { toMusicXML } from '../src/export/musicxml';
import { fromMusicXML } from '../src/import/musicxml';
import { parseBackup } from '../src/storage';
import { heardAt, matched, pin, tidyVideo } from '../src/video';

const ev = (id: string, v: number, start: number, dur: number, ps: number[], x: Partial<Ev> = {}): Ev => ({ id, v, start: start * 480, dur: dur * 480, notes: ps.map((p) => ({ p })), ...x });
const score = (events: Ev[], x: Partial<Score> = {}): Score => ({ ...newScore({ title: 'T' }), measures: 4, events: [...events].sort((a, b) => a.start - b.start || a.v - b.v), ...x });
const played = (s: Score) => perform(s).strikes.map((h) => [h.t, h.d, h.p]);

describe('playing', () => {
  it('rolls a chord from the bottom, or from the top', () => {
    const s = score([ev('a', 0, 0, 1, [60, 64, 67])]);
    expect(played(toggleMark(s, new Set(['a']), 'roll'))).toEqual([[0, 480, 60], [40, 440, 64], [80, 400, 67]]);
    const down = toggleMark(toggleMark(s, new Set(['a']), 'roll'), new Set(['a']), 'rollDown');
    expect(down.events[0].marks).toEqual(['rollDown']); expect(played(down).map((h) => h[2])).toEqual([67, 64, 60]);
  });
  it('rolls on across both hands', () => {
    const s = toggleMark(score([ev('a', 0, 0, 2, [64, 67]), ev('b', 2, 0, 2, [48, 55])]), new Set(['a', 'b']), 'roll');
    expect(played(s).map((h) => [h[0], h[2]])).toEqual([[0, 48], [40, 55], [80, 64], [120, 67]]);
  });
  it('repeats a note', () => {
    const s = score([ev('a', 0, 0, 1, [60])]), n = (k: 'trem1' | 'trem2' | 'trem3') => played(toggleMark(s, new Set(['a']), k)).length;
    expect([n('trem1'), n('trem2'), n('trem3')]).toEqual([2, 4, 8]);
  });
  it('goes back and forth between two notes', () => {
    const s = toggleShake(score([ev('a', 0, 0, 1, [60]), ev('b', 0, 1, 1, [64])]), new Set(['a', 'b']))!;
    const h = played(s); expect(h.length).toBe(16); expect(h.map((x) => x[2]).join()).toBe(Array.from({ length: 16 }, (_, i) => (i % 2 ? 64 : 60)).join()); expect(h.map((x) => x[0])).toEqual(Array.from({ length: 16 }, (_, i) => i * 60));
  });
  it('slides over the white keys on a piano', () => {
    const s = score([ev('a', 0, 0, 1, [60]), ev('b', 0, 1, 1, [72])]);
    expect(played(toggleLine(s, s.events[0], s.events[1], 'gliss')).map((h) => h[2])).toEqual([60, 62, 64, 65, 67, 69, 71, 72]);
  });
});

describe('two-note tremolo', () => {
  it('splits one chord, and writes each note as long as both', () => {
    const s = toggleShake(score([ev('a', 0, 0, 4, [60, 64, 67])]), new Set(['a']))!;
    expect(s.events.map((e) => [e.start, e.dur, e.notes.map((n) => n.p)])).toEqual([[0, 960, [60]], [960, 960, [64, 67]]]);
    const items = notateMeasure(s, 0, 0).voices[0]; expect(items.map((i) => [i.type, i.shake])).toEqual([[1920, 0], [1920, 1]]);
  });
  it('refuses notes of different lengths', () => { expect(toggleShake(score([ev('a', 0, 0, 1, [60]), ev('b', 0, 1, 2, [64])]), new Set(['a', 'b']))).toBeNull(); });
  it('comes off again', () => { const s = toggleShake(score([ev('a', 0, 0, 1, [60]), ev('b', 0, 1, 1, [64])]), new Set(['a', 'b']))!; expect(toggleShake(s, new Set(['b']))!.events.some((e) => e.marks?.length)).toBe(false); });
});

describe('changing the key', () => {
  it('knows the distance', () => { expect([halfSteps(0, 2, true), halfSteps(0, 2, false), halfSteps(0, -3, true), halfSteps(6, -6, true)]).toEqual([2, -10, 3, 0]); });
  it('moves notes, keys and chord symbols, and keeps how notes are spelled', () => {
    const s = score([ev('a', 0, 0, 1, [60, 66])], { keys: [{ m: 0, fifths: 0 }, { m: 2, fifths: 1 }], chords: [{ t: 0, name: 'F#m7/E' }] }), up = toKey(s, 0, -3, true)!;
    expect(up.events[0].notes.map((n) => n.p)).toEqual([63, 69]); expect(up.keys.map((k) => k.fifths)).toEqual([-3, -2]); expect(up.chords![0].name).toBe('Am7/G');
    const back = toKey(up, -3, 0, false)!; expect(back.events[0].notes.map((n) => n.p)).toEqual([60, 66]); expect(back.keys).toEqual(s.keys); expect(back.chords).toEqual(s.chords);
    const names = (x: Score) => notateMeasure(x, 0, 0).voices[0][0].heads.map((h) => h.step + h.alter); expect(names(back)).toEqual(names(s));
  });
  it('stops at the end of the keyboard', () => { expect(toKey(score([ev('a', 0, 0, 1, [107])]), 0, 2, true)).toBeNull(); expect(toKey(score([ev('a', 0, 0, 1, [107])]), 0, 2, false)).not.toBeNull(); });
});

describe('sections, directions and fingers', () => {
  it('name a measure once and move along with it', () => {
    let s = setSection(setSection(score([]), 2, ' Theme '), 0, 'Intro'); expect(sections(s).map((x) => [x.m, x.name])).toEqual([[0, 'Intro'], [2, 'Theme']]);
    s = insertMeasure(s, 1); expect(sections(s).map((x) => x.m)).toEqual([0, 3]);
    expect(sections(setSection(s, 0, '')).length).toBe(1);
  });
  it('move a dynamic to another note', () => {
    const s = moveTag(score([ev('a', 0, 0, 1, [60], { dyn: 'mf', text: 'gently' }), ev('b', 0, 1, 1, [62])]), 'dyn', 'a', 'b');
    expect(s.events.map((e) => [e.dyn, e.text])).toEqual([[undefined, 'gently'], ['mf', undefined]]);
  });
  it('are cleared with the symbols', () => { const s = clearSymbols(score([{ ...ev('a', 0, 0, 1, [60], { text: 'x' }), notes: [{ p: 60, finger: 2 }] }]), new Set(['a'])); expect(JSON.stringify(s.events)).not.toMatch(/text|finger/); });
});

describe('files', () => {
  const full = () => {
    let s = score([{ ...ev('a', 0, 0, 1, [60, 64], { text: 'gently & slow', marks: ['roll'] }), notes: [{ p: 60, finger: 1 }, { p: 64, finger: 3 }] }, ev('b', 0, 1, 1, [72], { marks: ['trem3'] }), ev('c', 0, 2, 1, [60]), ev('d', 0, 3, 1, [67]), ev('e', 2, 0, 2, [48], { marks: ['shake'] }), ev('f', 2, 2, 2, [55]), ev('g', 0, 4, 4, [52, 60], { marks: ['rollDown'] })]);
    s = toggleLine(s, s.events.find((e) => e.id === 'c')!, s.events.find((e) => e.id === 'd')!, 'gliss'); return setSection(s, 1, 'Theme');
  };
  it('MusicXML keeps all of it', () => {
    const xml = toMusicXML(full()); for (const x of ['<arpeggiate/>', 'direction="down"', '<tremolo type="single">3', '<tremolo type="start">3', '<fingering>3', '<glissando type="start"', '<rehearsal>Theme']) expect(xml).toContain(x);
    const { score: s } = fromMusicXML(xml); const by = (v: number, start: number) => s.events.find((e) => e.v === v && e.start === start * 480)!;
    expect(by(0, 0)).toMatchObject({ text: 'gently & slow', marks: ['roll'], notes: [{ p: 60, finger: 1 }, { p: 64, finger: 3 }] });
    expect(by(0, 1).marks).toEqual(['trem3']); expect(by(2, 0)).toMatchObject({ dur: 960, marks: ['shake'] }); expect(by(2, 2)).toMatchObject({ dur: 960 }); expect(by(0, 4).marks).toEqual(['rollDown']);
    expect(s.lines!.map((l) => l.kind)).toEqual(['gliss']); expect(sections(s)).toMatchObject([{ m: 1, name: 'Theme' }]);
  });
  it('a backup keeps it, and drops what makes no sense', () => {
    const s = full(); expect(parseBackup(JSON.stringify({ scores: [s] }))[0]).toMatchObject({ events: s.events, lines: s.lines, signs: s.signs });
    const bad = { ...s, signs: [{ m: 0, kind: 'section' }], events: [{ ...s.events[0], text: 7, notes: [{ p: 60, finger: 9 }] }] }; const [r] = parseBackup(JSON.stringify({ scores: [bad] }));
    expect(r.signs ?? []).toEqual([]); expect(JSON.stringify(r.events)).not.toMatch(/text|finger/);
  });
});

describe('matching a video', () => {
  const at = (m: number) => m * 2;
  it('goes by the score past the last match, and by the video between two', () => {
    expect(matched([], 0, at)).toBeNull(); expect(matched([{ m: 1, t: 10 }], 6, at)).toBe(14); expect(matched([{ m: 1, t: 10 }], 0, at)).toBe(8);
    expect(matched([{ m: 0, t: 10 }, { m: 4, t: 26 }], 4, at)).toBe(18); expect(matched([{ m: 2, t: 1 }], 0, at)).toBe(0);
  });
  it('finds the way back from the video to the score, at the pace of the video', () => {
    const pins = [{ m: 1, t: 10 }, { m: 9, t: 30 }], secs = (m: number) => m * 2; // the video takes 20 seconds for what the score plays in 16
    expect(matched(pins, 22, secs)).toBe(35); expect(matched(pins, 0, secs)).toBe(7.5);
    for (const x of [0, 2, 9, 18, 22]) expect(heardAt(pins, matched(pins, x, secs)!, secs)).toBeCloseTo(x);
    expect(heardAt([{ m: 1, t: 10 }], 7, secs)).toBe(-1); expect(heardAt([], 7, secs)).toBeNull();
  });
  it('drops matches a new one contradicts', () => { const v = { id: 'dQw4w9WgXcQ', pins: [{ m: 0, t: 10 }, { m: 4, t: 26 }, { m: 8, t: 40 }] }; expect(pin(v, 6, 30).pins!.length).toBe(4); expect(pin(v, 6, 5).pins).toEqual([{ m: 6, t: 5 }, { m: 8, t: 40 }]); });
  it('moves along with the measures and survives saving', () => {
    const s = score([], { video: { id: 'dQw4w9WgXcQ', pins: [{ m: 0, t: 1 }, { m: 2, t: 5 }] } });
    expect(insertMeasure(s, 1).video!.pins!.map((p) => p.m)).toEqual([0, 3]); expect(deleteMeasure(s, 2).video!.pins!.map((p) => p.m)).toEqual([0]);
    expect(tidyVideo(s.video)).toEqual(s.video); expect(tidyVideo({ id: 'dQw4w9WgXcQ', pins: [{ m: -1, t: 2 }, 'x'] })).toEqual({ id: 'dQw4w9WgXcQ' });
  });
});

describe('adding or taking away an 8va', () => {
  const four = [0, 1, 2, 3].map((i) => ev('n' + i, 0, i, 1, [84 + i])), plain = score(four);
  const line = (kind: '8va' | '15ma') => toggleLine(plain, four[1], four[2], kind);
  const ps = (s: Score) => s.events.map((e) => e.notes[0].p), page = (s: Score) => notateMeasure(s, 0, 0).voices[0].map((i) => i.heads[0].step + i.heads[0].octave);
  it('leaves the notes where they are on the page, there and back', () => {
    const up = stayPut(plain, line('8va'))!; expect(ps(up.score)).toEqual([84, 97, 98, 87]); expect(page(up.score)).toEqual(page(plain)); expect([...up.by]).toEqual([['n1', 12], ['n2', 12]]);
    const back = stayPut(up.score, { ...up.score, lines: [] })!; expect(ps(back.score)).toEqual(ps(plain)); expect(page(back.score)).toEqual(page(plain));
  });
  it('knows when nothing moves or a piano runs out', () => { const s = { ...plain }; expect(stayPut(plain, s)!.score).toBe(s); expect(stayPut(plain, line('15ma'))).toBeNull(); });
});
