// Turns the score into what a pianist would actually do: repeats taken, dynamics
// shaped, staccatos short, trills shaken, tempo stretched. Playback and MIDI
// export both use this, so what you hear is what you export.
import { pieceOf, type Kit } from './drums';
import { PPQ, at, endOf, findTies, shakeMate, measureLen, measureStarts, noteKey, layout, placedLines, staffOf, type Dyn, type Ev, type Score } from './model';
import { keyAlter, spell } from './notate';

export interface Strike { t: number; d: number; p: number; vel: number; staff: number } // t, d in performed ticks
export interface Performance {
  strikes: Strike[];
  tempo: { t: number; bpm: number }[];
  pedals: { a: number; b: number; part: number }[];
  measures: { m: number; t: number }[];
  length: number;
  toSec(t: number): number;
  toTick(sec: number): number;
  /** Performed position to written position, and the first time a written position is played. */
  written(t: number): number;
  performed(tick: number): number;
}

/** The order measures are played in, following repeats, endings and jumps. */
export function playOrder(s: Score): number[] {
  const signs = (s.signs ?? []).filter((x) => x.m < s.measures);
  const has = (m: number, k: string) => signs.some((x) => x.m === m && x.kind === k);
  const endings = signs.filter((x) => x.kind === 'ending');
  const jumpAt = (m: number) => signs.find((x) => x.m === m && /^(dc|ds)/.test(x.kind))?.kind;
  const out: number[] = [];
  let m = 0, from = 0, pass = 1, jumped = '';
  while (m < s.measures && out.length < 3000) {
    if (has(m, 'repeatStart') && m !== from) { from = m; pass = 1; }
    const e = endings.find((x) => m >= x.m && m <= x.to!);
    if (e && m === e.m) {
      const another = endings.some((x) => x.m === e.to! + 1 && x.n! > e.n!);
      // On a repeat after D.C. or D.S. only the last ending is played.
      if (jumped ? another : e.n !== pass && !(pass > e.n! && !another)) { m = e.to! + 1; continue; }
    }
    out.push(m);
    if (jumped && /Fine$/.test(jumped) && has(m, 'fine')) break;
    if (jumped && /Coda$/.test(jumped) && has(m, 'toCoda')) {
      const c = signs.find((x) => x.kind === 'coda');
      if (c && c.m > m) { m = c.m; continue; }
    }
    if (has(m, 'repeatEnd') && !jumped) {
      const more = e ? endings.some((x) => x.m === e.to! + 1 && x.n! > e.n!) : false;
      if (more ? pass <= e!.n! : pass < 2) { pass++; m = from; continue; }
      pass = 1; from = m + 1;
    } else if (e && m === e.to && !endings.some((x) => x.m === m + 1)) { pass = 1; from = m + 1; }
    const j = jumpAt(m);
    if (j && !jumped) {
      jumped = j;
      m = j.startsWith('ds') ? signs.find((x) => x.kind === 'segno')?.m ?? 0 : 0;
      continue;
    }
    m++;
  }
  return out;
}

const LEVEL: Record<Dyn, number> = { ppp: 28, pp: 38, p: 50, mp: 64, mf: 78, f: 94, ff: 110, fff: 122, sfz: 78, fp: 50 };

function loudness(s: Score) {
  const lines = placedLines(s).filter((l) => l.kind === 'cresc' || l.kind === 'dim');
  const staves = layout(s), own = staves.map(({ i: k }) => s.events.some((e) => e.dyn && staffOf(e.v) === k) || lines.some((l) => l.staff === k));
  // One set of dynamics between the staves speaks for the whole instrument.
  const source = (staff: number) => (own[staff] ? staff : staves.find((x) => x.pi === staves[staff].pi && own[x.i])?.i ?? staff);
  const make = (staff: number) => {
    const dyns = s.events.filter((e) => e.dyn && e.dyn !== 'sfz' && staffOf(e.v) === staff).map((e) => ({ t: e.start, v: LEVEL[e.dyn!] })).sort((a, b) => a.t - b.t);
    const pts: { a: number; b: number; from: number; to: number }[] = [];
    let cur = 78, di = 0;
    const take = (until: number) => { while (di < dyns.length && dyns[di].t <= until) { cur = dyns[di].v; pts.push({ a: dyns[di].t, b: dyns[di].t, from: cur, to: cur }); di++; } };
    for (const l of lines.filter((x) => x.staff === staff)) {
      take(l.start);
      const goal = dyns.find((d) => d.t > l.start && d.t <= l.end + PPQ);
      const to = goal && (l.kind === 'cresc') === goal.v > cur ? goal.v : Math.max(24, Math.min(124, cur + (l.kind === 'cresc' ? 20 : -20)));
      pts.push({ a: l.start, b: l.end, from: cur, to }); cur = to;
    }
    take(Infinity);
    pts.sort((a, b) => a.a - b.a);
    return (t: number) => {
      let v = 78;
      for (const p of pts) { if (p.a > t) break; v = t >= p.b ? p.to : p.from + ((p.to - p.from) * (t - p.a)) / (p.b - p.a); }
      return v;
    };
  };
  const f = staves.map((x) => make(source(x.i)));
  return (staff: number, t: number) => f[staff](t);
}

