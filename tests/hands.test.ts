import { describe, expect, it } from 'vitest';
import { leftHand, type Struck } from '../src/hands';
import * as M from '../src/model';
import { quantize, toEvents, type Played } from '../src/quantize';

/** Two parts as [pitches, beats]; returns the notes tagged with the hand that really played them. */
type Part = [number | number[], number][];
function play(left: Part, right: Part): { moments: { notes: (Struck & { l: boolean })[] }[]; all: (Struck & { l: boolean })[] } {
  const all: (Struck & { l: boolean })[] = [];
  for (const [part, l] of [[left, true], [right, false]] as const) {
    let t = 0;
    for (const [ps, d] of part) { for (const p of [ps].flat()) all.push({ p, on: t * 0.6, off: (t + d * 0.92) * 0.6, l }); t += d; }
  }
  const times = [...new Set(all.map((n) => n.on))].sort((a, b) => a - b);
  return { all, moments: times.map((t) => ({ notes: all.filter((n) => n.on === t) })) };
}
const arp = (...ps: number[]): Part => ps.map((p) => [p, 0.5]);
const cases: Record<string, [Part, Part]> = {
  'arpeggio climbing past middle C': [arp(48, 55, 60, 64, 67, 64, 60, 55), [[76, 1], [79, 1], [77, 1], [74, 1]]],
  'melody dipping below middle C': [[[[36, 43], 2], [[38, 45], 2]], [[60, 1], [57, 1], [59, 1], [62, 1]]],
  'everything shifted up': [arp(60, 64, 67, 64, 60, 64, 67, 64), [[79, 2], [76, 2]]],
  'chords in both hands': [[[[48, 52, 55], 2], [[47, 50, 55], 2]], [[[64, 67, 72], 1], [[65, 69, 74], 1], [[67, 71, 74], 2]]],
  'melody alone': [[], [[76, 1], [72, 1], [67, 1], [62, 1], [57, 1], [64, 1]]],
  'bass alone': [[[36, 1], [43, 1], [48, 1], [52, 1]], []],
  'wide left-hand arpeggio': [arp(41, 48, 57, 60, 65, 60, 57, 48), [[[69, 77], 2], [[72, 76], 2]]],
  'stride': [[[36, 1], [[55, 60, 64], 1], [43, 1], [[55, 59, 65], 1]], [[76, 1.5], [77, 0.5], [79, 2]]],
  'close together': [arp(52, 55, 60, 55, 53, 57, 60, 57), [[64, 1], [67, 1], [65, 1], [69, 1]]],
  'bass notes under a line': [[[43, 4]], [[67, 1], [71, 1], [74, 1], [79, 1]]],
};
describe('telling the hands apart', () => {
  for (const [name, [l, r]] of Object.entries(cases)) it(name, () => {
    const { moments, all } = play(l, r), got = leftHand(moments);
    expect(all.filter((n) => got.has(n) !== n.l).map((n) => [n.p, n.l ? 'left' : 'right'])).toEqual([]);
  });
  it('holds up when the same music sits higher or lower', () => {
    let ok = 0, all = 0; const wrong: string[] = [];
    for (const [name, [l, r]] of Object.entries(cases)) for (let d = -5; d <= 5; d++) {
      if (/alone/.test(name)) continue;
      const up = (p: Part): Part => p.map(([x, b]) => [[x].flat().map((n) => n + d), b]);
      const m = play(up(l), up(r)), got = leftHand(m.moments), bad = m.all.filter((n) => got.has(n) !== n.l).length;
      ok += m.all.length - bad; all += m.all.length; if (bad) wrong.push(`${name} ${d}: ${bad}`);
    }
    const cut = (() => { let g = 0; for (const [l, r] of Object.values(cases)) { const m = play(l, r); g += m.all.filter((n) => (n.p < 60) === n.l).length / m.all.length; } return g / Object.keys(cases).length; })();
    console.log('hands right', ((100 * ok) / all).toFixed(1) + '%', 'cut at middle C', (100 * cut).toFixed(0) + '%', wrong.join('; '));
    expect(ok / all).toBeGreaterThan(0.95);
  });
  it('gives each hand its own rhythm', () => {
    const { all } = play([[[48, 55], 4]], [[72, 1], [74, 1], [76, 1], [77, 1]]);
    const g = quantize(all as Played[], { num: 4, den: 4, startPos: 0, bpm: 100, sure: 0.5, finest: 120, triplets: true });
    const e = toEvents(g, 0, { voice: 0, splitHeld: false, splitHands: true });
    expect(e.filter((x) => x.v === 2).map((x) => [x.start, x.dur, x.notes.length])).toEqual([[0, 1920, 2]]);
    expect(e.filter((x) => x.v === 0).map((x) => x.dur)).toEqual([480, 480, 480, 480]);
  });
});
describe('two hands that are not quite together', () => {
  // Both parts as the player means them; the left hand comes late or early, and no two notes are perfectly even.
  const human = (left: Part, right: Part, late: number, shake: number, bpm: number): Played[] => {
    let seed = 9; const wobble = () => (((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1) * shake;
    const out: Played[] = [];
    for (const [part, by] of [[left, late], [right, 0]] as const) {
      let t = 1;
      for (const [ps, d] of part) { const on = (t * 60) / bpm + by + wobble(); for (const p of [ps].flat()) if (p) out.push({ p, on: on + Math.abs(wobble()) * 0.3, off: on + (d * 0.88 * 60) / bpm }); t += d; }
    }
    const zero = Math.min(...out.map((n) => n.on));
    return out.map((n) => ({ ...n, on: n.on - zero, off: n.off - zero })).sort((a, b) => a.on - b.on);
  };
  const write = (l: Part, r: Part, late: number, shake: number, bpm = 88) => {
    const g = quantize(human(l, r, late, shake, bpm), { num: 4, den: 4, startPos: 0, bpm: 92, sure: 0.25, finest: 120, triplets: true, hands: true });
    const e = toEvents(g, 0, { voice: 0, splitHeld: false, splitHands: true, beat: 480, pos: 0 });
    return [2, 0].map((v) => e.filter((x) => x.v === v).sort((a, b) => a.start - b.start).map((x) => [x.start, x.dur]));
  };
  const beats = (p: Part) => { let t = 0; return p.flatMap(([ps, d]) => { const x = [t * 480, d * 480]; t += d; return ps ? [x] : []; }); };
  const tune: Part = [[72, 1], [74, 0.5], [76, 0.5], [79, 1], [76, 1]];
  for (const late of [-0.06, -0.03, 0.03, 0.06]) it(`one hand ${late * 1000} ms off the other`, () => {
    const low = arp(53, 60, 64, 60, 55, 59, 62, 59);
    expect(write(low, tune, late, 0.012)).toEqual([beats(low), beats(tune)]);
  });
  it('a hand that lets go early gets a rest, not a longer note', () => {
    const low: Part = [[48, 1], [55, 1], [0, 2]];
    expect(write(low, tune, 0.03, 0.01)).toEqual([[[0, 480], [480, 480]], beats(tune)]);
  });
  it('a bass note held under the tune stays one long note', () => {
    expect(write([[[43, 50], 4]], tune, 0.04, 0.01)).toEqual([[[0, 1920]], beats(tune)]);
  });
  it('quick notes shared between the hands are not run together', () => {
    const l: Part = [[48, 0.25], [0, 0.25], [50, 0.25], [0, 0.25], [52, 0.25], [0, 0.25], [53, 0.25], [0, 0.25]], r: Part = [[0, 0.25], [72, 0.25], [0, 0.25], [74, 0.25], [0, 0.25], [76, 0.25], [0, 0.25], [77, 0.25]];
    const g = quantize(human(l, r, 0, 0.004, 80), { num: 4, den: 4, startPos: 0, bpm: 80, sure: 0.16, finest: 120, triplets: true, hands: true });
    expect(g.slots.length).toBe(8);
  });
});
describe('moving between clefs', () => {
  const ev = (v: number, start: number, dur: number, ...ps: number[]): M.Ev => ({ id: `${v}-${start}`, v: v as M.VoiceId, start, dur, notes: ps.map((p) => ({ p })) });
  const s = M.placeEvents(M.newScore(), [ev(0, 0, 480, 48, 72), ev(0, 480, 480, 50, 74), ev(2, 480, 960, 36)]);
  it('moves only the chosen line and keeps its lengths', () => {
    const r = M.moveToStaff(s, new Set(['0-0:48', '0-480:50']), 1)!;
    expect(r.score.events.filter((e) => e.v === 0).map((e) => [e.start, e.dur, e.notes.map((n) => n.p)])).toEqual([[0, 480, [72]], [480, 480, [74]]]);
    // The first voice is busy, so the line goes into the second instead of failing.
    expect(r.score.events.filter((e) => e.v === 3).map((e) => [e.start, e.dur, e.notes.map((n) => n.p)])).toEqual([[0, 480, [48]], [480, 480, [50]]]);
    expect(r.sel.size).toBe(2);
  });
});
