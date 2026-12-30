import { describe, expect, it } from 'vitest';
import * as M from '../src/model';
import { notateMeasure } from '../src/notate';
import { perform, playOrder } from '../src/perform';

const ev = (v: number, start: number, dur: number, ps: number | number[], x: Partial<M.Ev> = {}): M.Ev => ({ id: `${v}-${start}`, v: v as M.VoiceId, start, dur, notes: [ps].flat().map((p) => ({ p })), ...x });
const score = (evs: M.Ev[], p = {}) => M.placeEvents(M.newScore({ measures: 4, bpm: 120, ...p }), evs);
const brief = (s: M.Score, m = 0, v = 0) => notateMeasure(s, m, M.measureStarts(s)[m]).voices[v].map((i) => `${i.kind[0]}${i.type}${'.'.repeat(i.dots)}${i.ratio ? '/' + i.ratio[0] : ''}`);
const four = () => score([0, 1, 2, 3].map((i) => ev(0, i * 480, 480, 72 + i)));
const line = (s: M.Score, k: M.LineKind, a: string, b: string) => M.toggleLine(s, s.events.find((e) => e.id === a)!, s.events.find((e) => e.id === b)!, k);
const S = (m: number, kind: M.SignKind, x = {}): M.Sign => ({ m, kind, ...x });

describe('note values', () => {
  it('writes 64ths, quintuplets and duplets', () => {
    expect(brief(score([ev(0, 0, 30, 60), ev(0, 30, 30, 62), ev(0, 60, 60, 64), ev(0, 120, 360, 65)]))).toEqual(['n30', 'n30', 'n60', 'n240.', 'r480', 'r960']);
    expect(brief(score([0, 1, 2, 3, 4].map((i) => ev(0, i * 96, 96, 60 + i)))).slice(0, 5)).toEqual(Array(5).fill('n120/5'));
    const six8 = { num: 6, den: 8 };
    expect(brief(score([ev(0, 0, 360, 60, { duplet: true }), ev(0, 360, 360, 62, { duplet: true }), ev(0, 720, 720, 64)], six8))).toEqual(['n240/2', 'n240/2', 'n480.']);
    expect(brief(score([ev(0, 0, 360, 60), ev(0, 360, 360, 62), ev(0, 720, 720, 64)], six8))).toEqual(['n240.', 'n240.', 'n480.']);
  });
  it('always fills the measure, whatever the mix', () => {
    let seed = 5; const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const beats = [[480], [240, 240], [160, 160, 160], [320, 160], [96, 96, 96, 96, 96], [192, 192, 96], [30, 30, 60, 120, 240], [80, 80, 80, 80, 80, 80], [40, 40, 80, 320], [360, 90, 30]];
    for (let k = 0; k < 200; k++) {
      let pos = 0; const evs: M.Ev[] = [];
      while (pos < 3840) for (const d of beats[rnd(beats.length)]) { if (rnd(5)) evs.push(ev(0, pos, d, 60)); pos += d; }
      const s = score(evs);
      for (let m = 0; m < 2; m++) for (const [i, it] of notateMeasure(s, m, m * 1920).voices[0].entries()) {
        void i; if (it.wholeMeasure) continue;
        expect((it.type * (it.dots ? 1.5 : 1) * (it.ratio?.[1] ?? 1)) / (it.ratio?.[0] ?? 1)).toBeCloseTo(it.ticks);
      }
      expect(notateMeasure(s, 0, 0).voices[0].reduce((a, i) => a + i.ticks, 0)).toBe(1920);
    }
  });
});

describe('ties', () => {
  const two = score([ev(0, 0, 480, [60, 64]), ev(0, 480, 240, [60, 65])]);
  it('joins equal pitches only, on paper and in sound', () => {
    const t = M.toggleTie(two, new Set(['0-0:60', '0-0:64']))!;
    const [a, b] = notateMeasure(t, 0, 0).voices[0];
    expect(a.heads.map((h) => h.tieTo)).toEqual([true, false]); expect(b.heads.map((h) => h.tieFrom)).toEqual([true, false]);
    expect(perform(t).strikes.filter((x) => x.p === 60).map((x) => [x.t, x.d])).toEqual([[0, 720]]);
    expect(perform(M.toggleTie(t, new Set(['0-0:60', '0-0:64']))!).strikes.filter((x) => x.p === 60)).toHaveLength(2);
  });
  it('extends a lone note, and says no when the next note differs', () => {
    const one = score([ev(0, 0, 480, 60)]), t = M.toggleTie(one, new Set(['0-0:60']))!;
    expect(t.events.map((e) => [e.start, e.dur])).toEqual([[0, 480], [480, 480]]); expect(perform(t).strikes).toHaveLength(1);
    expect(M.toggleTie(four(), new Set(['0-0:72']))).toBeNull();
  });
});