/** Tempo at each written position where it changes. */
function tempoCurve(s: Score, st: number[]): { t: number; bpm: number }[] {
  const end = st[s.measures];
  type Change = { t: number; set?: number; ramp?: { b: number; k: number }; back?: boolean };
  const ch: Change[] = s.tempos.filter((x) => x.m < s.measures).map((x) => ({ t: st[x.m], set: x.bpm }));
  for (const e of s.events) if (e.aTempo) ch.push({ t: e.start, back: true });
  for (const l of placedLines(s)) if (l.kind === 'rit' || l.kind === 'accel') ch.push({ t: l.start, ramp: { b: l.end, k: l.kind === 'rit' ? 0.68 : 1.35 } });
  ch.sort((a, b) => a.t - b.t || (a.ramp ? 1 : 0) - (b.ramp ? 1 : 0));
  const out: { t: number; bpm: number }[] = [];
  let base = 100, cur = 100;
  ch.forEach((c, i) => {
    if (c.set) { base = cur = c.set; out.push({ t: c.t, bpm: cur }); }
    else if (c.back) { cur = base; out.push({ t: c.t, bpm: cur }); }
    else if (c.ramp) {
      const stop = Math.min(c.ramp.b, ch.slice(i + 1).find((x) => !x.ramp && x.t > c.t)?.t ?? Infinity), a = cur;
      for (let t = c.t; t < stop; t += 120) { cur = a * Math.pow(c.ramp.k, (t + 60 - c.t) / (c.ramp.b - c.t)); out.push({ t, bpm: cur }); }
    }
  });
  // A fermata stops the clock for a moment.
  const holds = s.events.filter((e) => e.marks?.includes('fermata')).map((e) => [e.start, endOf(e)]).sort((a, b) => a[0] - b[0]);
  const wide: number[][] = [];
  for (const h of holds) { const l = wide[wide.length - 1]; if (l && h[0] < l[1]) l[1] = Math.max(l[1], h[1]); else wide.push([...h]); }
  const at0 = (t: number) => { let b = base; for (const x of out) { if (x.t > t) break; b = x.bpm; } return b; };
  const times = new Set([...out.map((x) => x.t), ...wide.flat()]);
  return [...times].filter((t) => t < end || t === 0).sort((a, b) => a - b).map((t) => ({ t, bpm: at0(t) * (wide.some(([a, b]) => t >= a && t < b) ? 0.52 : 1) }));
}

function neighbour(p: number, dir: 1 | -1, fifths: number): number {
  for (const d of [1, 2]) { const x = spell(p + d * dir, fifths); if (keyAlter(x.step, fifths) === x.alter) return p + d * dir; }
  return p + 2 * dir;
}

