// Guesses written rhythm from a performance.
//
// There is no click to lean on in free playing, so the beat length and the
// rhythm are found together: many beat lengths are tried, and for each a beam
// search finds the rhythm that fits the timing while staying simple to read.
import { leftHand } from './hands';
import { PPQ, beatLen, isCompound, measureLen, mergeNotes, uid, type Ev, type VoiceId } from './model';

export interface Played { p: number; on: number; off: number; str?: number } // seconds
export interface QuantizeOptions {
  num: number;
  den: number;
  startPos: number; // where in the measure the take begins, in ticks
  bpm: number; // expected tempo (quarter notes)
  sure: number; // how strongly to trust bpm: spread in octaves, small = strong
  finest: 240 | 120 | 60;
  triplets: boolean;
  /** Played with both hands, which never land exactly together. */
  hands?: boolean;
  /** Recorded against a click: tempo is exact; time 0 is startPos. */
  click?: boolean;
  /** The take is known to last exactly this long, in ticks. */
  length?: number;
}
export interface Slot { start: number; dur: number; notes: Played[] } // start relative to take
export interface Guess { slots: Slot[]; bpm: number; length: number }

interface Group { on: number; notes: Played[] }

export function groupChords(played: Played[], window = 0.05): Group[] {
  const out: Group[] = [];
  for (const n of [...played].sort((a, b) => a.on - b.on)) {
    const g = out[out.length - 1];
    if (g && n.on - g.notes[g.notes.length - 1].on < window && n.on - g.on < window * 2.4 && !g.notes.some((x) => x.p === n.p)) g.notes.push(n);
    else out.push({ on: n.on, notes: [n] });
  }
  return out;
}

/**
 * Two hands playing "together" are often 50 to 100 ms apart, and one of them tends to lead all the way through.
 * Take out that steady lead, then gather each moment, allowing more room between the hands than inside one.
 */
export function groupHands(played: Played[]): Group[] {
  const rough = groupChords(played, 0.07), left = leftHand(rough), by = (l: boolean) => groupChords(played.filter((n) => left.has(n) === l), H.chord).map((g) => ({ ...g, l, at: g.notes.reduce((a, n) => a + n.on, 0) / g.notes.length }));
  const L = by(true), R = by(false);
  if (!L.length || !R.length) return groupChords(played, H.chord);
  const near = L.flatMap((a) => { const b = R.reduce((x, y) => (Math.abs(y.at - a.at) < Math.abs(x.at - a.at) ? y : x)); return Math.abs(b.at - a.at) < H.lead ? [b.at - a.at] : []; }).sort((a, b) => a - b);
  const lead = near.length > 2 ? near[near.length >> 1] : 0;
  const all = [...L.map((g) => ({ ...g, at: g.at + lead / 2 })), ...R.map((g) => ({ ...g, at: g.at - lead / 2 }))].sort((a, b) => a.at - b.at);
  // Fast playing leaves less room before two moments are really two notes.
  const gaps = [L, R].flatMap((h) => h.slice(1).map((g, i) => g.at - h[i].at)).sort((a, b) => a - b), quick = gaps[Math.floor(gaps.length * 0.15)] ?? 1;
  const room = Math.min(H.room, Math.max(0.045, quick * H.part));
  const out: (Group & { hands: number })[] = [];
  for (let i = 0; i < all.length; i++) {
    const a = all[i], b = all[i + 1], c = all[i + 2];
    // Join with the nearer neighbour from the other hand.
    if (b && b.l !== a.l && b.at - a.at < room && !(c && c.l !== b.l && c.at - b.at < b.at - a.at)) { out.push({ on: (a.at + b.at) / 2, notes: [...a.notes, ...b.notes], hands: 2 }); i++; }
    else out.push({ on: a.at, notes: a.notes, hands: 1 });
  }
  return out;
}
const H = { chord: 0.05, lead: 0.12, room: 0.12, part: 0.55 };
/** How far one note pulls the pulse: 1 would start afresh from every note. */
const FOLLOW = 0.5;

/** Weights, tuned against simulated performances (see tests/quantize.test.ts). */
export const W = { prior: 1.2, perNote: 0.29, trip: 1, sixteenth: 0.78, tol: 0.14, drift: 0.25, dot: 0.2 };

const mod = (a: number, b: number) => ((a % b) + b) % b;