describe('lines follow their notes', () => {
  it('through deletes, moves and lengthening', () => {
    let s = line(four(), 'slur', '0-0', '0-1440');
    s = M.mapNotes(s, new Set(['0-1440:75']), () => null).score;
    expect(s.lines!.map((l) => [l.a, l.b])).toEqual([['0-0', '0-960']]);
    const moved = M.moveToStaff(s, new Set(s.events.flatMap((e) => e.notes.map((n) => M.noteKey(e.id, n.p)))), 1)!.score;
    expect(M.placedLines(moved)[0]).toMatchObject({ staff: 1, start: 0, end: 1440 });
    expect(M.placedLines(M.setDuration(s, new Set(['0-0']), 960, true)!)[0].end).toBe(1920);
    expect(M.clearRange(s, 0, 0, 1920).lines).toEqual([]);
  });
  it('the same line twice removes it, and hairpins replace each other', () => {
    const s = line(four(), 'cresc', '0-0', '0-1440');
    expect(line(s, 'cresc', '0-0', '0-1440').lines).toEqual([]);
    expect(line(s, 'dim', '0-0', '0-480').lines!.map((l) => l.kind)).toEqual(['dim']);
  });
  it('8va writes an octave lower and sounds the same', () => {
    const s = line(four(), '8va', '0-0', '0-480');
    const o = (x: M.Score) => notateMeasure(x, 0, 0).voices[0].map((i) => i.heads[0].octave);
    expect(o(four())).toEqual([5, 5, 5, 5]); expect(o(s)).toEqual([4, 4, 5, 5]);
    expect(perform(s).strikes).toEqual(perform(four()).strikes);
  });
});

describe('playing order', () => {
  const o = (measures: number, signs: M.Sign[]) => playOrder({ ...M.newScore({ measures }), signs }).map((m) => m + 1).join(' ');
  it('repeats and endings', () => {
    expect(o(4, [])).toBe('1 2 3 4');
    expect(o(4, [S(1, 'repeatStart'), S(2, 'repeatEnd')])).toBe('1 2 3 2 3 4');
    expect(o(3, [S(1, 'repeatEnd')])).toBe('1 2 1 2 3');
    expect(o(5, [S(0, 'repeatStart'), S(2, 'ending', { n: 1, to: 2 }), S(2, 'repeatEnd'), S(3, 'ending', { n: 2, to: 3 })])).toBe('1 2 3 1 2 4 5');
    expect(o(6, [S(1, 'ending', { n: 1, to: 1 }), S(1, 'repeatEnd'), S(2, 'ending', { n: 2, to: 2 }), S(2, 'repeatEnd'), S(3, 'ending', { n: 3, to: 3 })])).toBe('1 2 1 3 1 4 5 6');
    expect(o(6, [S(1, 'repeatEnd'), S(3, 'repeatStart'), S(4, 'repeatEnd')])).toBe('1 2 1 2 3 4 5 4 5 6');
  });
  it('D.C., D.S., Fine and Coda', () => {
    expect(o(4, [S(1, 'fine'), S(3, 'dcFine')])).toBe('1 2 3 4 1 2');
    expect(o(6, [S(1, 'segno'), S(2, 'toCoda'), S(3, 'dsCoda'), S(4, 'coda')])).toBe('1 2 3 4 2 3 5 6');
    expect(o(4, [S(0, 'repeatStart'), S(1, 'repeatEnd'), S(3, 'dc')])).toBe('1 2 1 2 3 4 1 2 3 4');
    expect(o(5, [S(1, 'ending', { n: 1, to: 1 }), S(1, 'repeatEnd'), S(2, 'ending', { n: 2, to: 2 }), S(4, 'dc')])).toBe('1 2 1 3 4 5 1 3 4 5');
  });
  it('never loops for ever', () => {
    let seed = 9; const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 400; i++) expect(playOrder({ ...M.newScore({ measures: 8 }), signs: Array.from({ length: 6 }, () => { const m = rnd(8); return S(m, M.SIGNS[rnd(M.SIGNS.length)], { n: 1 + rnd(3), to: Math.min(7, m + rnd(3)) }); }) }).length).toBeLessThan(200);
  });
  it('signs move with their measures', () => {
    const s = { ...M.newScore({ measures: 5 }), signs: [S(1, 'repeatStart'), S(3, 'ending', { n: 1, to: 4 })] };
    expect(M.insertMeasure(s, 0).signs).toEqual([S(2, 'repeatStart'), S(4, 'ending', { n: 1, to: 5 })]);
    expect(M.deleteMeasure(s, 3).signs).toEqual([S(1, 'repeatStart'), S(3, 'ending', { n: 1, to: 3 })]);
  });
});

