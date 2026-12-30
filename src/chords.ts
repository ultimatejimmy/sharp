// Chord symbols: reading what someone typed, naming what is played, and moving them for instruments that read in another key.
// They are kept in plain letters, like Bbm7/Db, and get their real flat and sharp signs only on the page.
import { endOf, type Ev } from './model';

const LOF = ['F', 'C', 'G', 'D', 'A', 'E', 'B']; // line of fifths; C = 0
const mod = (a: number, b: number) => ((a % b) + b) % b;
const lofOf = (name: string) => LOF.indexOf(name[0]) - 1 + 7 * ((name.match(/#/g)?.length ?? 0) - (name.slice(1).match(/b/g)?.length ?? 0));
const nameOf = (l: number) => { const alter = Math.floor((l + 1) / 7); return LOF[mod(l + 1, 7)] + (alter > 0 ? '#'.repeat(alter) : 'b'.repeat(-alter)); };
const pcOf = (l: number) => mod(l * 7, 12);

const ROOT = /^([A-Ga-g])(##|bb|[#b♯♭x]?)/;
interface Parts { root: string; kind: string; bass: string }
const split = (text: string): Parts => { const m = text.match(/^([A-G](?:##|bb|#|b)?)(.*?)(?:\/([A-G](?:##|bb|#|b)?))?$/)!; return { root: m[1], kind: m[2], bass: m[3] ?? '' }; };
export const NONE = 'N.C.';

/** What was typed, tidied up, or null when it isn't a chord. */
export function parseChord(typed: string): string | null {
  const t = typed.trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, '');
  if (/^n\.?c\.?$/i.test(t)) return NONE;
  // A lone "bb" is B flat, and "bbb" is B double flat. But "bbm" is B flat minor.
  const m = t.match(ROOT); if (!m) return null;
  const root = m[1].toUpperCase() + m[2].replace('x', '##'), rest = t.slice(m[0].length), slash = rest.match(/^(.*)\/([A-Ga-g])(##|bb|#|b)?$/);
  let kind = slash ? slash[1] : rest;
  if (!/^[\w#+\-°øΔ△(),/]{0,16}$/.test(kind)) return null;
  kind = kind.replace(/^(major|maj|Maj|MAJ|M|Δ|△)(?=7|9|11|13)/, 'maj').replace(/^(Δ|△)$/, 'maj7').replace(/^(major|maj|Maj|M)$/, '').replace(/^(minor|min|Min|mi|-)(?!x)/, 'm')
    .replace(/^ø7?$/, 'm7b5').replace(/^(°|o)(7?)$/, 'dim$2').replace(/^\+/, 'aug').replace(/^m\(?(maj|Maj|M|Δ)7\)?$/, 'm(maj7)').replace(/^sus$/, 'sus4').replace(/^7sus$/, '7sus4');
  // The rest has to look like part of a chord, so that ordinary words are turned down.
  if (!/^(m|maj|dim|aug|sus|add|omit|no|alt|[#b+\-]?\d+|[(),/])*$/.test(kind)) return null;
  return root + kind + (slash ? '/' + slash[2].toUpperCase() + (slash[3] ?? '') : '');
}
/** The way it looks on the page. */
export function showChord(text: string): string {
  if (text === NONE) return text;
  const { root, kind, bass } = split(text), sign = (x: string) => x[0] + x.slice(1).replace(/#/g, '♯').replace(/b/g, '♭');
  return sign(root) + kind.replace(/#(?=\d)/g, '♯').replace(/b(?=\d)/g, '♭') + (bass && '/' + sign(bass));
}
/** Moved along the line of fifths, so C to D is 2 and back again is -2. */
export function moveChord(text: string, by: number): string {
  if (!by || text === NONE) return text;
  const { root, kind, bass } = split(text), to = lofOf(root) + by, fix = to > 10 ? -12 : to < -8 ? 12 : 0;
  return nameOf(to + fix) + kind + (bass && '/' + nameOf(lofOf(bass) + by + fix));
}

// ------------------------------------------------------------------ naming ---

/** Semitones above the root, and how far from ordinary the chord is. */
const SHAPES: [string, number[], number][] = [
  ['', [0, 4, 7], 0], ['m', [0, 3, 7], 0], ['7', [0, 4, 7, 10], 1], ['maj7', [0, 4, 7, 11], 1], ['m7', [0, 3, 7, 10], 1], ['dim', [0, 3, 6], 1.5], ['aug', [0, 4, 8], 2.5], ['sus4', [0, 5, 7], 2], ['sus2', [0, 2, 7], 2.2],
  ['6', [0, 4, 7, 9], 2.5], ['m6', [0, 3, 7, 9], 2.8], ['add9', [0, 2, 4, 7], 2], ['m(add9)', [0, 2, 3, 7], 2], ['m7b5', [0, 3, 6, 10], 1.8], ['dim7', [0, 3, 6, 9], 1.8], ['m(maj7)', [0, 3, 7, 11], 3], ['7sus4', [0, 5, 7, 10], 2.5],
  ['9', [0, 2, 4, 7, 10], 2.5], ['maj9', [0, 2, 4, 7, 11], 2.5], ['m9', [0, 2, 3, 7, 10], 2.5], ['5', [0, 7], 1],
];
/** How many fifths each interval lies from the root, so that E in C major is an E and not an F flat. */
const STEPS: Record<number, number> = { 0: 0, 1: -5, 2: 2, 3: -3, 4: 4, 5: -1, 6: -6, 7: 1, 8: 8, 9: 3, 10: -2, 11: 5 };

/** The likeliest names for these notes, best first. */
export function nameChord(pitches: number[], fifths: number): string[] {
  const set = new Set(pitches.map((p) => mod(p, 12))); if (set.size < 2) return [];
  const low = mod(Math.min(...pitches), 12), found: [number, string][] = [];
  for (let root = 0; root < 12; root++) for (const [kind, tones, odd] of SHAPES) {
    if (!set.has(root)) continue;
    const own = new Set(tones.map((t) => (root + t) % 12)), extra = [...set].filter((p) => !own.has(p)).length;
    const missing = tones.reduce((n, t) => n + (set.has((root + t) % 12) ? 0 : t === 7 && kind !== '5' ? 3 : 12), 0), up = mod(low - root, 12);
    const cost = extra * 10 + missing + odd + (up === 0 ? 0 : own.has(low) ? 3 : 7); if (cost > 21) continue;
    // Minor chords lean to the sharp side (C sharp minor), major ones to the flat side (A flat).
    const from = /^(m(?!aj)|dim)/.test(kind) ? fifths - 3 : fifths - 5; let l = from; while (pcOf(l) !== root) l++;
    const s = [...own].includes(low) || up === 0 ? STEPS[kind === 'aug' || up !== 8 ? up : 8] : [0, 12, -12].map((x) => x + STEPS[up]).reduce((a, b) => (Math.abs(l + b - fifths) < Math.abs(l + a - fifths) ? b : a));
    found.push([cost, nameOf(l) + kind + (up ? '/' + nameOf(l + s) : '')]);
  }
  return found.sort((a, b) => a[0] - b[0]).slice(0, 3).filter(([c], _, all) => c < all[0][0] + 9).map((x) => x[1]);
}
/** The notes that make the chord at a moment: what sounds then, and what soon follows when a chord is played one note at a time. */
export function notesAround(events: Ev[], t: number, reach: number[]): number[] {
  let out: number[] = [];
  for (const to of [t + 1, ...reach]) {
    out = events.filter((e) => e.start < to && endOf(e) > t).flatMap((e) => e.notes.map((n) => n.p));
    if (new Set(out.map((p) => p % 12)).size > 2) break;
  }
  return out;
}

// ---------------------------------------------------------------- MusicXML ---

const KINDS: [string, string][] = [
  ['', 'major'], ['m', 'minor'], ['7', 'dominant'], ['maj7', 'major-seventh'], ['m7', 'minor-seventh'], ['dim', 'diminished'], ['aug', 'augmented'], ['sus4', 'suspended-fourth'], ['sus2', 'suspended-second'], ['6', 'major-sixth'], ['m6', 'minor-sixth'],
  ['m7b5', 'half-diminished'], ['dim7', 'diminished-seventh'], ['m(maj7)', 'major-minor'], ['aug7', 'augmented-seventh'], ['9', 'dominant-ninth'], ['maj9', 'major-ninth'], ['m9', 'minor-ninth'], ['11', 'dominant-11th'], ['maj11', 'major-11th'], ['m11', 'minor-11th'],
  ['13', 'dominant-13th'], ['maj13', 'major-13th'], ['m13', 'minor-13th'], ['5', 'power'],
];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export function chordXml(text: string, offset: number, staff: number): string {
  const tail = `${offset ? `<offset>${offset}</offset>` : ''}<staff>${staff}</staff></harmony>`;
  if (text === NONE) return `<harmony><root><root-step text="">C</root-step></root><kind text="N.C.">none</kind>${tail}`;
  const { root, kind, bass } = split(text), of = (tag: string, n: string) => { const a = Math.floor((lofOf(n) + 1) / 7); return `<${tag}><${tag}-step>${n[0]}</${tag}-step>${a ? `<${tag}-alter>${a}</${tag}-alter>` : ''}</${tag}>`; };
  // A chord with no name of its own is its base with something added.
  const own = KINDS.find(([k]) => k === kind), add = own ? null : kind.match(/^(.*?)\(?(add|#|b)(\d+)\)?$/), base = own ?? (add && KINDS.find(([k]) => k === add[1]));
  const degree = !own && add && base ? `<degree><degree-value>${add[3]}</degree-value><degree-alter>${add[2] === '#' ? 1 : add[2] === 'b' ? -1 : 0}</degree-alter><degree-type>${add[2] !== 'add' && /^5$/.test(add[3]) ? 'alter' : 'add'}</degree-type></degree>` : '';
  return `<harmony>${of('root', root)}<kind text="${esc(kind)}">${base ? base[1] : 'other'}</kind>${bass ? of('bass', bass) : ''}${degree}${tail}`;
}
/** root and bass as MusicXML gives them: a letter and how far it is raised. */
export function chordFrom(x: { root: string; alter: number; kind: string; text?: string; bass?: string; bassAlter?: number; degrees?: { value: number; alter: number; type: string }[] }): string | null {
  if (x.kind === 'none') return NONE;
  const note = (s: string, a = 0) => s + (a > 0 ? '#'.repeat(a) : 'b'.repeat(-a)), end = x.bass ? '/' + note(x.bass, x.bassAlter) : '';
  const base = KINDS.find(([, k]) => k === x.kind)?.[0];
  const more = (x.degrees ?? []).filter((d) => d.type !== 'subtract').map((d) => (d.alter ? (d.alter > 0 ? '#' : 'b') : 'add') + d.value).join('');
  if (base !== undefined) return parseChord(note(x.root, x.alter) + base + (more && base.startsWith('m') && !base.startsWith('maj') && more.startsWith('add') ? `(${more})` : more) + end);
  return parseChord(note(x.root, x.alter) + (x.text ?? '') + end) ?? parseChord(note(x.root, x.alter) + end);
}
