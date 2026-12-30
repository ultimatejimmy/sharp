import { pieceOf } from '../src/drums';
import { describe, expect, it } from 'vitest';
import { FAMILIES, INSTRUMENTS, TUNINGS, guessInstrument, instrument } from '../src/instruments';
import * as M from '../src/model';
import { fingering } from '../src/tab';
import { toMidi } from '../src/export/midi';
import { toMusicXML } from '../src/export/musicxml';
import { fromMidi } from '../src/import/midi';
import { fromMusicXML } from '../src/import/musicxml';
import { perform } from '../src/perform';
import { notateMeasure } from '../src/notate';
import { parseBackup } from '../src/storage';

const ev = (v: number, start: number, dur: number, ...ps: number[]): M.Ev => ({ id: `${v}-${start}`, v, start, dur, notes: ps.map((p) => ({ p })) });
const score = (parts: string[], evs: M.Ev[], measures = 2) => M.placeEvents(M.newScore({ measures, parts: parts.map((inst) => ({ inst })) }), evs);
const lanes = (s: M.Score) => s.events.map((e) => [e.v, e.start, e.dur, ...e.notes.map((n) => n.p)].join()).sort();
/** One note per staff, right for each instrument, so nothing can hide. */
const everyone = (parts: string[]) => { const s = M.newScore({ measures: 2, parts: parts.map((inst) => ({ inst })) }); return M.placeEvents(s, M.layout(s).map((x) => ev(x.i * 2, 0, 960, x.clef === 'bass' ? 45 + (x.i % 3) : 64 + (x.i % 7)))); };

describe('the list of instruments', () => {
  const files = Object.keys(import.meta.glob('../public/sounds/*')).map((f) => f.split('/').pop()!);
  it('has a sound file for each, and no spare ones', () => {
    const need = new Set(INSTRUMENTS.map((x) => x.sound).filter(Boolean));
    expect(files.sort()).toEqual([...[...need].map((f) => f + '.snd'), 'LICENSE.txt'].sort());
  });
  it('is sound', () => {
    expect(new Set(INSTRUMENTS.map((x) => x.id)).size).toBe(INSTRUMENTS.length);
    expect(FAMILIES.length).toBeLessThan(12);
    for (const x of INSTRUMENTS) { expect(x.range[0]).toBeLessThan(x.range[1]); if (x.strings) expect(Math.min(...x.strings), x.id).toBeGreaterThanOrEqual(x.range[0]); expect(guessInstrument(x.name)?.id, x.name).toBe(x.id); }
  });
  it('recognises names from other apps', () => {
    for (const [n, id] of [['Violoncello', 'cello'], ['Hammond Organ', 'drawbar'], ['Classical Guitar', 'nylon'], ['Violins 1', 'violin'], ['Tenor Saxophone', 'tenor-sax'], ['Trumpet in Bb 2', 'trumpet'], ['Electric Bass', 'bass']]) expect(guessInstrument(n)?.id, n).toBe(id);
    expect(guessInstrument('Xyzzy')).toBeNull();
  });
});

