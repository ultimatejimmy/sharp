import { describe, expect, it } from 'vitest';
import { DRUMSET, PERCUSSION, TAIKO, fromKey, inOrder, nextPiece, pieceAt, pieceOf } from '../src/drums';
import { toMidi } from '../src/export/midi';
import { toMusicXML } from '../src/export/musicxml';
import { fromMidi } from '../src/import/midi';
import { fromMusicXML } from '../src/import/musicxml';
import { instrument } from '../src/instruments';
import { changePart, clefAt, endOf, freshPart, layHits, layout, newScore, setClef, staffInfo, tidyClefs, type Ev, type Score } from '../src/model';
import { notateMeasure } from '../src/notate';
import { perform } from '../src/perform';

const ev = (id: string, v: number, start: number, dur: number, ...ps: number[]): Ev => ({ id, v, start, dur, notes: ps.map((p) => ({ p })) });
const kit = (events: Ev[] = [], more: Partial<Score> = {}): Score => ({ ...newScore({ measures: 2, parts: [{ inst: 'drums' }] }), events, ...more });
const beat = () => kit([ev('a', 0, 0, 240, 36, 42), ev('b', 0, 240, 240, 42), ev('c', 0, 480, 240, 38, 42), ev('d', 0, 720, 240, 46), ev('e', 0, 960, 960, 49, 57)]);
const plain = (s: Score) => s.events.map((e) => [e.v, e.start, e.dur, e.notes.map((n) => n.p)]);

describe('drum pieces', () => {
  it('gives every drum a place and head of its own, and a pad', () => {
    for (const k of [DRUMSET, PERCUSSION, TAIKO]) {
      expect(new Set(k.pieces.map((x) => x.at + x.head)).size).toBe(k.pieces.length);
      expect([...k.pads].sort((a, b) => a - b)).toEqual(k.pieces.map((x) => x.p).sort((a, b) => a - b));
      for (const x of k.pieces) expect(pieceAt(k, x.at, x.head)).toBe(x);
    }
  });
  it('writes other kits\' numbers as the nearest drum, and leaves no pitch without one', () => {
    expect([35, 40, 59].map((p) => pieceOf(DRUMSET, p).name)).toEqual(['Kick', 'Snare', 'Ride']);
    for (let p = 0; p < 128; p++) for (const k of [DRUMSET, TAIKO]) expect(k.pieces).toContain(pieceOf(k, p));
  });
  it('puts the set under the hands anywhere on the keyboard', () => {
    for (const c of [36, 60, 84]) expect([0, 2, 6, 13].map((d) => pieceOf(DRUMSET, fromKey(DRUMSET, c + d)).name)).toEqual(['Kick', 'Snare', 'Closed hi-hat', 'Crash']);
    expect(fromKey(PERCUSSION, 60)).toBe(60);
    expect([48, 53, 57, 60].map((p) => fromKey(TAIKO, p))).toEqual([36, 48, 60, 36]);
  });
  it('steps through the set without wandering off into the bongos', () => {
    expect(pieceOf(DRUMSET, nextPiece(DRUMSET, 36, 1)).name).toBe('Low floor tom');
    expect(nextPiece(DRUMSET, inOrder(DRUMSET)[0].p, -1)).toBe(inOrder(DRUMSET)[0].p);
  });
});

describe('layering hits', () => {
  it('adds a kick and snare under a hi-hat without wiping it', () => {
    let s = layHits(kit(), 0, [0, 240, 480, 720].map((start) => ({ start, notes: [{ p: 42 }] }))).score;
    s = layHits(s, 0, [{ start: 0, notes: [{ p: 36 }] }, { start: 480, notes: [{ p: 38 }] }]).score;
    expect(plain(s)).toEqual([[0, 0, 240, [36, 42]], [0, 240, 240, [42]], [0, 480, 240, [38, 42]], [0, 720, 240, [42]]]);
  });
  it('lasts to the end of the beat, and makes room between hits', () => {
    const s = layHits(kit([ev('a', 0, 0, 960, 49)]), 0, [{ start: 360, notes: [{ p: 38 }] }]).score;
    expect(plain(s)).toEqual([[0, 0, 360, [49]], [0, 360, 120, [38]]]);
    expect(layHits(kit(), 0, [{ start: 0, notes: [{ p: 36 }] }]).score.events.map(endOf)).toEqual([480]);
  });
});

