// Shared by the importers: fit notes into two voices per staff, and be honest about
// anything the page cannot show exactly.
import { PPQ, SMALLEST, endOf, measureAt, measureStarts, mergeNotes, type Ev, type Score } from '../model';
import { context, notateMeasure } from '../notate';

/** An event on its way in: it knows its staff, and which voice it would like (0 = first choice). */
export interface Loose extends Omit<Ev, 'v'> { staff: number; rank: number }

/** Give every event a voice. Returns how many notes found no room. */
export function seat(list: Loose[]): { events: Ev[]; lost: number; as: Map<string, string> } {
  const lanes: Ev[][] = Array.from({ length: 2 * (1 + Math.max(1, ...list.map((x) => x.staff))) }, () => []), as = new Map<string, string>();
  let lost = 0;
  const clash = (lane: Ev[], e: { start: number; dur: number }) => {
    // Lanes stay sorted; only the neighbours can touch.
    let lo = 0, hi = lane.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (endOf(lane[mid]) <= e.start) lo = mid + 1; else hi = mid; }
    return { i: lo, hit: lane[lo] && lane[lo].start < e.start + e.dur ? lane[lo] : null };
  };
  for (const x of [...list].sort((a, b) => a.rank - b.rank || a.start - b.start)) {
    const { staff, rank, ...e } = x, want = Math.min(rank, 1);
    const seats = [want, 1 - want].map((l) => staff * 2 + l);
    const free = seats.find((v) => !clash(lanes[v], e).hit);
    if (free !== undefined) { lanes[free].splice(clash(lanes[free], e).i, 0, { ...e, v: free }); continue; }
    const same = seats.map((v) => clash(lanes[v], e).hit!).find((h) => h.start === e.start && h.dur === e.dur);
    if (same) { same.lyrics ??= e.lyrics; if (!same.lyrics) delete same.lyrics; same.notes = mergeNotes(same.notes, e.notes); as.set(e.id, same.id); }
    else lost += e.notes.length;
  }
  return { events: lanes.flat().sort((a, b) => a.start - b.start || a.v - b.v), lost, as };
}

/** Even out notes whose rhythm cannot be written exactly. Returns the measures touched. */
export function settle(s: Score): { score: Score; odd: number[] } {
  const st = measureStarts(s), odd = new Set<number>();
  const byM = perMeasure(s.events, st);
  const wrong = new Set<string>(), ctx = context(s);
  for (let m = 0; m < s.measures; m++) {
    const shown = new Map<string, [number, number]>();
    for (const items of notateMeasure(s, m, st[m], byM[m], ctx).voices) for (const it of items) if (it.ev) {
      const a = st[m] + it.start, b = a + it.ticks, r = shown.get(it.ev.id);
      shown.set(it.ev.id, r ? [Math.min(r[0], a), Math.max(r[1], b)] : [a, b]);
    }
    for (const e of byM[m]) {
      const r = shown.get(e.id), a = Math.max(e.start, st[m]), b = Math.min(endOf(e), st[m + 1]);
      if (!r || Math.abs(r[0] - a) > 2 || Math.abs(r[1] - b) > 2) { wrong.add(e.id); odd.add(m); }
    }
  }
  if (!wrong.size) return { score: s, odd: [] };
  const to = (t: number) => Math.round(t / SMALLEST) * SMALLEST;
  const events = s.events.map((e) => {
    if (!wrong.has(e.id)) return e;
    const start = to(e.start), { duplet: _, ...r } = e;
    return { ...r, start, dur: Math.max(SMALLEST, to(endOf(e)) - start) };
  });
  // Rounding must not leave two notes of one voice on top of each other.
  for (const v of new Set(events.map((e) => e.v))) {
    const lane = events.filter((e) => e.v === v).sort((a, b) => a.start - b.start);
    lane.forEach((e, i) => { const n = lane[i + 1]; if (n && endOf(e) > n.start) e.dur = Math.max(1, n.start - e.start); });
  }
  return { score: { ...s, events }, odd: [...odd].sort((a, b) => a - b) };
}

