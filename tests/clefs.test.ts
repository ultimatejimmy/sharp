import { describe, expect, it } from 'vitest';
import * as M from '../src/model';
import { notateMeasure } from '../src/notate';
import { toMusicXML } from '../src/export/musicxml';
import { fromMusicXML } from '../src/import/musicxml';
import { parseBackup } from '../src/storage';

const ev = (v: number, start: number, dur: number, p: number): M.Ev => ({ id: `${v}-${start}`, v: v as M.VoiceId, start, dur, notes: [{ p }] });
const quarters = (v = 2, n = 12) => M.placeEvents(M.newScore({ measures: 4 }), Array.from({ length: n }, (_, i) => ev(v, i * 480, 480, 50 + i)));
const view = (s: M.Score, m: number) => notateMeasure(s, m, M.measureStarts(s)[m]);
const T = (t: number): M.ClefChange => ({ t, staff: 1, clef: 'treble' }), B = (t: number): M.ClefChange => ({ t, staff: 1, clef: 'bass' });

describe('clef changes', () => {
  it('covers a passage and changes back, or runs on', () => {
    const s = quarters();
    expect(M.setClef(s, 1, 960, 1920, 'treble').clefs).toEqual([T(960), B(1920)]);
    expect(M.setClef(s, 1, 960, null, 'treble').clefs).toEqual([T(960)]);
    expect(M.clefAt(s, 0, 0)).toBe('treble'); expect(M.clefAt(s, 1, 0)).toBe('bass');
    const on = M.setClef(s, 1, 960, 1920, 'treble');
    expect(M.setClef(on, 1, 960, 1920, 'bass').clefs).toBeUndefined(); // undone by choosing the old clef
    expect(M.setClef(on, 1, 1440, null, 'bass').clefs).toEqual([T(960), B(1440)]);
    expect(M.setClef(on, 0, 0, null, 'bass').clefs).toHaveLength(3); // hands are separate
    expect(on.events).toBe(s.events);
  });
  it('stays with the notes when measures come and go', () => {
    const s = M.setClef(quarters(), 1, 1920, 3840, 'treble');
    expect(M.insertMeasure(s, 0).clefs).toEqual([T(3840), B(5760)]);
    expect(M.deleteMeasure(s, 0).clefs).toEqual([T(0), B(1920)]);
    expect(M.deleteMeasure(s, 1).clefs).toBeUndefined();
    const on = M.setClef(quarters(), 1, 2400, null, 'treble');
    expect(M.deleteMeasure(on, 1).clefs).toEqual([T(1920)]); // still treble afterwards
    expect(M.setTime(s, 0, 3, 4).clefs).toEqual(s.clefs);
  });
  it('is printed before its note, or at the end of the measure before', () => {
    const v = view(M.setClef(quarters(), 1, 960, 1920, 'treble'), 0);
    expect(v.voices[2].map((i) => i.clef![0] + (i.turn ? '!' : ''))).toEqual(['b', 'b', 't!', 't']);
    expect(v.ends).toEqual([null, 'bass']);
    expect(view(M.setClef(quarters(), 1, 960, 1920, 'treble'), 1).clefs).toEqual(['treble', 'bass']);
    // Nothing left to print it before: it waits for the end of the measure.
    const held = M.setClef(M.placeEvents(M.newScore({ measures: 2 }), [ev(2, 0, 1920, 50)]), 1, 960, null, 'treble');
    expect(view(held, 0).voices[2].some((i) => i.turn)).toBe(false);
    expect(view(held, 0).ends[1]).toBe('treble');
  });
  it('survives MusicXML and backups', () => {
    for (const s of [M.setClef(quarters(), 1, 960, 1920, 'treble'), M.setClef(quarters(), 1, 0, 3840, 'treble'), M.setClef(quarters(0), 0, 1920, 2880, 'bass')]) {
      expect(fromMusicXML(toMusicXML(s), 'x').score.clefs).toEqual(s.clefs);
      expect(parseBackup(JSON.stringify(s))[0].clefs).toEqual(s.clefs);
    }
    const bad = { ...quarters(), clefs: [{ t: -5, staff: 1, clef: 'treble' }, { t: 0, staff: 4, clef: 'bass' }, null, T(480)] };
    expect(parseBackup(JSON.stringify(bad))[0].clefs).toEqual([T(480)]);
  });
});
