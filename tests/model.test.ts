import { describe, expect, it } from 'vitest';
import * as M from '../src/model';
import { notateMeasure, spell } from '../src/notate';
import { toMidi } from '../src/export/midi';
import { toMusicXML } from '../src/export/musicxml';

const ev = (v: number, start: number, dur: number, ...ps: number[]): M.Ev => ({ id: `${v}-${start}`, v: v as M.VoiceId, start, dur, notes: ps.map((p) => ({ p })) });
const score = (evs: M.Ev[], p = {}) => M.placeEvents(M.newScore({ measures: 4, ...p }), evs);
const lane = (s: M.Score, v = 0) => s.events.filter((e) => e.v === v).map((e) => [e.start, e.dur]);
const items = (s: M.Score, m = 0, v = 0) => notateMeasure(s, m, M.measureStarts(s)[m]).voices[v];
const brief = (s: M.Score, m = 0, v = 0) => items(s, m, v).map((i) => `${i.kind[0]}${i.type}${'.'.repeat(i.dots)}${i.tuplet ? 't' : ''}`);

describe('editing never disturbs other notes', () => {
  const s = score([ev(0, 0, 240, 60), ev(0, 240, 240, 62), ev(0, 480, 480, 64), ev(1, 0, 1920, 55), ev(2, 0, 960, 40)]);
  it('shortening leaves the rest alone when not shifting', () => {
    expect(lane(M.setDuration(s, new Set(['0-0']), 120, false)!)).toEqual([[0, 120], [240, 240], [480, 480]]);
  });
  it('refuses to lengthen over a neighbour when not shifting', () => {
    expect(M.setDuration(s, new Set(['0-0']), 480, false)).toBeNull();
  });
  it('shifting keeps every other length and every other voice', () => {
    const r = M.setDuration(s, new Set(['0-0']), 480, true)!;
    expect(lane(r)).toEqual([[0, 480], [480, 240], [720, 480]]);
    expect(lane(r, 1)).toEqual(lane(s, 1));
    expect(lane(r, 2)).toEqual(lane(s, 2));
  });
  it('a gap absorbs the shift', () => {
    const g = score([ev(0, 0, 240, 60), ev(0, 480, 240, 62)]);
    expect(lane(M.setDuration(g, new Set(['0-0']), 480, true)!)).toEqual([[0, 480], [480, 240]]);
  });
  it('random edits only ever change the lengths asked for', () => {
    const ds = [60, 120, 160, 240, 320, 360, 480, 720, 960];
    let seed = 7; const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let cur = score([]);
    let pos = 0;
    for (let i = 0; i < 40; i++) { const d = ds.filter((x) => x % 60 === 0)[rnd(6)]; cur = M.placeEvents(cur, [ev(0, pos, d, 60 + rnd(12))]); pos += d; }
    for (let i = 0; i < 400; i++) {
      const target = cur.events[rnd(cur.events.length)], d = ds[rnd(ds.length)];
      const next = M.setDuration(cur, new Set([target.id]), d, true)!;
      const before = new Map(cur.events.map((e) => [e.id, e.dur]));
      expect(next.events.length).toBe(cur.events.length);
      for (const e of next.events) expect(e.dur).toBe(e.id === target.id ? d : before.get(e.id));
      const l = lane(next); l.forEach((x, j) => j && expect(x[0]).toBeGreaterThanOrEqual(l[j - 1][0] + l[j - 1][1]));
      cur = next;
    }
  });
  it('doubles and halves a passage', () => {
    const ids = new Set(['0-0', '0-240', '0-480']);
    const d = M.scaleTime(s, ids, 2, true)!;
    expect(lane(d)).toEqual([[0, 480], [480, 480], [960, 960]]);
    expect(lane(M.scaleTime(d, ids, 0.5, true)!)).toEqual(lane(s));
  });
});