/** What the page shows as one note stays one note, even where Sharp itself would write two tied ones. */
export function keepWhole(s: Score): Score {
  const st = measureStarts(s), byM = perMeasure(s.events, st), ctx = context(s), split = new Set<string>();
  for (let m = 0; m < s.measures; m++) for (const v of notateMeasure(s, m, st[m], byM[m], ctx).voices) for (const it of v)
    if (it.ev && !it.first && !it.tuplet && it.ev.start >= st[m] && endOf(it.ev) <= st[m + 1]) split.add(it.ev.id);
  return split.size ? { ...s, events: s.events.map((e) => (split.has(e.id) ? { ...e, one: e.dur } : e)) } : s;
}

/** Join tied notes into one long note wherever the page looks the same either way. */
export function joinTies(s: Score): Score {
  const st = measureStarts(s), byM = perMeasure(s.events, st), live = new Map(s.events.map((e) => [e.id, e]));
  const next = new Map(s.events.map((e) => [e.v + '/' + e.start, e.id])), gone = new Map<string, string>();
  // The measures on either side matter too: a tie may lead there.
  const looks = (m: number) => JSON.stringify(notateMeasure({ ...s, events: [...new Set([...(byM[m - 1] ?? []), ...byM[m], ...(byM[m + 1] ?? [])])] }, m, st[m], byM[m]).voices.map((v) => v.map((i) => [i.kind, i.start, i.type, i.dots, i.ratio, i.heads.map((h) => [h.p, h.tieFrom, h.tieTo, h.accidental])])));
  for (const { id } of [...s.events]) {
    for (;;) {
      const a = live.get(id); if (!a) break;
      const b = live.get(next.get(a.v + '/' + endOf(a)) ?? '');
      if (!b || b === a || b.marks || b.dyn || b.grace || b.aTempo || b.lyrics || b.text || !a.duplet !== !b.duplet || a.notes.length !== b.notes.length || !a.notes.every((n, i) => n.tie && n.p === b.notes[i].p)) break;
      const one: Ev = { ...a, dur: a.dur + b.dur, notes: a.notes.map(({ tie: _, ...n }, i) => (b.notes[i].tie ? { ...n, tie: true } : n)) };
      const from = measureAt(st, a.start), to = measureAt(st, endOf(b) - 1), old = byM.slice(from, to + 1);
      const ms = old.map((_, i) => from + i), before = ms.map(looks);
      for (const m of ms) byM[m] = byM[m].filter((e) => e.id !== b.id && e.id !== a.id).concat(one).sort((x, y) => x.start - y.start || x.v - y.v);
      if (ms.some((m, i) => looks(m) !== before[i])) { ms.forEach((m, i) => { byM[m] = old[i]; }); break; }
      live.set(id, one); live.delete(b.id); gone.set(b.id, id);
    }
  }
  if (!gone.size) return s;
  const now = (id: string) => gone.get(id) ?? id;
  return { ...s, events: [...live.values()], ...(s.lines ? { lines: s.lines.map((l) => ({ ...l, a: now(l.a), b: now(l.b) })) } : {}) };
}

export function perMeasure(events: Ev[], st: number[]): Ev[][] {
  const out: Ev[][] = st.slice(1).map(() => []);
  for (const e of events) for (let m = measureAt(st, e.start); m < out.length && st[m] < endOf(e); m++) out[m].push(e);
  return out;
}

/** A time signature for a measure of any length. */
export function timeFor(ticks: number): { num: number; den: number } | null {
  for (const den of [4, 8, 16, 32]) { const num = (ticks * den) / (PPQ * 4); if (Number.isInteger(num) && num > 0 && num < 100) return { num, den }; }
  return null;
}
export const list = (ms: number[]) => { const x = ms.slice(0, 8).map((m) => m + 1).join(', '); return `${ms.length === 1 ? 'measure' : 'measures'} ${x}${ms.length > 8 ? ' and others' : ''}`; };
