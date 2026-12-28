// Standard MIDI file (format 1): conductor track, right hand, left hand.
import { PPQ, endOf, measureStarts, staffOf, type Score } from '../model';

const vlq = (n: number): number[] => {
  const out = [n & 127];
  while ((n >>= 7)) out.unshift((n & 127) | 128);
  return out;
};
const text = (s: string) => [...new TextEncoder().encode(s)];
const u32 = (n: number) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

interface Msg { t: number; order: number; data: number[] }
function track(msgs: Msg[]): number[] {
  msgs.sort((a, b) => a.t - b.t || a.order - b.order);
  const body: number[] = [];
  let t = 0;
  for (const m of msgs) { body.push(...vlq(m.t - t), ...m.data); t = m.t; }
  body.push(0, 0xff, 0x2f, 0);
  return [...text('MTrk'), ...u32(body.length), ...body];
}

export function toMidi(s: Score): Uint8Array {
  const st = measureStarts(s);
  const title = text(s.title);
  const head: Msg[] = [{ t: 0, order: 0, data: [0xff, 0x03, ...vlq(title.length), ...title] }];
  for (const x of s.tempos) if (x.m < s.measures) {
    const us = Math.round(60e6 / x.bpm);
    head.push({ t: st[x.m], order: 1, data: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] });
  }
  for (const x of s.times) if (x.m < s.measures)
    head.push({ t: st[x.m], order: 1, data: [0xff, 0x58, 4, x.num, Math.log2(x.den), 24, 8] });
  for (const x of s.keys) if (x.m < s.measures)
    head.push({ t: st[x.m], order: 1, data: [0xff, 0x59, 2, x.fifths & 255, 0] });

  const hands = [0, 1].map((staff) => {
    const name = text(staff ? 'Left hand' : 'Right hand');
    const msgs: Msg[] = [
      { t: 0, order: 0, data: [0xff, 0x03, ...vlq(name.length), ...name] },
      { t: 0, order: 1, data: [0xc0 | staff, 0] },
    ];
    // Both voices share a channel, so merge overlapping copies of one pitch.
    const byPitch = new Map<number, [number, number][]>();
    for (const e of s.events) if (staffOf(e.v) === staff)
      for (const n of e.notes) byPitch.set(n.p, [...(byPitch.get(n.p) ?? []), [e.start, endOf(e)]]);
    for (const [p, list] of byPitch) {
      list.sort((a, b) => a[0] - b[0]);
      list.forEach(([a, b], i) => {
        const next = list[i + 1];
        if (next && next[0] === a) { next[1] = Math.max(next[1], b); return; }
        const off = next ? Math.min(b, next[0]) : b;
        msgs.push({ t: a, order: 3, data: [0x90 | staff, p, 80] }, { t: off, order: 2, data: [0x80 | staff, p, 0] });
      });
    }
    return track(msgs);
  });
  return new Uint8Array([...text('MThd'), ...u32(6), 0, 1, 0, 3, PPQ >> 8, PPQ & 255, ...track(head), ...hands[0], ...hands[1]]);
}