describe('the drum staff', () => {
  it('has a clef that stays, and no accidentals', () => {
    const s = kit([ev('a', 0, 0, 480, 37, 42)], { keys: [{ m: 0, fifths: 4 }] });
    expect(clefAt(setClef(s, 0, 0, null, 'bass'), 0, 0)).toBe('percussion');
    const heads = notateMeasure(s, 0, 0).voices[0].flatMap((i) => i.heads);
    expect(heads.map((h) => [h.step + h.octave, h.shape, h.accidental])).toEqual([['C5', 'X', null], ['G5', 'X', null]]);
  });
  it('keeps the notes when an instrument is swapped for drums and back', () => {
    const s: Score = { ...newScore({ measures: 1, parts: [{ inst: 'flute' }] }), events: [ev('a', 0, 0, 480, 73)], clefs: tidyClefs([{ t: 0, staff: 0, clef: 'bass' }], { parts: [{ inst: 'flute' }] }) };
    const d = changePart(s, 0, freshPart('drums'));
    expect(staffInfo(d, 0).inst.id).toBe('drums'); expect(d.clefs).toBeUndefined();
    expect(changePart(d, 0, freshPart('flute')).events).toEqual(s.events);
  });
  it('plays the drum that is written, and a trill as a roll', () => {
    const s = kit([{ ...ev('a', 0, 0, 480, 40), marks: ['trill'] }]);
    const l = perform(s).strikes;
    expect(l.length).toBeGreaterThan(3); expect(new Set(l.map((x) => x.p))).toEqual(new Set([38]));
  });
});

describe('drums in files', () => {
  it('survives MusicXML', () => {
    const s = beat(), xml = toMusicXML(s);
    expect(xml).toContain('<sign>percussion</sign>'); expect(xml).toContain('<notehead>circle-x</notehead>'); expect(xml).toContain('<midi-unpitched>37</midi-unpitched>'); expect(xml).not.toContain('<pitch>');
    const back = fromMusicXML(xml).score;
    expect(back.parts).toEqual([{ inst: 'drums' }]); expect(plain(back)).toEqual(plain(s));
  });
  it('reads a drum part beside others by where its notes sit, when that is all it says', () => {
    const note = (at: string, head: string) => `<note><unpitched><display-step>${at[0]}</display-step><display-octave>${at[1]}</display-octave></unpitched><duration>1</duration><voice>1</voice><type>quarter</type>${head && `<notehead>${head}</notehead>`}</note>`;
    const { score, notes } = fromMusicXML(`<score-partwise><part-list><score-part id="P1"><part-name>Flute</part-name></score-part><score-part id="P2"><part-name>Drumset</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>1</divisions><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note></measure></part>
      <part id="P2"><measure number="1"><attributes><divisions>1</divisions><clef><sign>percussion</sign></clef></attributes>${note('F4', '')}${note('G5', 'x')}${note('C5', '')}${note('A5', 'x')}</measure></part></score-partwise>`);
    expect(layout(score).map((x) => x.inst.id)).toEqual(['flute', 'drums']);
    expect(score.events.filter((e) => e.v === 2).map((e) => e.notes[0].p)).toEqual([36, 42, 38, 49]);
    expect(notes.join()).not.toMatch(/left out/);
  });
  it('survives MIDI on the drum channel, with other instruments beside it', () => {
    const s: Score = { ...newScore({ measures: 1, parts: [{ inst: 'flute' }, { inst: 'drums' }, { inst: 'taiko' }] }), events: [ev('f', 0, 0, 1920, 72), ...beat().events.map((e) => ({ ...e, v: 2 })), ev('t', 4, 0, 480, 48), ev('u', 4, 480, 480, 72)] };
    const back = fromMidi(toMidi(s)).score;
    expect(layout(back).map((x) => x.inst.id)).toEqual(['flute', 'drums', 'taiko']);
    const hits = (x: Score) => x.events.filter((e) => e.v >= 2).map((e) => [e.v, e.start, e.notes.map((n) => n.p)]).sort((a, b) => +a[0] - +b[0] || +a[1] - +b[1]);
    expect(hits(back)).toEqual(hits(s));
  });
  it('knows drums by name', () => {
    expect(instrument('drums').kit).toBe(DRUMSET);
  });
});
