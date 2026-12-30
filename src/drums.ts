// Drums: which sound sits where on the staff, and how a keyboard plays them.
//
// A drum note is stored like any other, but its pitch only says which drum it
// is, in the numbers General MIDI uses. Everything else follows from the kit.

/** at: the line or space it is written on, named as if in treble clef. head: '' for an ordinary note, X, CX (an X in a circle), DI (diamond), TU (triangle). */
export interface Piece { p: number; name: string; at: string; head: Shape }
export type Shape = '' | 'X' | 'CX' | 'DI' | 'TU';
/** pads: the order of the on-screen pads. ten: MIDI files keep these on channel 10. */
export interface Kit { pieces: Piece[]; pads: number[]; ten: boolean }

const piece = (p: number, name: string, at: string, head: Shape = ''): Piece => ({ p, name, at, head });
const PIECES: Piece[] = [
  piece(36, 'Kick', 'F4'), piece(38, 'Snare', 'C5'), piece(37, 'Side stick', 'C5', 'X'),
  piece(44, 'Pedal hi-hat', 'D4', 'X'), piece(42, 'Closed hi-hat', 'G5', 'X'), piece(46, 'Open hi-hat', 'G5', 'CX'),
  piece(51, 'Ride', 'F5', 'X'), piece(53, 'Ride bell', 'F5', 'DI'),
  piece(49, 'Crash', 'A5', 'X'), piece(57, 'Crash 2', 'B5', 'X'), piece(55, 'Splash', 'A5', 'DI'), piece(52, 'China', 'B5', 'CX'),
  piece(50, 'Highest tom', 'F5'), piece(48, 'High tom', 'E5'), piece(47, 'Mid tom', 'D5'), piece(45, 'Low tom', 'B4'), piece(43, 'Floor tom', 'A4'), piece(41, 'Low floor tom', 'G4'),
  piece(81, 'Triangle', 'A5', 'TU'), piece(80, 'Muted triangle', 'G5', 'TU'), piece(54, 'Tambourine', 'B4', 'TU'), piece(56, 'Cowbell', 'E5', 'TU'),
  piece(82, 'Shaker', 'B4', 'X'), piece(70, 'Maracas', 'A4', 'X'), piece(69, 'Cabasa', 'G4', 'X'), piece(39, 'Hand clap', 'D5', 'X'), piece(75, 'Claves', 'E5', 'X'), piece(73, 'Guiro', 'F4', 'X'), piece(58, 'Vibraslap', 'E4', 'X'),
  piece(83, 'Sleigh bells', 'G5', 'DI'), piece(84, 'Bell tree', 'B5', 'DI'), piece(76, 'High wood block', 'A4', 'TU'), piece(77, 'Low wood block', 'F4', 'TU'), piece(85, 'Castanets', 'E4', 'TU'),
  piece(60, 'High bongo', 'E5', 'DI'), piece(61, 'Low bongo', 'D5', 'DI'), piece(62, 'Muted conga', 'C5', 'DI'), piece(63, 'High conga', 'B4', 'DI'), piece(64, 'Low conga', 'A4', 'DI'), piece(65, 'High timbale', 'G4', 'DI'), piece(66, 'Low timbale', 'F4', 'DI'),
  piece(67, 'High agogo', 'D5', 'TU'), piece(68, 'Low agogo', 'C5', 'TU'), piece(71, 'Whistle', 'B5', 'TU'), piece(78, 'Cuica', 'E4', 'DI'),
];
/** Sounds of other kits that are close enough to one of these to be written the same. */
const SAME: Record<number, number> = { 35: 36, 40: 38, 59: 51, 72: 71, 74: 73, 79: 78, 86: 41, 87: 41, 27: 37, 28: 37, 29: 37, 30: 37, 31: 37, 32: 37, 33: 37, 34: 37 };
const SET = [49, 57, 55, 52, 51, 53, 46, 42, 48, 47, 45, 43, 38, 37, 44, 36];
const HAND = [81, 80, 54, 82, 70, 69, 39, 56, 76, 77, 75, 85, 83, 84, 73, 58, 60, 61, 62, 63, 64, 65, 66, 67, 68, 71, 78];
export const DRUMSET: Kit = { pieces: PIECES, pads: [...SET, 50, 41, ...HAND], ten: true };
export const PERCUSSION: Kit = { pieces: PIECES, pads: [...HAND, 50, 41, ...SET], ten: true };
/** These have no numbers of their own in General MIDI, where a taiko is an instrument with a pitch: higher is smaller. */
export const TAIKO: Kit = { pieces: [piece(36, 'Large taiko', 'F4'), piece(48, 'Middle taiko', 'A4'), piece(60, 'Small taiko', 'D5'), piece(67, 'Muted hit', 'F5'), piece(72, 'Rim', 'D5', 'X')], pads: [36, 48, 60, 67, 72], ten: false };

const maps = new WeakMap<Kit, Map<number, Piece>>();
/** The drum a pitch stands for. Pitches that are no drum, such as those of a melody moved here, become the nearest one. */
export function pieceOf(kit: Kit, p: number): Piece {
  let m = maps.get(kit); if (!m) maps.set(kit, (m = new Map(kit.pieces.map((x) => [x.p, x]))));
  const known = m.get(p) ?? (kit.ten ? m.get(SAME[p]) : undefined);
  if (known) return known;
  const near = kit.pieces.reduce((a, b) => (Math.abs(b.p - p) < Math.abs(a.p - p) ? b : a)); m.set(p, near); return near;
}
/** The drum for a place on the staff, with this head if there is one like that. */
export function pieceAt(kit: Kit, at: string, head: Shape): Piece {
  const y = (x: string) => +x[1] * 7 + 'CDEFGAB'.indexOf(x[0]), far = (x: Piece) => Math.abs(y(x.at) - y(at)) + (x.head === head ? 0 : (x.head === '') === (head === '') ? 1.5 : 6);
  return kit.pieces.reduce((a, b) => (far(b) < far(a) ? b : a));
}
/**
 * What a key on a keyboard plays. The set repeats every two octaves, so it is under the hands wherever the keyboard starts:
 * middle C is the kick, D the snare and F sharp the hi-hat.
 */
export function fromKey(kit: Kit, p: number): number {
  if (kit === DRUMSET) return pieceOf(kit, 36 + ((((p - 36) % 24) + 24) % 24)).p;
  if (kit === TAIKO) return [36, 72, 36, 72, 48, 48, 72, 60, 72, 60, 72, 67][((p % 12) + 12) % 12];
  return pieceOf(kit, p).p;
}
const orders = new WeakMap<Kit, Piece[]>();
/** The order to step through: up the staff, first the drum set and then everything held in a hand. */
export function inOrder(kit: Kit): Piece[] {
  let l = orders.get(kit); if (l) return l;
  const y = (x: Piece) => (HAND.includes(x.p) && kit.ten ? 100 : 0) + +x.at[1] * 7 + 'CDEFGAB'.indexOf(x.at[0]);
  orders.set(kit, (l = [...kit.pieces].sort((a, b) => y(a) - y(b) || a.p - b.p))); return l;
}
/** The drum after this one, or before it. At the end there is nothing further. */
export const nextPiece = (kit: Kit, p: number, by: number): number => { const l = inOrder(kit); return l[Math.min(l.length - 1, Math.max(0, l.indexOf(pieceOf(kit, p)) + by))].p; };
/** Closing the hi-hat silences it. */
export const HATS = new Set([42, 44, 46]);
/** How long a drum may go on sounding, in seconds: a hit is short on paper but nobody stops it. */
export const RING = 5;
