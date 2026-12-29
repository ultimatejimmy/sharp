// Guitar tablature: chooses a string and fret for every note, keeping the hand still where it can.
import { endOf, layout, noteKey, staffOf, stringsOf, type Ev, type Score } from './model';

export interface Place { string: number; fret: number } // string 0 is the top line
export const FRETS = 22;
interface Way { at: Place[]; pos: number; cost: number }
interface Path { cost: number; pos: number; back: Path | null; ids: string[]; at: Place[]; ring: { string: number; until: number }[] }

/** Every way to hold these pitches at once, one string each. */
function ways(ps: { p: number; str?: number }[], open: number[]): Way[] {
  const out: Way[] = [];
  const go = (i: number, used: number, at: Place[]) => {
    if (i === ps.length) {
      const f = at.filter((x) => x.fret > 0).map((x) => x.fret), lo = f.length ? Math.min(...f) : 0, hi = f.length ? Math.max(...f) : 0;
      const span = hi - lo;
      out.push({ at: [...at], pos: lo, cost: Math.max(0, span - 3) * 3 + span * 0.3 + hi * 0.12 });
      return;
    }
    let any = false;
    const { p, str } = ps[i], fixed = str !== undefined && p - open[str] >= 0 && p - open[str] <= FRETS;
    for (let s = 0; s < open.length; s++) {
      const fret = p - open[s];
      if (used & (1 << s) || fret < 0 || fret > FRETS || (fixed && s !== str)) continue;
      any = true; at.push({ string: s, fret }); go(i + 1, used | (1 << s), at); at.pop();
    }
    if (!any) { at.push({ string: -1, fret: -1 }); go(i + 1, used, at); at.pop(); } // out of reach
  };
  go(0, 0, []);
  // Reaching more notes always beats a comfortable hand.
  for (const w of out) w.cost += w.at.filter((x) => x.string < 0).length * 60;
  return out.sort((a, b) => a.cost - b.cost).slice(0, 40);
}

let last: { events: Ev[]; parts: Score['parts']; out: Map<string, Place> } | null = null;
/** Where each note is played, by note key, for every part that shows tab. Notes out of reach have string -1. */
export function fingering(s: Score): Map<string, Place> {
  if (last && last.events === s.events && last.parts === s.parts) return last.out;
  const out = new Map<string, Place>();
  for (const st of layout(s)) {
    const open = stringsOf(st.part); if (!st.part.tab || !open || st.k) continue;
    const at = new Map<number, Ev[]>();
    for (const e of s.events) if (staffOf(e.v) === st.i) at.set(e.start, [...(at.get(e.start) ?? []), e]);
    let beam: Path[] = [{ cost: 0, pos: 0, back: null, ids: [], at: [], ring: [] }];
    for (const [t, evs] of [...at].sort((a, b) => a[0] - b[0])) {
      const ns = evs.flatMap((e) => e.notes.map((n) => ({ p: n.p, str: n.str, id: noteKey(e.id, n.p), until: endOf(e) }))).sort((a, b) => b.p - a.p);
      const all = ways(ns, open), next: Path[] = [];
      for (const b of beam) {
        const ring = b.ring.filter((r) => r.until > t);
        for (const w of all) {
          const cut = w.at.filter((x) => ring.some((r) => r.string === x.string)).length; // would silence a held note
          const move = w.pos && b.pos ? Math.abs(w.pos - b.pos) : 0;
          next.push({ cost: b.cost + w.cost + move * 0.45 + cut * 5, pos: w.pos || b.pos, back: b, ids: ns.map((n) => n.id), at: w.at, ring: [...ring.filter((r) => !w.at.some((x) => x.string === r.string)), ...w.at.map((x, i) => ({ string: x.string, until: ns[i].until }))] });
        }
      }
      beam = next.sort((a, b) => a.cost - b.cost).slice(0, 10);
    }
    for (let p: Path | null = beam[0]; p; p = p.back) p.ids.forEach((id, i) => out.set(id, p!.at[i]));
  }
  last = { events: s.events, parts: s.parts, out };
  return out;
}