describe('expression can be heard', () => {
  const vels = (s: M.Score) => perform(s).strikes.map((x) => x.vel);
  it('dynamics and hairpins', () => {
    let s = M.patchEvent(M.patchEvent(four(), '0-0', { dyn: 'p' }), '0-1440', { dyn: 'f' });
    expect(vels(s)).toEqual([50, 50, 50, 94]);
    s = line(s, 'cresc', '0-0', '0-960');
    const v = vels(s); expect(v[0]).toBe(50); expect(v[1]).toBeGreaterThan(55); expect(v[2]).toBeGreaterThan(v[1]); expect(v[3]).toBe(94);
  });
  it('articulations, ornaments and grace notes', () => {
    const d = (m: M.Mark) => perform(M.toggleMark(four(), new Set(['0-0']), m)).strikes[0];
    expect(d('staccato').d).toBe(240); expect(d('staccatissimo').d).toBe(120); expect(d('tenuto').d).toBe(480); expect(d('portato').d).toBe(360); expect(d('accent').vel).toBe(96);
    expect(perform(M.toggleMark(four(), new Set(['0-0']), 'trill')).strikes.filter((x) => x.t < 480).map((x) => x.p)).toEqual([72, 74, 72, 74, 72, 74, 72, 72]);
    const g = perform(M.patchEvent(four(), '0-480', { grace: { notes: [71], slash: true } })).strikes;
    expect(g.map((x) => x.p)).toEqual([72, 71, 73, 74, 75]); expect(g[2].t + g[2].d).toBe(960);
  });
  it('tempo words and fermatas change the clock', () => {
    const end = (s: M.Score) => perform(s).toSec(1920);
    expect(end(four())).toBeCloseTo(2);
    expect(end(line(four(), 'rit', '0-0', '0-1440'))).toBeGreaterThan(2.2); expect(end(line(four(), 'accel', '0-0', '0-1440'))).toBeLessThan(1.8);
    expect(end(M.toggleMark(four(), new Set(['0-1440']), 'fermata'))).toBeGreaterThan(2.4);
    const back = perform(M.patchEvent(line(four(), 'rit', '0-0', '0-480'), '0-960', { aTempo: true }));
    expect(back.toSec(1920) - back.toSec(960)).toBeCloseTo(1);
    for (const x of [0, 300, 1000, 1900]) expect(back.toTick(back.toSec(x))).toBeCloseTo(x);
  });
  it('repeats play twice and the marker knows where it is', () => {
    const p = perform({ ...four(), measures: 2, signs: [S(0, 'repeatEnd')] });
    expect(p.strikes).toHaveLength(8); expect(p.length).toBe(5760); expect(p.written(2000)).toBe(80); expect(p.performed(1920)).toBe(3840);
  });
});

describe('moving a line', () => {
  const both = () => score([0, 1, 2, 3, 4, 5].flatMap((i) => [ev(0, i * 480, 480, 72 + i), ev(2, i * 480, 480, 48 + i)]));
  const ends = (s: M.Score | null, k: M.LineKind) => { const l = s?.lines?.find((x) => x.kind === k); return l ? `${l.a} ${l.b}` : null; };
  const id = (s: M.Score, k: M.LineKind) => s.lines!.find((l) => l.kind === k)!.id;
  it('goes along and to the other staff, and keeps its length', () => {
    const s = line(both(), '8va', '0-480', '0-960');
    expect(ends(M.carryLine(s, id(s, '8va'), '0-480', '0-960'), '8va')).toBe('0-960 0-1440');
    expect(ends(M.carryLine(s, id(s, '8va'), '0-480', '2-480'), '8va')).toBe('2-480 2-960');
    expect(ends(M.carryLine(s, id(s, '8va'), '0-480', '0-2400'), '8va')).toBe('0-1920 0-2400'); // stops at the last note
    expect(M.carryLine(s, id(s, '8va'), '0-480', '0-960')!.events).toBe(s.events); // the notes sound as before
  });
  it('does not wipe out another line', () => {
    const s = line(line(both(), '8va', '0-0', '0-480'), '8vb', '0-1440', '0-1920'), a = id(s, '8va');
    expect(M.moveLine(s, a, '0-0', '0-1440')).toBeNull(); expect(M.carryLine(s, a, '0-0', '0-960')).toBeNull();
    expect(ends(M.moveLine(s, a, '0-0', '0-960'), '8va')).toBe('0-0 0-960');
    expect(M.moveLine(s, a, '0-960', '0-0')).toBeNull();
  });
  it('a slur needs two notes, and a pedal stays with its instrument', () => {
    const s = line(line(both(), 'slur', '0-0', '0-480'), 'pedal', '2-0', '2-480');
    expect(M.moveLine(s, id(s, 'slur'), '0-0', '0-0')).toBeNull();
    expect(ends(M.carryLine(s, id(s, 'slur'), '0-0', '2-960'), 'slur')).toBe('2-960 2-1440');
    expect(ends(M.carryLine(s, id(s, 'pedal'), '2-0', '0-960'), 'pedal')).toBe('2-960 2-1440');
  });
});