export function quantize(played: Played[], o: QuantizeOptions): Guess {
  const groups = o.hands ? groupHands(played) : groupChords(played);
  if (!groups.length) return { slots: [], bpm: o.bpm, length: 0 };
  const beat = beatLen(o), mlen = measureLen(o), compound = isCompound(o);
  const useTriplets = o.triplets && !compound && beat === PPQ;

  const durs: number[] = [];
  for (let d = o.finest; d < PPQ; d += o.finest) durs.push(d);
  for (let d = PPQ; d < 1920; d += Math.max(o.finest, 120)) durs.push(d);
  for (let d = 1920; d <= 7680; d += 240) durs.push(d);
  if (useTriplets) durs.push(160, 320, 640, 800);

  /** Cost of a note beginning here: weak positions are less likely. */
  const landing = (pos: number): number => {
    const t = mod(pos, mlen), b = t % beat;
    if (t === 0) return 0;
    if (b === 0) return 0.15;
    if (b % 60 !== 0) return W.trip;
    if (compound) return b % 240 === 0 ? 0.35 : b % 120 === 0 ? 1.2 : 2.8;
    if (b % 240 === 0) return 0.5;
    return b % 120 === 0 ? W.sixteenth : 2.8;
  };
  const step = (pos: number, d: number): number | null => {
    const from = mod(pos, beat), to = mod(pos + d, beat);
    const odd = (x: number) => x % 60 !== 0;
    if (odd(from) || odd(to)) {
      if (from % 80 || to % 80) return null; // cannot leave a triplet half way
      if (odd(from) && odd(to) && from + d >= beat && d !== 320) return null;
      if (!odd(from) && from !== 0) return null;
      if (!odd(to) && to !== 0) return null;
    }
    let c = landing(pos + d);
    if (d < beat && d % 60 === 0 && !(Math.log2(d / 60) % 1 === 0)) c += W.dot;
    // Syncopation: held across a beat without starting or stopping on one.
    if (from !== 0 && to !== 0 && from + d > beat) c += 0.8;
    if (d > PPQ && d % 240 !== 0) c += 1;
    return c;
  };

  interface State { t: number; pos: number; spt: number; cost: number; path: number[] }
  const run = (spt0: number, offset = 0): State => {
    let beam: State[] = [{ t: groups[0].on, pos: o.startPos, spt: spt0, cost: 0, path: [0] }];
    if (o.click) {
      beam = [0, ...durs].flatMap((d) => {
        const c = d ? step(o.startPos, d) : 0;
        if (c === null) return [];
        const err = (groups[0].on - offset - d * spt0) / 0.045;
        return [{ t: 0, pos: o.startPos + d, spt: spt0, cost: c + err * err, path: [d] }];
      });
    }
    for (let i = 1; i < groups.length; i++) {
      const next = new Map<string, State>();
      for (const s of beam) {
        // Against a click, measure from the grid so errors never accumulate.
        const ioi = o.click
          ? groups[i].on - offset - (s.pos - o.startPos) * spt0
          : groups[i].on - s.t;
        for (const d of durs) {
          const want = d * s.spt;
          if (ioi > 0 && (want > ioi * 2.2 + 0.1 || want < ioi / 2.2 - 0.1)) continue;
          const c = step(s.pos, d);
          if (c === null) continue;
          const tol = o.click ? 0.045 : 0.022 + W.tol * Math.max(want, 0.05);
          const err = (ioi - want) / tol;
          const cost = s.cost + c + Math.min(err * err, 40);
          const pos = s.pos + d;
          const spt = o.click ? s.spt : s.spt * Math.pow(Math.min(1.4, Math.max(0.7, ioi / want)), Math.min(0.3, (W.drift * d) / PPQ));
          const k = pos + '/' + Math.round(Math.log2(spt) * 40);
          const old = next.get(k);
          // Trust the pulse as well as the last note, so one early note does not push everything after it.
          const t = groups[i].on - (1 - FOLLOW) * (ioi - want);
          if (!old || old.cost > cost) next.set(k, { t, pos, spt, cost, path: [...s.path, pos - o.startPos] });
        }
      }
      const pruned = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, 14);
      if (!pruned.length) {
        // A very long pause: keep going from the nearest whole beat.
        beam = beam.slice(0, 1).map((s) => {
          const pos = s.pos + Math.max(beat, Math.round((groups[i].on - groups[i - 1].on) / s.spt / beat) * beat);
          return { ...s, t: groups[i].on, pos, cost: s.cost + 10, path: [...s.path, pos - o.startPos] };
        });
      } else beam = pruned;
    }
    return beam.reduce((a, b) => (b.cost < a.cost ? b : a));
  };

  let best: State | null = null, bestCost = Infinity, spt = 60 / o.bpm / PPQ;
  if (o.click) {
    // Tablets hear and report late by a steady amount; find that amount.
    for (let off = -0.06; off <= 0.2001; off += 0.02) {
      const r = run(spt, off);
      const c = r.cost + Math.pow((off - 0.03) / 0.08, 2);
      if (c < bestCost) { bestCost = c; best = r; }
    }
  } else {
    for (let k = -1.5; k <= 1.5001; k += 0.1) {
      const t = (60 / (o.bpm * Math.pow(2, k))) / PPQ;
      const r = run(t);
      // Slower readings always look simpler, more so the longer the take, so
      // trust in the expected tempo has to grow with the number of notes.
      const c = r.cost + Math.pow(k / o.sure, 2) * W.prior * (1 + W.perNote * groups.length);
      if (c < bestCost) { bestCost = c; best = r; spt = t; }
    }
    // Report the tempo actually played over the whole take.
    const span = best!.path[best!.path.length - 1];
    if (span > 0) spt = (groups[groups.length - 1].on - groups[0].on) / span;
  }

  const starts = best!.path;
  const slots: Slot[] = groups.map((g, i) => {
    const start = starts[i];
    const held = (Math.max(...g.notes.map((n) => n.off)) - g.on) / spt;
    let dur: number;
    if (i < groups.length - 1) {
      dur = starts[i + 1] - start;
      // Only a clear silence of a beat or more becomes a rest.
      if (dur - held >= PPQ && held < dur * 0.5) {
        const filled = Math.max(o.finest, Math.ceil((held * 0.9) / beat) * beat - mod(o.startPos + start, beat));
        if (filled > 0 && filled < dur && dur % 60 === 0 && mod(o.startPos + start, 60) === 0) dur = filled;
      }
    } else dur = lastLength(o.startPos + start, held);
    return { start, dur, notes: g.notes };
  });
  const last = slots[slots.length - 1];
  return { slots, bpm: 60 / (spt * PPQ), length: last.start + last.dur };

  function lastLength(pos: number, held: number): number {
    if (o.length && pos - o.startPos < o.length) return o.length - (pos - o.startPos);
    // Phrases tend to finish at the barline, so lean that way.
    const toBar = mlen - mod(pos, mlen);
    if (held > toBar * 0.5 && held < toBar * 1.5) return toBar;
    const inBeat = mod(pos, beat);
    const opts = inBeat % 60 !== 0
      ? [beat - inBeat, 2 * beat - inBeat]
      : [120, 240, 480, 720, 960, 1440, 1920, 2880, 3840].filter((d) => d >= o.finest);
    return opts.reduce((a, b) => (Math.abs(Math.log(b / held)) < Math.abs(Math.log(a / held)) ? b : a));
  }
}

