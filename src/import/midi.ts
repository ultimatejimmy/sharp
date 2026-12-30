// Reads a MIDI file. It holds pitches and timing but no notation, so hands,
// voices and tidy lengths have to be worked out again.
import { pieceOf } from '../drums';
import { guessInstrument, instrument } from '../instruments';
import { MAX_STAVES, layHits, staffInfo, PPQ, SMALLEST, endOf, measureLen, measureStarts, newScore, partName, tidyClefs, uid, type KeySig, type Part, type Tempo, type TimeSig } from '../model';
import { leftHand, type Moment, type Struck } from '../hands';
import { joinTies, list, seat, settle, type Loose } from './tidy';
import type { Imported } from './assemble';

interface Hit { p: number; a: number; b: number; from: string }

export function fromMidi(data: Uint8Array, name = ''): Imported {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (i: number) => String.fromCharCode(...data.subarray(i, i + 4));
  if (data.length < 14 || tag(0) !== 'MThd') throw new Error('Not a MIDI file');
  const ppq = v.getUint16(12);
  if (!ppq || ppq & 0x8000) throw new Error('Unsupported MIDI timing');
  const hits: Hit[] = [], tempos: { t: number; bpm: number }[] = [], times: { t: number; num: number; den: number }[] = [], keys: { t: number; f: number }[] = [];
  let title = '';
  /** Channel 10 is for drums, whatever else the file says. */
  const drums = (from: string) => from.endsWith('/9');
  const program = new Map<string, number>(), names = new Map<number, string>();
  const T = (t: number) => (t * PPQ) / ppq;
  for (let i = 8 + v.getUint32(4), n = 0; i + 8 <= data.length; n++) {
    const end = Math.min(data.length, i + 8 + v.getUint32(i + 4)), is = tag(i) === 'MTrk';
    i += 8;
    if (!is) { i = end; continue; }
    let t = 0, run = 0;
    const open = new Map<number, Hit[]>();
    const vlq = () => { let x = 0, b; do { b = data[i++]; x = x * 128 + (b & 127); } while (b & 128 && i < end); return x; };
    while (i < end) {
      t += vlq();
      let st = data[i]; if (st & 128) i++; else st = run;
      if (st === 0xff) {
        const type = data[i++], len = vlq(), d = data.subarray(i, i + len); i += len;
        if (type === 0x51 && len === 3) tempos.push({ t: T(t), bpm: 60e6 / ((d[0] << 16) | (d[1] << 8) | d[2] || 5e5) });
        else if (type === 0x58 && len >= 2 && d[0] && d[1] <= 5) times.push({ t: T(t), num: d[0], den: 2 ** d[1] });
        else if (type === 0x59 && len === 2) keys.push({ t: T(t), f: Math.max(-7, Math.min(7, (d[0] << 24) >> 24)) });
        else if (type === 3) { const s = new TextDecoder().decode(d).trim(); names.set(n, s); if (n === 0) title = s; }
        else if (type === 0x2f) break;
      } else if (st === 0xf0 || st === 0xf7) i += vlq();
      else {
        if (!(st & 128)) throw new Error('Damaged MIDI file');
        run = st;
        const kind = st & 0xf0, ch = st & 15, a = data[i++], b = kind === 0xc0 || kind === 0xd0 ? 0 : data[i++], k = ch * 128 + a;
        if (kind === 0xc0 && !program.has(n + '/' + ch)) program.set(n + '/' + ch, a);
        if (kind === 0x90 && b) { const h: Hit = { p: a, a: T(t), b: -1, from: n + '/' + ch }; hits.push(h); open.set(k, [...(open.get(k) ?? []), h]); }
        else if (kind === 0x80 || (kind === 0x90 && !b)) { const h = open.get(k)?.shift(); if (h) h.b = T(t); }
      }
    }
    for (const l of open.values()) for (const h of l) if (h.b < 0) h.b = T(t);
    i = end;
  }
  for (const h of hits) if (drums(h.from)) h.b = Math.max(h.b, h.a + SMALLEST); // only the start of a hit counts
  const real = hits.filter((h) => h.b > h.a).sort((x, y) => x.a - y.a || x.p - y.p);

  // Measures first, so everything else can be placed in them.
  const score = newScore({ title: title || name || 'Untitled', measures: 1 });
  const sigs: TimeSig[] = [{ m: 0, num: 4, den: 4 }];
  let m = 0, pos = 0;
  for (const x of times.sort((a, b) => a.t - b.t)) {
    m += Math.max(0, Math.round((x.t - pos) / measureLen(sigs.at(-1)!))); pos = x.t;
    if (sigs.at(-1)!.m === m) sigs.pop();
    if (!sigs.length || sigs.at(-1)!.num !== x.num || sigs.at(-1)!.den !== x.den) sigs.push({ m, num: x.num, den: x.den });
  }
  score.times = sigs;
  const last = Math.max(1, ...real.map((h) => h.a + 1));
  while (measureStarts(score)[score.measures] < last && score.measures < 4999) score.measures++;
  const st = measureStarts(score), mAt = (t: number) => Math.max(0, st.findLastIndex((x) => x <= t + 1));
  const ks: KeySig[] = [{ m: 0, fifths: 0 }], ts: Tempo[] = [{ m: 0, bpm: 120 }];
  for (const k of keys) { const q = mAt(k.t); if (q >= score.measures) continue; if (ks.at(-1)!.m === q) ks.pop(); if (ks.at(-1)?.fifths !== k.f) ks.push({ m: q, fifths: k.f }); }
  for (const x of tempos) { const q = mAt(x.t), bpm = Math.min(300, Math.max(20, Math.round(x.bpm))); if (q >= score.measures || (ts.at(-1)!.m === q && x.t > st[q] + 1)) continue; if (ts.at(-1)!.m === q) ts.pop(); if (ts.at(-1)?.bpm !== bpm) ts.push({ m: q, bpm }); }
  score.keys = ks; score.tempos = ts;

  // Tracks and channels, gathered into instruments. "Pipe organ: Pedals" and "Pipe organ: Left hand" are one.
  const groups = [...new Set(real.map((h) => h.from))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })), mean = (g: string) => { const l = real.filter((h) => h.from === g); return l.reduce((a, h) => a + h.p, 0) / l.length; };
  const nameOf = (g: string) => (+g.split('/')[0] ? names.get(+g.split('/')[0]) ?? '' : '').replace(/:? *(right|left) hand$|: *[^:]*$/i, '').trim().slice(0, 40);
  const seen = groups.map((g) => { if (drums(g)) return instrument(/perc/i.test(nameOf(g)) ? 'percussion' : 'drums'); const gm = program.get(g); return guessInstrument(nameOf(g), gm || undefined) ?? instrument('piano'); });
  const bands: { inst: typeof seen[0]; name: string; from: string[] }[] = [];
  groups.forEach((g, i) => {
    const inst = seen[i], name = nameOf(g), old = inst.kit?.ten ? bands.find((b) => b.inst === inst) // each drum may have a track of its own
      : inst.staves.length > 1 ? bands.findLast((b) => b.inst === inst && b.name === name && b.from.length < inst.staves.length) : undefined;
    if (old) { old.from.push(g); if (inst.kit) old.name = ''; } else bands.push({ inst, name, from: [g] });
  });
  // Nothing but piano, or nobody said: treat it as one player, however many tracks there are.
  if (bands.length > 1 && seen.every((x) => x.id === 'piano') && !groups.every((g) => /piano/i.test(nameOf(g)))) bands.splice(0, bands.length, { inst: seen[0], name: '', from: groups });
  while (bands.reduce((n, b) => n + b.inst.staves.length, 0) > MAX_STAVES) bands.pop();
  const parts: Part[] = [], staffFor = new Map<Hit, number>();
  let base = 0;
  for (const b of bands) {
    const mine = real.filter((h) => b.from.includes(h.from)), n = b.inst.staves.length, kit = b.inst.kit, full = !!kit || b.from.length === n;
    if (kit) for (const h of mine) { staffFor.set(h, base); h.p = pieceOf(kit, h.p).p; }
    else if (full) [...b.from].sort((x, y) => mean(y) - mean(x)).forEach((g, k) => { for (const h of mine) if (h.from === g) staffFor.set(h, base + k); });
    else { const l = byHand(mine); for (const h of mine) staffFor.set(h, base + +(l.has(h))); }
    const count = full ? n : 2;
    parts.push({ inst: b.inst.id, ...(b.inst.reads ? { transposed: true } : {}), ...(count === n ? {} : { staves: count }), ...(b.name && b.name.toLowerCase() !== b.inst.name.toLowerCase() && bands.length > 1 ? { name: b.name } : {}) });
    base += count;
  }
  if (parts.length) { score.parts = newScore({ parts }).parts; score.clefs = tidyClefs([], score); }
  if (!score.parts) delete score.parts;
  if (!score.clefs) delete score.clefs;
  function byHand(real: Hit[]): Set<Hit> {
    const moments: Moment[] = [], back = new Map<Struck, Hit>();
    let at = -1e9;
    for (const h of real) {
      const s: Struck = { p: h.p, on: h.a / 960, off: h.b / 960 }; back.set(s, h);
      if (h.a - at > 25) { moments.push({ notes: [] }); at = h.a; }
      moments.at(-1)!.notes.push(s);
    }
    return new Set([...leftHand(moments)].map((s) => back.get(s)!));
  }

  // Put the starts of each beat on the simplest grid that fits them.
  const grids = [[120, 0], [160, 9], [96, 14], [80, 16], [60, 12], [30, 22]];
  const gridAt = new Map<number, number>();
  const near = (t: number, g: number) => Math.round(t / g) * g;
  const beats = new Map<number, number[]>();
  for (const h of real) { const b = Math.floor((h.a + 12) / PPQ); beats.set(b, [...(beats.get(b) ?? []), h.a - b * PPQ]); }
  for (const [b, xs] of beats) gridAt.set(b, grids.map(([g, cost]) => [g, cost + Math.max(...xs.map((x) => Math.abs(x - near(x, g)))) * 2.5]).sort((x, y) => x[1] - y[1])[0][0]);
  const snap = (t: number) => { const b = Math.floor((t + 12) / PPQ); return b * PPQ + near(t - b * PPQ, gridAt.get(b) ?? 120); };

  const loose: Loose[] = [];
  for (let staff = 0; staff < base; staff++) {
    const mine = real.filter((h) => staffFor.get(h) === staff).map((h) => ({ p: h.p, a: snap(h.a), b: h.b }));
    if (score.parts && staffInfo(score, staff).inst.kit) {
      const { events } = layHits(score, staff * 2, mine.map((h) => ({ start: h.a, notes: [{ p: h.p }] }))).score;
      loose.push(...events.map(({ v: _, ...e }) => ({ ...e, staff, rank: 0 }))); continue;
    }
    const starts = [...new Set(mine.map((h) => h.a))].sort((x, y) => x - y);
    const chords = new Map<string, Loose>();
    for (const h of mine) {
      // Players let go early; a note that nearly reaches the next one is meant to.
      const next = starts.find((x) => x > h.a);
      let e = snap(h.b);
      if (next !== undefined && Math.abs(next - h.b) <= Math.max(SMALLEST, (next - h.a) * 0.2)) e = next;
      else { const beat = Math.ceil(h.b / PPQ - 0.02) * PPQ; if (beat - h.b <= (beat - h.a) * 0.12) e = beat; }
      const dur = Math.max(SMALLEST, e - h.a), k = h.a + '/' + dur;
      const c = chords.get(k) ?? { id: uid(), staff, rank: 0, start: h.a, dur, notes: [] };
      if (!c.notes.some((n) => n.p === h.p)) c.notes.push({ p: h.p });
      c.notes.sort((x, y) => x.p - y.p); chords.set(k, c);
    }
    // Where notes overlap, the higher line is the first voice.
    const all = [...chords.values()].sort((x, y) => x.start - y.start || y.notes.at(-1)!.p - x.notes.at(-1)!.p);
    const busy: [Loose | null, Loose | null] = [null, null];
    for (const c of all) {
      const over = [0, 1].filter((l) => busy[l] && busy[l]!.start + busy[l]!.dur > c.start);
      if (over.length === 2 || (over.length && busy[over[0]]!.start === c.start)) c.rank = over.length === 2 ? 0 : 1 - over[0];
      else if (over.length) c.rank = 1 - over[0];
      const prev = busy[c.rank];
      if (prev && prev.start < c.start && prev.start + prev.dur > c.start) prev.dur = c.start - prev.start; // a third line: let go of the oldest
      busy[c.rank] = c;
    }
    loose.push(...all);
  }
  const { events, lost } = seat(loose);
  score.events = events;
  const end = Math.max(0, ...events.map(endOf));
  while (measureStarts(score)[score.measures] < end) score.measures++;
  const flat = settle(score), done = joinTies(flat.score);
  const notes = ['A MIDI file holds the notes but not the page, so Sharp worked out the hands and rhythms itself. Slurs, dynamics and other symbols aren\'t in the file. If you can get a MusicXML file instead, it will match the original better.'];
  if (bands.length > 1) notes.push(`This file has ${bands.length} instruments: ${bands.map((_, i) => partName(score, i)).join(', ')}.`);
  else if (groups.length > (bands[0]?.inst.staves.length ?? 2)) notes.push(`This file has ${groups.length} tracks for one instrument. They were all put together.`);
  if (lost) notes.push(`${lost} ${lost === 1 ? 'note' : 'notes'} didn't fit, because Sharp has two voices for each staff.`);
  if (flat.odd.length) notes.push(`Check the rhythm in ${list(flat.odd)}.`);
  if (!done.events.length) notes.push('There were no notes in this file.');
  return { score: done, notes };
}