describe('notation', () => {
  it('written pieces always add up to the measure', () => {
    let seed = 3; const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (const [num, den] of [[4, 4], [3, 4], [6, 8], [2, 2], [5, 8], [12, 8]]) {
      for (let k = 0; k < 40; k++) {
        const evs: M.Ev[] = []; let pos = 0;
        while (pos < 3000) { const d = [60, 120, 180, 240, 300, 360, 480, 600, 720, 960][rnd(10)]; if (rnd(4)) evs.push(ev(0, pos, d, 60)); pos += d; }
        const s = score(evs, { num, den });
        const st = M.measureStarts(s);
        for (let m = 0; m < s.measures; m++) {
          const it = items(s, m);
          expect(it.reduce((a, i) => a + i.ticks, 0)).toBe(st[m + 1] - st[m]);
          for (const i of it) if (!i.wholeMeasure) expect(i.type * (i.dots ? 1.5 : 1)).toBe(i.ticks);
        }
        const sounding = evs.reduce((a, e) => a + e.dur, 0);
        expect(st.slice(0, -1).flatMap((_, m) => items(s, m)).filter((i) => i.kind === 'note').reduce((a, i) => a + i.ticks, 0)).toBe(sounding);
      }
    }
  });
  it('splits at the middle of the bar but keeps simple syncopation', () => {
    expect(brief(score([ev(0, 720, 480, 60)]))).toEqual(['r480', 'r240', 'n240', 'n240', 'r240', 'r480']);
    expect(brief(score([ev(0, 0, 480, 60), ev(0, 480, 960, 62), ev(0, 1440, 480, 60)]))).toEqual(['n480', 'n960', 'n480']);
    expect(brief(score([ev(0, 0, 720, 60), ev(0, 720, 240, 62), ev(0, 960, 960, 62)]))).toEqual(['n480.', 'n240', 'n960']);
  });
  it('writes triplets', () => {
    expect(brief(score([ev(0, 0, 160, 60), ev(0, 160, 160, 62), ev(0, 320, 160, 64), ev(0, 480, 1440, 65)]))).toEqual(['n240t', 'n240t', 'n240t', 'n960.']);
    expect(brief(score([ev(0, 0, 320, 60), ev(0, 320, 320, 62), ev(0, 640, 320, 64), ev(0, 960, 960, 65)]))).toEqual(['n480t', 'n480t', 'n480t', 'n960']);
  });
  it('hides the rests of a voice that is not playing', () => {
    const s = score([ev(0, 0, 1920, 72), ev(1, 960, 480, 60)]);
    expect(brief(s, 0, 1)).toEqual(['h960', 'n480', 'h480']);
    expect(items(s, 1, 1)).toEqual([]);
    const only2 = score([ev(1, 0, 1920, 60)]);
    expect(items(only2).every((i) => i.kind === 'hidden')).toBe(true);
  });
  it('spells for the key', () => {
    expect(spell(66, 0)).toEqual({ step: 'F', alter: 1, octave: 4 });
    expect(spell(70, -1)).toEqual({ step: 'B', alter: -1, octave: 4 });
    expect(spell(71, -6)).toEqual({ step: 'C', alter: -1, octave: 5 });
    expect(spell(68, 0, true)).toEqual({ step: 'A', alter: -1, octave: 4 });
    for (let f = -7; f <= 7; f++) for (let p = 21; p < 109; p++) for (const flip of [false, true]) {
      const x = spell(p, f, flip);
      expect((x.octave + 1) * 12 + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[x.step]! + x.alter).toBe(p);
      if (!flip) expect(Math.abs(x.alter)).toBeLessThanOrEqual(2);
    }
  });
});

describe('time and measures', () => {
  it('converts between ticks and seconds across tempo changes', () => {
    const s = M.setTempo(M.setTempo(score([]), 0, 120), 2, 60);
    expect(M.tickToSec(s, 1920)).toBeCloseTo(2);
    expect(M.tickToSec(s, 1920 * 3)).toBeCloseTo(8);
    for (const t of [0, 500, 4000, 6000]) expect(M.secToTick(s, M.tickToSec(s, t))).toBeCloseTo(t);
  });
  it('inserts and deletes measures', () => {
    const s = M.setTempo(score([ev(0, 0, 480, 60), ev(0, 1920, 480, 62)]), 1, 80);
    const i = M.insertMeasure(s, 1);
    expect(lane(i)).toEqual([[0, 480], [3840, 480]]);
    const d = M.deleteMeasure(i, 1);
    expect(lane(d)).toEqual(lane(s));
    expect(d.tempos).toEqual(s.tempos);
  });
});

describe('export', () => {
  const s = score([ev(0, 0, 160, 60), ev(0, 160, 160, 62), ev(0, 320, 160, 64), ev(0, 1440, 960, 66, 70), ev(1, 960, 480, 57), ev(2, 0, 1920, 40)], { title: 'A & B', bpm: 92 });
  s.events[0].notes[0].color = '#d94a38';
  it('MusicXML measures add up in every voice', () => {
    const x = toMusicXML(s);
    expect(x).toContain('A &amp; B'); expect(x).toContain('color="#D94A38"'); expect(x).toContain('<sound tempo="92"/>');
    for (const m of x.split('<measure ').slice(1)) {
      let pos = 0;
      for (const t of m.matchAll(/<(note|backup|forward)\b.*?<\/\1>/g)) {
        const d = +/<duration>(\d+)/.exec(t[0])![1];
        if (t[1] === 'backup') { expect(pos).toBe(1920); pos -= d; } else if (!t[0].includes('<chord/>')) pos += d;
      }
      expect(pos).toBe(1920);
    }
    expect((x.match(/<tie type="start"/g) ?? []).length).toBe((x.match(/<tie type="stop"/g) ?? []).length);
  });
  it('MIDI track lengths and note counts are right', () => {
    const b = toMidi(s); const dv = new DataView(b.buffer);
    let p = 14, tracks = 0;
    while (p < b.length) { expect(String.fromCharCode(...b.slice(p, p + 4))).toBe('MTrk'); p += 8 + dv.getUint32(p + 4); tracks++; }
    expect(p).toBe(b.length); expect(tracks).toBe(3);
  });
});