/** voice: where it goes. With splitHands, that is the right hand's staff and the left hand is the staff below. */
export interface TakeOptions { voice: VoiceId; splitHeld: boolean; splitHands: boolean; beat?: number; pos?: number } // pos: where in the measure the take begins

/** Turn a guess into score events at an absolute position. */
export function toEvents(g: Guess, at: number, t: TakeOptions): Ev[] {
  const lanes = new Map<VoiceId, Slot[]>();
  const push = (v: VoiceId, s: Slot) => lanes.set(v, [...(lanes.get(v) ?? []), s]);
  const left = t.splitHands ? leftHand(g.slots) : null;
  for (const s of g.slots) {
    const right = t.voice & ~1, hands: [VoiceId, Played[]][] = left
      ? [[right, s.notes.filter((n) => !left.has(n))], [right + 2, s.notes.filter((n) => left.has(n))]]
      : [[t.voice, s.notes]];
    for (const [v, notes] of hands) if (notes.length) push(v, { ...s, notes });
  }
  const out: Ev[] = [];
  const emit = (v: VoiceId, start: number, dur: number, notes: Played[]) =>
    out.push({ id: uid(), v, start: at + start, dur, notes: mergeNotes([], notes.map((n) => ({ p: n.p, ...(n.str === undefined ? {} : { str: n.str }) }))) });

  for (const [v, slots] of lanes) {
    // When hands are split, each fills the time until its own next note.
    const lane = slots.map((s, i) => {
      if (!t.splitHands) return s;
      const next = slots[i + 1]?.start ?? g.length;
      return { ...s, dur: heldTo(s, next) };
    });
    if (!t.splitHeld) { for (const s of lane) emit(v, s.start, s.dur, s.notes); continue; }
    const second = v | 1, first = v & ~1;
    let busy = 0;
    const heldEvents: { start: number; dur: number; notes: Played[] }[] = [];
    lane.forEach((s, i) => {
      // Held through at least two later notes: it is its own line.
      const after = lane.slice(i + 1);
      const long = s.start >= busy ? s.notes.filter((n) => after.filter((x) => n.off > x.notes[0].on + 0.06).length >= 2) : [];
      const short = s.notes.filter((n) => !long.includes(n));
      if (long.length) {
        const off = Math.max(...long.map((n) => n.off));
        const stop = after.find((x) => x.notes[0].on >= off - 0.08);
        const end = stop ? stop.start : g.length;
        heldEvents.push({ start: s.start, dur: end - s.start, notes: long });
        busy = end;
      }
      if (short.length) emit(first, s.start, s.dur, short);
    });
    for (const h of heldEvents) emit(second, h.start, h.dur, h.notes);
  }
  return out;

  /** Until this hand's next note, unless it clearly let go and waited. */
  function heldTo(s: Slot, next: number): number {
    const gap = next - s.start, beat = t.beat ?? PPQ, held = ((Math.max(...s.notes.map((n) => n.off)) - Math.min(...s.notes.map((n) => n.on))) * g.bpm * PPQ) / 60;
    if (gap - held < PPQ || held >= gap * 0.6) return gap;
    // It ends on a beat, at the one nearest to where it was let go.
    const pos = (t.pos ?? 0) + s.start, end = Math.max(Math.floor(pos / beat) + 1, Math.round((pos + held * 1.08) / beat)) * beat;
    return Math.min(gap, end - pos);
  }
}