/** How long one stroke of a tremolo lasts: a 32nd note. */
const QUICK = 60;
interface Hit { t: number; d: number; p: number; vel: number }
/** late: how long after the others this note of a rolled chord comes. turn: 0 or 1 for the two halves of a two-note tremolo, which lasts `len` from its first note on. */
function strikesFor(e: Ev, p: number, len: number, vel: number, fifths: number, kit?: Kit, late = 0, turn?: number): Hit[] {
  const has = (m: string) => e.marks?.includes(m as never);
  if (has('accent')) vel += 18;
  if (has('marcato')) vel += 26;
  if (e.dyn === 'sfz') vel += 34;
  if (e.dyn === 'fp') vel = 100;
  vel = Math.round(Math.max(12, Math.min(127, vel)));
  let d = len;
  if (has('staccato')) d = len * 0.5;
  else if (has('staccatissimo')) d = len * 0.25;
  else if (has('portato')) d = len * 0.75;
  else if (has('marcato')) d = len * 0.85;
  let t = late;
  const out: Hit[] = [];
  if (turn !== undefined) { for (let k = turn * QUICK; k < len; k += 2 * QUICK) out.push({ t: k - (turn ? len / 2 : 0), d: QUICK, p, vel }); return out; }
  const again = has('trem1') ? 240 : has('trem2') ? 120 : has('trem3') ? QUICK : 0;
  const top = p === e.notes[e.notes.length - 1].p;
  if (e.grace?.notes.length && top) {
    const g = e.grace.notes, each = e.grace.slash ? Math.min(45, len / (g.length * 3)) : Math.min(PPQ, len / 2) / g.length;
    g.forEach((x, i) => out.push({ t: i * each, d: each, p: x, vel: Math.round(vel * 0.85) }));
    t = each * g.length;
  }
  if (again && d - t > again) { for (; t < d - 1; t += again) out.push({ t, d: Math.min(again, d - t), p, vel }); return out; }
  // A trill on a drum is a roll.
  const up = kit ? p : neighbour(p, 1, fifths), down = kit ? p : neighbour(p, -1, fifths);
  const quick = (list: number[], step: number) => { for (const x of list) { out.push({ t, d: step, p: x, vel }); t += step; } };
  if (top && has('trill') && d - t >= 120) {
    const n = Math.max(2, Math.floor((d - t) / 60)), step = (d - t) / n;
    for (let i = 0; i < n; i++) quick([i % 2 && i < n - 1 ? up : p], step);
    return out;
  }
  if (top && has('mordent')) quick([p, up], Math.min(50, (d - t) / 4));
  if (top && has('lowerMordent')) quick([p, down], Math.min(50, (d - t) / 4));
  if (top && has('turn')) quick([up, p, down], Math.min(80, (d - t) / 5));
  out.push({ t, d: Math.max(10, d - t), p, vel });
  return out;
}

/** When each note of a rolled chord comes in. Rolled chords that start together on one instrument are one long roll, even across both hands. */
function rolls(s: Score): Map<string, number> {
  const out = new Map<string, number>(), at = new Map<string, Ev[]>(), staves = layout(s);
  for (const e of s.events) if (e.marks?.some((m) => m === 'roll' || m === 'rollDown')) { const k = `${staves[staffOf(e.v)].pi}/${e.start}`; at.set(k, [...(at.get(k) ?? []), e]); }
  for (const evs of at.values()) {
    const all = evs.flatMap((e) => e.notes.map((n) => ({ k: noteKey(e.id, n.p), p: n.p }))).sort((a, b) => a.p - b.p); if (evs[0].marks!.includes('rollDown')) all.reverse();
    const step = Math.min(40, Math.min(...evs.map((e) => e.dur)) / 2 / Math.max(1, all.length - 1));
    all.forEach((n, i) => out.set(n.k, i * step));
  }
  return out;
}
const BLACK = new Set([1, 3, 6, 8, 10]);
/** The notes a finger slides over: white keys, or black ones from black to black. Instruments without keys slide through every note. */
function slide(from: number, to: number, keys: boolean): number[] {
  const dir = Math.sign(to - from), black = BLACK.has(from % 12) && BLACK.has(to % 12), out: number[] = [];
  for (let p = from + dir; p !== to && dir; p += dir) if (!keys || BLACK.has(p % 12) === black) out.push(p);
  return out;
}