describe('a score with several instruments', () => {
  it('leaves plain piano scores as they were', () => {
    const s = M.newScore({ measures: 2 });
    expect(s.parts).toBeUndefined(); expect(M.newScore({ measures: 2, parts: [{ inst: 'piano' }] }).parts).toBeUndefined();
    expect(M.layout(s).map((x) => [x.label, x.clef])).toEqual([['Right hand', 'treble'], ['Left hand', 'bass']]);
  });
  it('gives organ its pedals and guitar one staff', () => {
    expect(M.layout(score(['organ', 'steel', 'viola'], [])).map((x) => [x.part.inst, x.clef])).toEqual([['organ', 'treble'], ['organ', 'bass'], ['organ', 'bass'], ['steel', 'treble'], ['viola', 'alto']]);
  });
  it('keeps notes, clefs and lines with their instrument through every change', () => {
    let s = everyone(['violin', 'organ', 'cello']); s = M.setClef(s, 4, 0, null, 'treble');
    const mine = (x: M.Score, inst: string) => { const l = M.layout(x); return x.events.filter((e) => l[M.staffOf(e.v)].part.inst === inst).map((e) => e.notes[0].p); };
    const cello = mine(s, 'cello'), organ = mine(s, 'organ');
    const moved = M.movePart(s, 2, 0);
    expect(mine(moved, 'cello')).toEqual(cello); expect(mine(moved, 'organ')).toEqual(organ); expect(M.clefAt(moved, 0, 0)).toBe('treble');
    expect(lanes(M.movePart(moved, 0, 2))).toEqual(lanes(s));
    const less = M.removePart(s, 1); expect(less.events.length).toBe(2); expect(mine(less, 'cello')).toEqual(cello);
    expect(lanes(M.removePart(M.addPart(s, { inst: 'flute' }), 3))).toEqual(lanes(s));
    expect(M.onlyPart(s, 1).events.length).toBe(3);
  });
  it('never loses music when an organ becomes a flute', () => {
    const s = everyone(['organ']), f = M.changePart(s, 0, { inst: 'flute' });
    expect(f.events.length).toBe(3); expect(M.layout(f).length).toBe(3);
    expect(M.layout(M.changePart(score(['organ'], [ev(0, 0, 480, 72)]), 0, { inst: 'flute' })).length).toBe(1);
  });
  it('finds notes an instrument cannot play', () => {
    const s = score(['violin'], [ev(0, 0, 480, 50), ev(0, 480, 480, 60)]); expect(M.outOfRange(s, 0)).toEqual([M.noteKey('0-0', 50)]);
    const g = (tuning?: string) => M.outOfRange({ ...score([], [ev(0, 0, 480, 38)]), parts: [{ inst: 'steel', tuning }] }, 0).length;
    expect([g(), g('dropD')]).toEqual([1, 0]);
  });
  it('writes guitar an octave above its sound', () => {
    const s = score(['steel'], [ev(0, 0, 480, 40)]), p = notateMeasure(s, 0, 0);
    expect(JSON.stringify(p)).toMatch(/"?[eE]\/?3|"oct(ave)?":3/); expect(perform(s).strikes[0].p).toBe(40);
  });
  it('one instrument’s dynamics leave the others alone', () => {
    const s = score(['violin', 'cello'], [{ ...ev(0, 0, 480, 72), dyn: 'ff' }, { ...ev(2, 0, 480, 45), dyn: 'pp' }]);
    const [a, b] = [0, 1].map((st) => perform(s).strikes.find((x) => x.staff === st)!.vel); expect(a).toBeGreaterThan(b + 30);
  });
});

describe('tab', () => {
  const frets = (inst: string, evs: M.Ev[], tuning?: string) => { const s = { ...M.placeEvents(M.newScore({ measures: 2 }), evs), parts: [{ inst, tab: true, tuning }] }, f = fingering(s); return s.events.map((e) => e.notes.map((n) => { const x = f.get(M.noteKey(e.id, n.p))!; return `${x.string + 1}:${x.fret}`; }).join(' ')); };
  it('finds the usual open chords', () => {
    expect(frets('steel', [ev(0, 0, 480, 40, 47, 52, 56, 59, 64)])).toEqual(['6:0 5:2 4:2 3:1 2:0 1:0']);
    expect(frets('steel', [ev(0, 0, 480, 48, 52, 55, 60, 64)])).toEqual(['5:3 4:2 3:0 2:1 1:0']);
    expect(frets('steel', [ev(0, 0, 480, 38, 45, 50)], 'dropD')).toEqual(['6:0 5:0 4:0']);
  });
  it('is always a real place for the note, one per string', () => {
    let seed = 7; const r = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (const inst of ['steel', 'bass', 'ukulele', 'banjo']) for (let k = 0; k < 20; k++) {
      const open = instrument(inst).strings!, evs = Array.from({ length: 8 }, (_, i) => ev(0, i * 480, 480, ...new Set(Array.from({ length: 1 + r(3) }, () => Math.min(...open) + r(24)))));
      const s = { ...M.placeEvents(M.newScore({ measures: 2 }), evs), parts: [{ inst, tab: true }] }, f = fingering(s);
      for (const e of s.events) { const used = e.notes.map((n) => { const x = f.get(M.noteKey(e.id, n.p))!; if (x.string >= 0) expect(open[x.string] + x.fret).toBe(n.p); return x.string; }).filter((x) => x >= 0); expect(new Set(used).size).toBe(used.length); }
    }
  });
  it('honours a chosen string', () => {
    const s = { ...score([], [ev(0, 0, 480, 64)]), parts: [{ inst: 'steel', tab: true }] }; s.events = [{ ...s.events[0], notes: [{ p: 64, str: 2 }] }];
    expect(fingering(s).get(M.noteKey('0-0', 64))).toMatchObject({ string: 2, fret: 9 });
  });
  it('tunings go from high to low', () => { for (const t of Object.values(TUNINGS)) { expect(t.strings.length).toBe(6); expect([...t.strings].sort((a, b) => b - a)).toEqual(t.strings); } });
});

describe('files with several instruments', () => {
  const mix = ['flute', 'organ', 'steel', 'violin', 'violin', 'bass', 'piano', 'clarinet'];
  it('come back whole from MusicXML', () => {
    const s = everyone(mix); s.parts![2] = { inst: 'steel', tab: true, tuning: 'dropD' }; s.parts![3] = { inst: 'violin', name: 'Solo', level: 0.5 };
    const back = fromMusicXML(toMusicXML(s), 'x').score;
    expect(back.parts!.map((p) => p.inst)).toEqual(mix); expect(lanes(back)).toEqual(lanes(s));
    expect(back.parts![2]).toMatchObject({ tab: true, tuning: 'dropD' }); expect(back.parts![3]).toMatchObject({ name: 'Solo', level: 0.5 });
  });
  it('takes tuning from a tab staff in another app’s file', () => {
    const tune = [38, 45, 50, 55, 59, 64].map((p, i) => `<staff-tuning line="${i + 1}"><tuning-step>${'C D EF G A B'[p % 12]}</tuning-step><tuning-octave>${Math.floor(p / 12) - 1}</tuning-octave></staff-tuning>`).join('');
    const n = (st: number) => `<note><pitch><step>D</step><octave>2</octave></pitch><duration>4</duration><voice>${st}</voice><staff>${st}</staff></note>`;
    const x = `<score-partwise><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef><clef number="2"><sign>TAB</sign></clef><staff-details number="2">${tune}</staff-details></attributes>${n(1)}<backup><duration>4</duration></backup>${n(2)}</measure></part></score-partwise>`;
    const s = fromMusicXML(x, 'x').score; expect(s.parts).toEqual([{ inst: 'nylon', name: 'Guitar', tab: true, tuning: 'dropD' }]); expect(s.events.length).toBe(1);
  });
  it('every instrument survives alone', () => { for (const x of INSTRUMENTS) { const s = everyone([x.id, 'viola']), b = fromMusicXML(toMusicXML(s), 'x').score; for (const e of s.events) if (x.kit && e.v < 2) e.notes = e.notes.map((n) => ({ p: pieceOf(x.kit!, n.p).p })); expect([x.id, ...lanes(b)]).toEqual([x.id, ...lanes(s)]); expect(b.parts![0].inst).toBe(x.id); } });
  it('come back from MIDI with the same instruments', () => {
    const s = everyone(['flute', 'organ', 'steel', 'violin']), b = fromMidi(toMidi(s), 'x').score;
    expect(M.partsOf(b).map((p) => p.inst)).toEqual(['flute', 'organ', 'steel', 'violin']); expect(lanes(b)).toEqual(lanes(s));
  });
  it('come back from a backup, and bad ones are refused or mended', () => {
    const s = everyone(mix); expect(parseBackup(JSON.stringify(s))[0]).toMatchObject({ parts: s.parts });
    const odd = { ...everyone(['organ']), parts: [{ inst: 'nonsense' }] }; let got: M.Score[] = []; try { got = parseBackup(JSON.stringify(odd)); } catch { /* refused */ }
    for (const g of got) { const n = M.layout(g).length; expect(g.events.every((e) => M.staffOf(e.v) < n)).toBe(true); }
  });
});
