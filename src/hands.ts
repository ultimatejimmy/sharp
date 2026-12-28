// Works out which hand played what. A fixed cut at middle C fails as soon as a
// left-hand arpeggio climbs or a melody dips, so this follows each hand instead:
// hands stay near where they were, span about an octave, and rarely cross.
export interface Struck { p: number; on: number; off: number }
export interface Moment { notes: Struck[] }

interface Hand { at: number; used: boolean; held: Struck[] }
interface Path { cost: number; hands: [Hand, Hand]; left: number[] } // left[i] = how many of the lowest notes the left hand takes

const REACH = 12;

/** Returns the notes that belong to the left hand. */
export function leftHand(moments: Moment[]): Set<Struck> {
  const sorted = moments.map((m) => [...m.notes].sort((a, b) => a.p - b.p));
  let beam: Path[] = [{ cost: 0, hands: [{ at: 50, used: false, held: [] }, { at: 70, used: false, held: [] }], left: [] }];
  for (const notes of sorted) {
    if (!notes.length) { beam.forEach((b) => b.left.push(0)); continue; }
    const now = Math.min(...notes.map((n) => n.on));
    const next: Path[] = [];
    for (const b of beam) for (let k = 0; k <= notes.length; k++) {
      let cost = b.cost;
      const parts = [notes.slice(0, k), notes.slice(k)];
      const hands = b.hands.map((h, i): Hand => {
        const mine = parts[i], held = h.held.filter((n) => n.off > now + 0.05);
        if (!mine.length) {
          // A hand that has been playing rarely drops out while there are notes to share.
          if (h.used && !held.length && notes.length > 1) cost += 0.45;
          return { ...h, held };
        }
        const mean = mine.reduce((a, n) => a + n.p, 0) / mine.length;
        if (!h.used) cost += 1.2; // do not bring in a second hand for one stray note
        // Judge by the furthest stretch: an average hides one note that is out of reach.
        cost += (h.used ? 0.1 : 0.04) * Math.max(...mine.map((n) => Math.abs(n.p - h.at)));
        // Absolute pitch matters until a hand has settled; after that, barely.
        for (const n of mine) cost += (h.used ? 0.012 : 0.05) * (i ? Math.max(0, 57 - n.p) : Math.max(0, n.p - 62));
        const all = [...held, ...mine].map((n) => n.p);
        cost += 0.8 * Math.max(0, Math.max(...all) - Math.min(...all) - REACH);
        // Drift towards the new place rather than jump, so arpeggios keep their centre.
        return { at: h.used ? h.at * 0.4 + mean * 0.6 : mean, used: true, held: [...held, ...mine] };
      }) as [Hand, Hand];
      const top = Math.max(-Infinity, ...hands[0].held.map((n) => n.p)), low = Math.min(Infinity, ...hands[1].held.map((n) => n.p));
      if (top > low) cost += 1.5;
      // With both hands busy, notes far apart are usually one from each.
      if (b.hands[0].used && b.hands[1].used) for (const part of parts) for (let i = 1; i < part.length; i++) cost += 0.06 * Math.max(0, part[i].p - part[i - 1].p - 4);
      next.push({ cost, hands, left: [...b.left, k] });
    }
    beam = next.sort((x, y) => x.cost - y.cost).slice(0, 40);
  }
  return new Set(sorted.flatMap((notes, i) => notes.slice(0, beam[0].left[i])));
}
