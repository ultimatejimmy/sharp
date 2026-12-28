// Given the notes of one measure and where they stand, work out when each one starts.
// Notes in a voice follow each other without gaps, notes above one another start
// together, and every voice should fill the measure. Those three facts settle it.
export interface Slot { x: number; y: number; dur: number; rest: boolean; up: boolean | null; dots: number; tuplet?: number; t: number; voice: number; beams?: unknown[] }
interface State { end: [number, number]; used: [boolean, boolean]; last: number; cost: number; turns: [number, number]; put: { v: number; t: number }[][] }
interface Result { cost: number; put: { v: number; t: number }[][]; end: [number, number]; used: [boolean, boolean]; columns: Slot[][] }

const NEAR = 2; // ticks
function columnsOf(items: Slot[], sp: number): Slot[][] {
  const out: Slot[][] = [];
  const steps = items.slice(1).map((c, i) => c.x - items[i].x).filter((d) => d > sp * 1.45).sort((a, b) => a - b), usual = steps[steps.length >> 1] ?? sp * 4;
  for (const c of items) {
    const q = out.at(-1), d = q ? c.x - q[0].x : Infinity;
    // A second voice is nudged sideways when its note would touch the first one's.
    const nudged = q && q.length === 1 && d < sp * 1.75 && d < usual * 0.6 && c.up !== null && q[0].up !== null && c.up !== q[0].up;
    if (q && (d < sp * 0.6 || nudged)) q.push(c); else out.push([c]);
  }
  for (const q of out) q.sort((a, b) => a.y - b.y);
  return out;
}

function place(items: Slot[], len: number, sp: number, known: [number, number][] | null, loose = false): Result {
  const columns = columnsOf(items, sp);
  let beam: State[] = [{ end: [0, 0], used: [false, false], last: -99, cost: 0, turns: [0, 0], put: [] }];
  for (const col of columns) {
    const anchor = known?.filter(([x]) => Math.abs(x - col[0].x) < sp * 0.75).sort((a, b) => Math.abs(a[0] - col[0].x) - Math.abs(b[0] - col[0].x))[0]?.[1];
    const next: State[] = [];
    for (const s of beam) {
      const ways: number[][] = col.length === 1 ? [[0], [1]] : col.length === 2 ? [[0, 1], [1, 0]] : [[0, 1, ...col.slice(2).map(() => -1)]];
      for (const way of ways) {
        const ts = new Set<number>(way.filter((v) => v >= 0).map((v) => s.end[v])); if (anchor !== undefined) ts.add(anchor);
        // Some apps hide the rests of a second voice, so it may start after an unseen gap.
        if (loose && s.last >= 0 && col.length === 1) for (const k of [1, 2, 3, 4]) ts.add(s.last + k * Math.min(240, col[0].dur));
        for (const t of ts) {
          let cost = s.cost + way.filter((v) => v < 0).length * 5;
          if (t <= s.last + NEAR) cost += 6;
          if (anchor !== undefined && Math.abs(t - anchor) > NEAR) cost += 3;
          const end: [number, number] = [...s.end], used: [boolean, boolean] = [...s.used], turns: [number, number] = [...s.turns];
          way.forEach((v, i) => {
            if (v < 0) return;
            if (end[v] > t + NEAR) cost += 4; else if (end[v] < t - NEAR) cost += (used[v] ? 1 : 0.6) + (loose && t % Math.min(240, col[i].dur) > NEAR ? 0.4 : 0);
            // Sounding on in the other voice is fine; having fallen silent unnoticed is not.
            end[v] = t + col[i].dur; used[v] = true;
            if (col[i].up !== null) { if (col[i].up !== (v === 0)) turns[v]++; } else if (col[i].rest && col.length === 1) turns[v] += v ? 0.2 : 0;
          });
          if (way.length === 2 && way[0] === 1) cost += 0.8; // the higher one is nearly always the first voice
          next.push({ end, used, last: t, cost, turns, put: [...s.put, way.map((v) => ({ v, t }))] });
        }
      }
    }
    beam = next.sort((a, b) => a.cost + (a.used[1] ? 0.5 : 0) + (a.used[0] && a.used[1] ? (a.turns[0] + a.turns[1]) * 0.3 : 0) - b.cost - (b.used[1] ? 0.5 : 0) - (b.used[0] && b.used[1] ? (b.turns[0] + b.turns[1]) * 0.3 : 0)).slice(0, 120);
  }
  const done = beam.map((s): Result => {
    let cost = s.cost;
    for (const v of [0, 1]) if (s.used[v] && Math.abs(s.end[v] - len) > NEAR) cost += s.end[v] > len ? 4 : 2;
    if (s.used[1]) cost += s.used[0] ? 0.4 + (s.turns[0] + s.turns[1]) * 0.3 : 1;
    return { cost, put: s.put, end: s.end, used: s.used, columns };
  });
  return done.sort((a, b) => a.cost - b.cost)[0] ?? { cost: 0, put: [], end: [0, 0], used: [false, false], columns };
}
const filled = (r: Result, len: number) => [0, 1].every((v) => !r.used[v] || Math.abs(r.end[v] - len) <= NEAR);

