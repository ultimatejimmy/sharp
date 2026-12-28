import { describe, expect, it } from 'vitest';
import { quantize, toEvents, type Played, type QuantizeOptions } from '../src/quantize';

const base: QuantizeOptions = { num: 4, den: 4, startPos: 0, bpm: 100, sure: 0.5, finest: 120, triplets: true };
let seed = 11;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd());

function perform(durs: number[], bpm: number, jitter: number, drift = 0): Played[] {
  let t = 5, tempo = bpm;
  return durs.map((d, i) => {
    const len = (d / 480) * (60 / tempo);
    const on = t + gauss() * jitter;
    t += len; tempo *= 1 + drift;
    return { p: 60 + (i % 12), on, off: on + len * 0.9 };
  });
}
const Q = 480, E = 240, S = 120, T = 160, H = 960;
const phrases: Record<string, number[]> = {
  quarters: [Q, Q, Q, Q],
  eighths: [E, E, E, E, E, E, E, E],
  mixed: [Q, E, E, Q, Q],
  dotted: [Q + E, E, H],
  dotted8: [E + S, S, Q, E + S, S, Q],
  sixteenths: [S, S, S, S, Q, S, S, S, S, Q],
  triplets: [T, T, T, Q, T, T, T, Q],
  galop: [E, S, S, E, S, S, Q, Q],
  twoBars: [Q, E, E, H, Q + E, E, Q, Q],
  halfs: [H, Q, Q, H, H],
};
const rate = (sure: number, jitter: number, tempoErr: number[], drift = 0, n = 6) => {
  const res: Record<string, number> = {}; let ok = 0, all = 0;
  for (const [name, d] of Object.entries(phrases)) {
    let hit = 0, tot = 0;
    for (const k of tempoErr) for (let i = 0; i < n; i++) {
      const g = quantize(perform(d, 100 * k, jitter, drift), { ...base, sure });
      hit += d.filter((x, j) => g.slots[j]?.dur === x).length; tot += d.length;
    }
    res[name] = Math.round((100 * hit) / tot); ok += hit; all += tot;
  }
  return { pct: (100 * ok) / all, res };
};

describe('rhythm guessing', () => {
  it('is exact for even playing at the expected tempo', () => {
    for (const [name, d] of Object.entries(phrases)) expect(quantize(perform(d, 100, 0), base).slots.map((s) => s.dur), name).toEqual(d);
  });
  // Floors sit a little under measured results, to catch regressions.
  it('first take, tempo only roughly known', () => {
    const r = rate(0.5, 0.018, [0.85, 1, 1.15]);
    console.log('first take', r.pct.toFixed(1), JSON.stringify(r.res));
    expect(r.pct).toBeGreaterThan(80);
  });
  it('later takes, tempo learned', () => {
    const r = rate(0.25, 0.018, [0.92, 1, 1.08]);
    console.log('learned', r.pct.toFixed(1), JSON.stringify(r.res));
    expect(r.pct).toBeGreaterThan(93);
  });
  it('sloppy timing and slowing down', () => {
    const r = rate(0.25, 0.03, [0.9, 1.1], -0.01);
    console.log('sloppy', r.pct.toFixed(1), JSON.stringify(r.res));
    expect(r.pct).toBeGreaterThan(70);
  });
  it('gathers chords and fills to the barline', () => {
    const g = quantize([{ p: 60, on: 1, off: 1.5 }, { p: 64, on: 1.02, off: 1.5 }, { p: 67, on: 1.6, off: 3 }], base);
    expect(g.slots.map((s) => [s.start, s.dur, s.notes.length])).toEqual([[0, 480, 2], [480, 1440, 1]]);
  });
  it('uses the click and ignores a steady delay', () => {
    for (const lag of [0, 0.06, 0.12]) {
      const play = perform([E, E, Q, S, S, E, Q], 100, 0.012).map((n) => ({ ...n, on: n.on - 5 + lag, off: n.off - 5 + lag }));
      expect(quantize(play, { ...base, click: true }).slots.map((s) => s.dur), String(lag)).toEqual([E, E, Q, S, S, E, Q]);
    }
  });
  it('splits a held bass note into the second voice', () => {
    const arp: Played[] = [36, 43, 48, 52, 55, 52, 48, 43].map((p, i) => ({ p, on: i * 0.3, off: i === 0 ? 2.4 : i * 0.3 + 0.28 }));
    const g = quantize(arp, base);
    const evs = toEvents(g, 0, { voice: 2, splitHeld: true, splitHands: false });
    expect(evs.filter((e) => e.v === 3).map((e) => [e.start, e.dur])).toEqual([[0, 1920]]);
    expect(evs.filter((e) => e.v === 2)).toHaveLength(7);
  });
  it('is fast enough to feel instant', () => {
    const long = perform(Array.from({ length: 48 }, (_, i) => [E, E, Q, S, S, E][i % 6]), 100, 0.015);
    const t = performance.now(); quantize(long, base); const ms = performance.now() - t;
    console.log('48 notes ms', ms.toFixed(0)); expect(ms).toBeLessThan(600);
  });
});
