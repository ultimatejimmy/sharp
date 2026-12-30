// Standard MIDI file (format 1): a conductor track, then one track for each staff.
import { PPQ, at, layout, partName, type Score } from '../model';
import { perform } from '../perform';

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
  const perf = perform(s), title = text(s.title);
  const head: Msg[] = [{ t: 0, order: 0, data: [0xff, 0x03, ...vlq(title.length), ...title] }];
  for (const x of perf.tempo) {
    const us = Math.round(60e6 / x.bpm);
    head.push({ t: Math.round(x.t), order: 1, data: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] });
  }
  let key = NaN, sig = '';
  for (const { m, t } of perf.measures) {
    const time = at(s.times, m), f = at(s.keys, m).fifths;
    if (`${time.num}/${time.den}` !== sig) { sig = `${time.num}/${time.den}`; head.push({ t, order: 1, data: [0xff, 0x58, 4, time.num, Math.log2(time.den), 24, 8] }); }
    if (f !== key) { key = f; head.push({ t, order: 1, data: [0xff, 0x59, 2, f & 255, 0] }); }
  }
  const staves = layout(s), solo = staves.every((x) => x.pi === 0);
  // Each staff gets its own channel while there are enough of them; channel 10 is for drums.
  const own = staves.length <= 15;
  const tracks = staves.map((st) => {
    const nth = (own ? st.i : st.pi) % 15, staff = st.inst.kit?.ten ? 9 : nth >= 9 ? nth + 1 : nth;
    const name = text(solo && st.label ? st.label : partName(s, st.pi) + (st.label ? `: ${st.label}` : ''));
    const msgs: Msg[] = [
      { t: 0, order: 0, data: [0xff, 0x03, ...vlq(name.length), ...name] },
      { t: 0, order: 1, data: [0xc0 | staff, st.inst.gm] },
    ];
    if (st.part.level !== undefined) msgs.push({ t: 0, order: 1, data: [0xb0 | staff, 7, Math.round(st.part.level * 127)] });
    for (const p of perf.pedals) if (p.part === st.pi) msgs.push({ t: p.a, order: 4, data: [0xb0 | staff, 64, 127] }, { t: p.b, order: 1, data: [0xb0 | staff, 64, 0] });
    // Both voices share a channel, so merge overlapping copies of one pitch.
    const byPitch = new Map<number, { a: number; b: number; vel: number }[]>();
    for (const x of perf.strikes) if (x.staff === st.i) byPitch.set(x.p, [...(byPitch.get(x.p) ?? []), { a: x.t, b: x.t + x.d, vel: x.vel }]);
    for (const [p, list] of byPitch) list.forEach((x, i) => {
      const next = list[i + 1];
      if (next && next.a === x.a) { next.b = Math.max(next.b, x.b); return; }
      msgs.push({ t: x.a, order: 3, data: [0x90 | staff, p, x.vel] }, { t: next ? Math.min(x.b, next.a) : x.b, order: 2, data: [0x80 | staff, p, 0] });
    });
    return track(msgs);
  });
  return new Uint8Array([...text('MThd'), ...u32(6), 0, 1, 0, staves.length + 1, PPQ >> 8, PPQ & 255, ...track(head), ...tracks.flat()]);
}