/** Sets t and voice on every slot. len is how long the measure turned out to be. */
export function solve(staves: Slot[][], full: number, sp: number, maybePickup: boolean): { len: number; sure: boolean; lost: number } {
  const live = staves.map((l) => {
    const whole = l.filter((c) => c.rest && c.dur >= 1920);
    for (const c of whole) { c.t = 0; c.voice = 0; }
    // A whole rest means "nothing here", however long the measure is.
    const rest = l.filter((c) => !whole.includes(c));
    return full > 1920 && rest.length && whole.length && !rest.some((c) => rest.some((q) => q !== c && Math.abs(q.x - c.x) < sp * 0.6)) && rest.reduce((a, c) => a + c.dur, 0) + 1920 === full ? l : rest;
  }).map((l) => [...l].sort((a, b) => a.x - b.x));
  const all = live.filter((l) => l.length);
  if (!all.length) return { len: full, sure: true, lost: 0 };

  const attempt = (len: number, loose = false) => {
    let known: [number, number][] = [];
    const first = all.map((l) => place(l, len, sp, null)), good = first.map((r) => filled(r, len) && r.cost < 3.5);
    first.forEach((r, i) => { if (good[i]) r.put.forEach((p, k) => known.push([r.columns[k][0].x, p[0].t])); });
    known.sort((a, b) => a[0] - b[0]);
    // Staves that did not add up alone are read again against the ones that did.
    const again = first.map((r, i) => (good[i] || !known.length ? r : place(all[i], len, sp, known)));
    if (loose) again.forEach((r, i) => { if (!good[i] && !filled(r, len)) { const q = place(all[i], len, sp, known, true); if (q.cost < r.cost) again[i] = q; } });
    let clash = 0;
    again.forEach((r, i) => r.put.forEach((p, k) => { if (good[i] && known.some(([x, t]) => Math.abs(x - r.columns[k][0].x) < sp * 0.35 && Math.abs(t - p[0].t) > NEAR)) clash++; }));
    return { res: again, good, cost: again.reduce((a, r) => a + r.cost, 0) + clash * 2, sure: !loose && again.every((r) => filled(r, len) && r.cost < 3.5) && !clash };
  };
  let len = full, best = attempt(full), guessed = false;
  if (!best.sure) {
    // Perhaps unmarked triplets: beamed threes that would fit if they were.
    const saved = all.map((l) => l.map((c) => [c.dur, c.tuplet] as const));
    const threes = all.map((l) => { const by = new Map<unknown, Slot[]>(); for (const c of l) if (c.beams?.length && !c.tuplet) by.set(c.beams[0], [...(by.get(c.beams[0]) ?? []), c]); return [...by.values()].filter((g) => g.length % 3 === 0 && g.every((c) => c.dur === g[0].dur)); });
    if (threes.some((g) => g.length)) {
      threes.forEach((gs, i) => { if (!filled(best.res[i], full)) for (const g of gs) for (const c of g) { c.dur = (c.dur * 2) / 3; c.tuplet = 3; } });
      const q = attempt(full); if (q.sure) { best = q; guessed = true; } else all.forEach((l, i) => l.forEach((c, k) => { [c.dur, c.tuplet] = saved[i][k]; }));
    }
  }
  if (!best.sure && !best.good.some((g) => g)) {
    // Perhaps the measure really is a different length: every staff must agree on it.
    const sums = [...new Set(all.map((l) => Math.round(l.reduce((a, c) => a + c.dur, 0))))], alone = all.map((l) => columnsOf(l, sp).every((c) => c.length === 1));
    const cands = [...new Set([...sums, ...best.res.flatMap((r) => r.end.filter((_, v) => r.used[v]).map(Math.round))])].filter((n) => n > 0 && n !== full && n % 30 === 0);
    if (all.length > 1 || maybePickup || alone[0]) for (const n of cands) { const q = attempt(n); if (q.sure && q.good.every((g) => g) && (all.length > 1 || maybePickup) && q.cost < best.cost) { best = q; len = n; } }
  }
  if (!best.sure && len === full) { const q = attempt(full, true); if (q.cost < best.cost) best = q; }
  let lost = 0;
  best.res.forEach((r) => r.put.forEach((p, k) => p.forEach(({ v, t }, i) => { const c = r.columns[k][i] as Slot & { heads?: unknown[] }; c.voice = v; c.t = t; if (v < 0) lost += c.heads?.length ?? 0; })));
  return { len, sure: best.sure && !guessed, lost };
}