export function perform(s: Score): Performance {
  const st = measureStarts(s), order = playOrder(s);
  const measures: { m: number; t: number }[] = [];
  const segs: { from: number; to: number; at: number }[] = [];
  let t = 0;
  for (const m of order) {
    measures.push({ m, t });
    const last = segs[segs.length - 1];
    if (last && last.to === st[m]) last.to = st[m + 1]; else segs.push({ from: st[m], to: st[m + 1], at: t });
    t += measureLen(at(s.times, m));
  }
  const length = t;

  const ties = findTies(s.events), loud = loudness(s);
  const byStart = new Map(s.events.map((e) => [e.v + '/' + e.start, e]));
  const held = (e: Ev, p: number): number => {
    let x = e, stop = endOf(e);
    while (ties.out.has(noteKey(x.id, p))) { x = byStart.get(x.v + '/' + endOf(x))!; stop = endOf(x); }
    return stop;
  };
  const strikes: Strike[] = [], staves = layout(s);
  const marksOf = (m: number) => at(s.keys, m).fifths;
  const late = rolls(s), turns = new Map<string, number>();
  for (const e of s.events) if (e.marks?.includes('shake')) { const to = shakeMate(s, s.events, e); if (to) { turns.set(e.id, 0); turns.set(to.id, 1); } }
  const slides = placedLines(s).filter((l) => l.kind === 'gliss' && !staves[l.staff].inst.kit);
  for (const g of segs) for (const e of s.events) {
    if (e.start >= g.to || endOf(e) <= g.from || e.start < g.from) continue;
    let m = 0; while (m < s.measures - 1 && st[m + 1] <= e.start) m++;
    for (const n of e.notes) {
      if (ties.into.has(noteKey(e.id, n.p))) continue;
      const stop = Math.min(held(e, n.p), g.to), staff = staffOf(e.v), turn = turns.get(e.id);
      for (const h of strikesFor(e, n.p, turn === undefined ? stop - e.start : e.dur * 2, loud(staff, e.start), marksOf(m), staves[staff].inst.kit, late.get(noteKey(e.id, n.p)), turn))
        strikes.push({ t: Math.round(g.at + e.start - g.from + h.t), d: Math.max(1, Math.round(h.d)), p: staves[staff].inst.kit ? pieceOf(staves[staff].inst.kit, h.p).p : h.p, vel: h.vel, staff });
    }
  }
  for (const g of segs) for (const l of slides) {
    const a = l.from, b = l.to; if (a.start < g.from || a.start >= g.to) continue;
    const over = slide(a.notes[a.notes.length - 1].p, b.notes[b.notes.length - 1].p, /Keyboards|Tuned/.test(staves[l.staff].inst.family) || staves[l.staff].inst.id === 'harp'), step = Math.min(45, (a.dur * 0.7) / Math.max(1, over.length)), end = endOf(a);
    over.forEach((p, i) => strikes.push({ t: Math.round(g.at + end - g.from - (over.length - i) * step), d: Math.max(10, Math.round(step)), p, vel: Math.round(loud(l.staff, a.start) * 0.85), staff: l.staff }));
  }
  strikes.sort((a, b) => a.t - b.t || a.p - b.p);

  const written = tempoCurve(s, st), tempo: { t: number; bpm: number }[] = [];
  for (const g of segs) {
    let now = written[0].bpm;
    for (const c of written) if (c.t <= g.from) now = c.bpm;
    tempo.push({ t: g.at, bpm: now });
    for (const c of written) if (c.t > g.from && c.t < g.to) tempo.push({ t: g.at + c.t - g.from, bpm: c.bpm });
  }
  const clean = tempo.filter((x, i) => i === 0 || Math.abs(x.bpm - tempo[i - 1].bpm) > 1e-6);
  const secs = [0];
  for (let i = 1; i < clean.length; i++) secs.push(secs[i - 1] + ((clean[i].t - clean[i - 1].t) / PPQ) * (60 / clean[i - 1].bpm));
  const pedals = segs.flatMap((g) => placedLines(s).filter((l) => l.kind === 'pedal' && l.start < g.to && l.end > g.from)
    .map((l) => ({ part: layout(s)[l.staff].pi, a: g.at + Math.max(l.start, g.from) - g.from, b: g.at + Math.min(l.end, g.to) - g.from }))).sort((a, b) => a.a - b.a);
  const seg = (x: number) => { let r = segs[0]; for (const g of segs) if (g.at <= x) r = g; return r; };
  return {
    strikes, tempo: clean, pedals, measures, length,
    toSec: (x) => { let i = clean.length - 1; while (i > 0 && clean[i].t > x) i--; return secs[i] + ((x - clean[i].t) / PPQ) * (60 / clean[i].bpm); },
    toTick: (sec) => { let i = clean.length - 1; while (i > 0 && secs[i] > sec) i--; return clean[i].t + (((sec - secs[i]) * clean[i].bpm) / 60) * PPQ; },
    written: (x) => { const g = seg(Math.min(x, length)); return g ? g.from + Math.min(x, length) - g.at : 0; },
    performed: (tick) => { const g = segs.find((q) => tick >= q.from && tick < q.to); return g ? g.at + tick - g.from : 0; },
  };
}
