// Draws the score. Each line of music is its own SVG, cached by content, so an
// edit only redraws the line it is on - that keeps a tablet responsive.
import { VexFlow, Accidental, Articulation, Barline, Beam, ClefNote, Dot, Formatter, GhostNote, GraceNote, GraceNoteGroup, Modifier, NoteSubGroup, Ornament, Renderer, type RenderContext, Stave, StaveConnector, StaveNote, StaveTie, Stroke, Tuplet, Voice, type StemmableNote } from 'vexflow/core';
import { moveChord, showChord } from './chords';
import { sung, verses, type Sung } from './lyrics';
import { fingering, type Place } from './tab';
import { at, beatLen, clefAt, endOf, keyShift, layerOf, layout, measureAt, measureStarts, noteKey, partName, partsOf, placedLines, staffOf, type Tag, stringsOf, type Staff, type Clef, type Dyn, type Ev, type LineKind, type Mark, type Placed, type Score, type VoiceId } from './model';
import { JUMPS } from './export/musicxml';
import { OCTAVES, context, notateMeasure, type Head, type Item, type MeasureView } from './notate';

const DUR: Record<number, string> = { 1920: 'w', 960: 'h', 480: 'q', 240: '8', 120: '16', 60: '32', 30: '64' };
const ARTIC: Partial<Record<Mark, string[]>> = { staccato: ['a.'], staccatissimo: ['av'], tenuto: ['a-'], portato: ['a.', 'a-'], accent: ['a>'], marcato: ['a^'], fermata: ['a@a'] };
const ORN: Partial<Record<Mark, string>> = { trill: 'tr', mordent: 'mordent', lowerMordent: 'mordentInverted', turn: 'turn' };
/** Music-font characters, shared with the buttons. */
export const DYN_GLYPH: Record<Dyn, string> = { ppp: '\uE52A', pp: '\uE52B', p: '\uE520', mp: '\uE52C', mf: '\uE52D', f: '\uE522', ff: '\uE52F', fff: '\uE530', sfz: '\uE539', fp: '\uE534' };
const KEYS: Record<string, string> = { '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F', '0': 'C', '1': 'G', '2': 'D', '3': 'A', '4': 'E', '5': 'B', '6': 'F#', '7': 'C#' };
const STEP: Record<string, number> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const diatonic = (h: { octave: number; step: string }) => h.octave * 7 + STEP[h.step];
/** The middle line of each clef, counted in white keys like diatonic(). */
const MIDDLE: Record<Clef, number> = { treble: 34, bass: 22, alto: 28, percussion: 34 };
/** The little 8 or 15 on the clef of an instrument that sounds away from where it is written. */
const EIGHT: Record<string, string | undefined> = { '-2': '15mb', '-1': '8vb', '1': '8va', '2': '15ma' };
const TAB_GAP = 12; // between the lines of the tab

export interface HeadBox { key: string; id: string; p: number; v: VoiceId; m: number; tick: number; x: number; y: number; el?: Element; chord?: Element; of?: number }
interface MeasureBox { m: number; x0: number; x1: number; points: { t: number; x: number }[] }
interface System {
  /** scale: below 1 when one crowded measure is squeezed to fit. All positions here are before scaling. */
  key: string; el: HTMLElement; overlay: HTMLElement; width: number; height: number; scale: number;
  heads: HeadBox[]; boxes: MeasureBox[]; rows: RowBox[]; traces: Trace[];
  shown?: Set<string>; lit?: Element[]; // the selection as it was last drawn, and the signs it turned blue
  real?: Reach; // measured once drawn, for paper
  finish: (() => void) | null; // set while the line is still a blank placeholder
}
/** For each measure and staff, how many steps the notes, stems and marks go above and below the staff. */
interface Reach { tall: number[][]; deep: number[][] }
/** Where one staff sits on its line: the top line of the notes, and where the staff ends with its tab. */
interface RowBox { y: number; end: number }
/** A stretch of tab line left open for a fret number. */
interface Gap { k: number; string: number; a: number; b: number }
interface Prepared { view: MeasureView; key: string; min: number }
/** Text that needs room beside its note: how far it reaches to each side. row: texts in one row must not touch. */
interface Cue { row: string; t: number; l: number; r: number }
interface Remembered { evs: Ev[]; start: number; num: number; den: number; fifths: number; rests: boolean; sig: string; out: Prepared }

const WORDS = 12.5, CHORD = 15, SAY = 13, FINGER = 10.5, FINGER_GAP = 12; // sizes of the lyrics, the chord symbols, written directions and fingering
const pens = new Map<string, number>(); let pen: CanvasRenderingContext2D | null = null;
/** How wide a text comes out, before anything is drawn. The drawing library counts in points, so this does too. */
function textWidth(t: string, size: number): number {
  const k = size + t; let w = pens.get(k);
  if (w === undefined) { pen ??= document.createElement('canvas').getContext('2d')!; pen.font = `${size}pt Edwin, serif`; if (pens.size > 5000) pens.clear(); pens.set(k, (w = pen.measureText(t).width)); }
  return w;
}
/** The words and chord symbols of one measure. */
function cuesOf(view: MeasureView, chords: { t: number; name: string }[]): Cue[] {
  const out: Cue[] = chords.map((c) => ({ row: 'chord', t: c.t, l: 0, r: textWidth(showChord(c.name), CHORD) + 4 }));
  view.voices.forEach((items, v) => items.forEach((it) => { if (it.kind === 'note' && it.first) it.ev!.lyrics?.forEach((w, n) => {
    if (!w || w === '_') return;
    const half = textWidth(w.replace(/(.)-$/, '$1'), WORDS) / 2; out.push({ row: `${v}.${n}`, t: it.start, l: half - 6, r: half + 6 + (w.endsWith('-') ? 9 : 2) });
  }); }));
  return out.sort((a, b) => a.t - b.t);
}
/** Move notes apart until the texts under and over them have room. Returns how much too little room there was. */
function part(b: Built, cues: Cue[], room: number): number {
  const { list, map } = b.formatter.getTickContexts()!, all = list.map((t) => map[t]), was = all.map((c) => c.getX()), last = all.length - 1;
  const at = new Map<number, number>(); // which column each moment is in
  b.notes.forEach((ns, v) => ns.forEach((n, i) => at.set(b.starts[v][i], all.indexOf(n.getTickContext()))));
  const slots = [...at].sort((p, q) => p[0] - q[0]), mine = cues.map((c) => ({ ...c, i: (slots.findLast(([t]) => t <= c.t) ?? slots[0])[1] }));
  // A chord symbol between two notes hangs on the note before it, and the next note only has to clear what is left.
  const gap = was.map((x, i) => { if (!i) return 0; const p = all[i - 1].getMetrics(), q = all[i].getMetrics(); return Math.min(x - was[i - 1], p.notePx + p.totalRightPx + q.totalLeftPx + 5); });
  const x = [...was], pairs: { i: number; j: number; need: number }[] = [], ends = new Map<string, (typeof mine)[number]>();
  for (const c of mine) { const p = ends.get(c.row); if (p && p.i < c.i) pairs.push({ i: p.i, j: c.i, need: p.r + c.l + 5 }); ends.set(c.row, c); }
  for (const c of mine) if (c.i === 0) x[0] = Math.max(x[0], c.l - 20);
  for (let j = 1; j <= last; j++) { x[j] = Math.max(x[j], x[j - 1] + gap[j]); for (const p of pairs) if (p.j === j) x[j] = Math.max(x[j], x[p.i] + p.need); }
  const m = all[last].getMetrics(), limit = all.map(() => Infinity); limit[last] = Math.max(room - m.notePx - m.totalRightPx - 4, was[last]);
  for (const c of ends.values()) limit[c.i] = Math.min(limit[c.i], room - 2 - c.r); // the library starts its notes 12 in
  const over = Math.max(0, ...x.map((v, i) => v - limit[i]));
  if (over > 0) for (let i = last; i >= 0; i--) {
    x[i] = Math.min(x[i], limit[i], ...(i < last ? [x[i + 1] - gap[i + 1]] : []), ...pairs.filter((p) => p.i === i).map((p) => x[p.j] - p.need));
    x[i] = Math.max(x[i], Math.min(was[0], x[i] + over));
  }
  x.forEach((v, i) => { if (v !== was[i]) all[i].setX(v); });
  return over;
}

/** Space the notes over the room there is. The library can overshoot by half in crowded measures, so pull those back in. */
function spread(b: Built, room: number, cues: Cue[] = []) {
  b.formatter.format(b.voices, room);
  const { list, map } = b.formatter.getTickContexts()!, all = list.map((t) => map[t]), first = all[0].getX(), last = all[all.length - 1];
  const most = room - last.getMetrics().notePx - last.getMetrics().totalRightPx - 4;
  if (all.length > 1 && last.getX() > most && most > first) { const f = (most - first) / (last.getX() - first); for (const c of all) c.setX(first + (c.getX() - first) * f); }
  if (cues.length) part(b, cues, room);
}
/** How far below its easy width a printed line may be squeezed. */
const SQUEEZE = 0.86;
/** Breaks the whole piece into lines that are all about equally full, instead of filling each one and leaving scraps. */
function evenLines(count: number, need: (m: number, first: boolean) => number, room: (m: number) => number): { from: number; to: number }[] {
  const best = [0], prev = [0];
  for (let to = 1; to <= count; to++) {
    best[to] = Infinity;
    for (let from = to - 1, w = 0; from >= 0 && to - from <= 10; from--) {
      w += need(from, false);
      const full = (w - need(from, false) + need(from, true)) / room(from);
      if (full * SQUEEZE > 1 && to - from > 1) break;
      const slack = full > 1 ? (full - 1) / 0.14 : (1 / full - 1) / 0.45;
      const c = best[from] + 0.25 + (to === count && full < 1 ? (full < 0.45 ? 0.6 : 0) : slack * slack);
      if (c < best[to]) { best[to] = c; prev[to] = from; }
    }
  }
  const out: { from: number; to: number }[] = [];
  for (let to = count; to > 0; to = prev[to]) out.unshift({ from: prev[to], to });
  return out;
}
const itemKey = (i: Item) => `${i.kind[0]}${i.start},${i.type},${i.dots},${i.tuplet}${i.ratio?.[0] ?? ''}${i.first ? 'f' : ''}${i.shake ?? ''}${i.first && (i.ev!.marks || i.ev!.dyn || i.ev!.grace || i.ev!.aTempo || i.ev!.lyrics || i.ev!.text || i.ev!.notes.some((n) => n.finger)) ? JSON.stringify([i.ev!.text, i.ev!.notes.map((n) => n.finger), i.ev!.marks, i.ev!.dyn, i.ev!.grace, i.grace, i.ev!.aTempo, i.ev!.lyrics]) : ''}${i.wholeMeasure ? 'W' : ''}${i.clef![0]}${i.turn ? '!' : ''}${i.ev?.id ?? ''}` +
  i.heads.map((h) => `${h.shape ?? ''}${h.step}${h.alter}${h.octave}${h.accidental ?? ''}${h.color ?? ''}${h.tieFrom ? '<' : ''}${h.tieTo ? '>' : ''}`).join('/');

/** The staves a line covers, with those of one instrument that are braced together. */
const bands = (staves: Staff[]) => staves.filter((x) => !x.k).map((x) => staves.filter((q) => q.pi === x.pi));

// Double, final and repeat bar lines, in the sizes engravers use: a staff space is 10, a heavy line 5, and 4 stay clear in between.
// The PDF makes thin lines 0.4 wider on both sides, which is allowed for here. x is where a plain bar line stands.
const THIN = 1, HEAVY = 5, CLEAR = 4, GROW = 0.4;
const thinLeft = (edge: number) => edge - CLEAR - GROW - THIN;
type BarKind = 'plain' | 'double' | 'final' | 'start';
function barLines(ctx: RenderContext, x: number, top: number, bottom: number, kind: BarKind) {
  const line = (at: number, wide: number) => ctx.fillRect(at, top, wide, bottom - top);
  // An end and a start share the heavy line, so one after the other looks like one sign.
  if (kind === 'start' || kind === 'final') { line(x + THIN - HEAVY, HEAVY); line(kind === 'start' ? x + THIN + CLEAR + GROW : thinLeft(x + THIN - HEAVY), THIN); return; }
  line(x, THIN); if (kind === 'double') line(thinLeft(x - GROW), THIN);
}
/** Drawn with curves rather than arcs, which the PDF writer doesn't know. */
function dot(ctx: RenderContext, x: number, y: number, r: number) {
  const k = r * 0.5523; ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.bezierCurveTo(x + r, y + k, x + k, y + r, x, y + r); ctx.bezierCurveTo(x - k, y + r, x - r, y + k, x - r, y);
  ctx.bezierCurveTo(x - r, y - k, x - k, y - r, x, y - r); ctx.bezierCurveTo(x + k, y - r, x + r, y - k, x + r, y); ctx.fill();
}
/** How much further than a plain one each kind reaches into its measure. */
const REACH = { plain: 0, double: 5, final: 9, start: 0, repeatEnd: 16 };
Barline.prototype.drawVerticalBar = function (stave, x, double) { const { topY, botY } = stave.getBarlineBounds(); barLines(stave.checkContext(), x, topY, botY, double ? 'double' : 'plain'); };
Barline.prototype.drawVerticalEndBar = function (stave, x) { const { topY, botY } = stave.getBarlineBounds(); barLines(stave.checkContext(), x, topY, botY, 'final'); };
Barline.prototype.drawRepeatBar = function (stave, x, begin) {
  const ctx = stave.checkContext(), { topY, botY } = stave.getBarlineBounds(), r = 2, thin = thinLeft(x + THIN - HEAVY), side = x + THIN + CLEAR + GROW;
  barLines(ctx, x, topY, botY, begin ? 'start' : 'final');
  const cx = begin ? side + THIN + GROW + CLEAR + r : thin - GROW - CLEAR - r, mid = (topY + botY - 1) / 2;
  for (const y of [mid - 5, mid + 5]) { dot(ctx, cx, y, r); }
};

/** A clef that takes over at the bar line is printed just before it, unless the music is over. */
const endClef = (prep: Prepared[], m: number, staff: number) => (m + 1 < prep.length ? prep[m].view.ends[staff] : null);

/** Long names take two lines. */
function wrapName(t: string): string[] {
  if (t.length < 13 || !t.includes(' ')) return [t];
  const cuts = [...t.matchAll(/ /g)].map((x) => x.index), at = cuts.reduce((a, b) => (Math.abs(b - t.length / 2) < Math.abs(a - t.length / 2) ? b : a));
  return [t.slice(0, at), t.slice(at + 1)];
}
/** Space on the left for the names of the instruments, once there is more than one. */
function nameRoom(s: Score, first: boolean, page = false): number {
  const n = partsOf(s).length; if (n < 2) return page && first && s.measures > 4 ? 44 : 0; // a piece starts a little way in
  return Math.min(136, 22 + (first ? 6.8 : 5.8) * Math.max(...Array.from({ length: n }, (_, i) => Math.max(...wrapName(partName(s, i, !first)).map((x) => x.length)))));
}

export async function loadFonts() {
  VexFlow.setFonts('Leland', 'Edwin');
  await Promise.all(['30px Leland', '30px Edwin', 'bold 30px Edwin', 'italic 30px Edwin'].map((f) => document.fonts.load(f, f.includes('Leland') ? '\uE050' : 'a').catch(() => [])));
}

/** A clef change inside a measure, with a little air on its left. */
class MidClef extends NoteSubGroup {
  getWidth() { return super.getWidth() + 8; }
  draw() {
    // Go by this note's own accidentals and grace notes. The library goes by the widest at this beat on
    // either staff, dots included, which can push the clef into the note before.
    const n = this.checkAttachedNote(), all = n.getTickContext().getMetrics();
    this.setSpacingFromNextModifier(all.modLeftPx + all.modRightPx - n.getMetrics().modLeftPx + 6);
    // Grace notes also expect to stand farthest left, so make them step aside.
    for (const g of n.getModifiers()) if (g instanceof GraceNoteGroup) g.setSpacingFromNextModifier(g.getSpacingFromNextModifier() + this.getWidth());
    super.draw();
  }
}

/** Keeps the space to the left of a rolled chord free. The wavy line itself is drawn later, since it can run across both staves. */
class RollRoom extends Stroke {
  at = 0;
  draw() { this.setRendered(); this.at = this.checkAttachedNote().getModifierStartXY(this.position, this.checkIndex()).x + this.xShift - 5; }
}
const rolled = (e: Ev) => e.marks?.find((m) => m === 'roll' || m === 'rollDown');
const fingers = (e: Ev) => e.notes.filter((n) => n.finger).length;
/** Fingering goes over the right hand and under the left. Where two voices share a staff, it goes to its own voice's side. */
const fingersUnder = (staff: Staff, v: VoiceId, split: boolean) => (split ? layerOf(v) === 1 : staff.k === 1);

interface Built { voices: Voice[]; notes: (StemmableNote | StaveNote)[][]; beams: Beam[]; tuplets: Tuplet[]; formatter: Formatter; heads: Head[][][]; starts: number[][] }

function build(view: MeasureView, beat: number, len: number, staves: Staff[]): Built {
  const voices: Voice[] = [], notes: Built['notes'] = [], beams: Beam[] = [], tuplets: Tuplet[] = [], heads: Head[][][] = [];
  view.voices.forEach((items, v) => {
    notes[v] = []; heads[v] = [];
    if (!items.length) return;
    const other = view.voices[v ^ 1].some((i) => i.kind === 'note');
    const two = other && items.some((i) => i.kind === 'note');
    const stem = layerOf(v) ? -1 : 1, fixed = two || !!staves[staffOf(v)].inst.kit; // the stems of drums all go up
    items.forEach((it, i) => {
      const clef = it.clef!;
      const duration = DUR[it.type];
      let n: StaveNote | GhostNote;
      if (it.kind === 'hidden') n = new GhostNote({ duration, dots: it.dots });
      else if (it.kind === 'rest') {
        const shift = two ? (layerOf(v) ? -4 : 4) : 0;
        const pos = 4 * 7 + 6 + shift + (it.type >= 1920 ? 2 : 0); // middle line, or nudged clear of the other voice. A whole rest hangs from the line above.
        const key = `${'cdefgab'[pos % 7]}/${Math.floor(pos / 7)}`;
        n = new StaveNote({ keys: [key], duration: duration + 'r', dots: it.dots, clef: 'treble', alignCenter: !!it.wholeMeasure } as never);
      } else {
        const hs = [...it.heads].sort((a, b) => diatonic(a) - diatonic(b) || a.p - b.p);
        heads[v][i] = hs;
        n = new StaveNote({
          keys: hs.map((h) => `${h.step.toLowerCase()}${h.alter > 0 ? '#'.repeat(h.alter) : 'b'.repeat(-h.alter)}/${h.octave}${h.shape ? '/' + h.shape : ''}`),
          duration, dots: it.dots, clef, ...(fixed ? { stemDirection: two ? stem : 1 } : { autoStem: true }),
        });
        // A triangle is only wide enough to meet its stem at the foot.
        if (hs[0]?.shape === 'TU') (n as StaveNote).getStem()?.setOptions({ stemUpYBaseOffset: 4.5 });
        hs.forEach((h, k) => {
          if (h.accidental) n.addModifier(new Accidental(h.accidental), k);
          if (h.color) (n as StaveNote).setKeyStyle(k, { fillStyle: h.color, strokeStyle: h.color });
        });
        if (hs.length && hs.every((h) => h.color && h.color === hs[0].color)) {
          (n as StaveNote).setStemStyle({ strokeStyle: hs[0].color, fillStyle: hs[0].color });
          (n as StaveNote).setFlagStyle({ fillStyle: hs[0].color, strokeStyle: hs[0].color });
        }
      }
      if (it.kind !== 'hidden') for (let k = 0; k < it.dots; k++) Dot.buildAndAttach([n], { all: true });
      if (it.shake !== undefined) n.applyTickMultiplier(1, 2);
      if (it.first && it.kind === 'note' && rolled(it.ev!)) n.addModifier(new RollRoom(Stroke.Type.ARPEGGIO_DIRECTIONLESS, { allVoices: false }), 0);
      notes[v].push(n as StaveNote);
    });
    // The two notes of a tremolo point the same way, so the strokes between them have room.
    if (!fixed) items.forEach((it, i) => {
      const to = items[i + 1]; if (it.shake !== 0 || to?.shake !== 1) return;
      const mid = MIDDLE[it.clef!], ds = [...it.heads, ...to.heads].map(diatonic), up = Math.max(...ds) - mid < mid - Math.min(...ds) ? 1 : -1;
      for (const n of [notes[v][i], notes[v][i + 1]] as StaveNote[]) n.setStemDirection(up);
    });
    // Triplets first: they change the time the notes take up.
    const groups = new Map<number, number[]>();
    items.forEach((it, i) => { if (it.tuplet) groups.set(it.tuplet, [...(groups.get(it.tuplet) ?? []), i]); });
    for (const idx of groups.values()) {
      const [actual, normal] = items[idx[0]].ratio!;
      const six = actual === 3 && idx.length === 6 && idx.every((i) => items[i].type === 120);
      const t = new Tuplet(idx.map((i) => notes[v][i]), { numNotes: six ? 6 : actual, notesOccupied: six ? 4 : normal, ratioed: false, bracketed: idx.some((i) => items[i].type > 240 || items[i].kind !== 'note') });
      if (two && layerOf(v)) t.setTupletLocation(-1);
      if (idx.some((i) => items[i].kind === 'note')) tuplets.push(t);
    }
    // Beams: by the beat, or by the half bar for plain running eighths.
    const canHalf = len === 1920 && beat === 480;
    const plain = (a: number) => items.filter((i) => i.start >= a && i.start < a + 960).every((i) => i.kind === 'note' && i.type === 240 && !i.dots && !i.tuplet);
    const unit = (t: number) => (canHalf && plain(Math.floor(t / 960) * 960) ? 'h' + Math.floor(t / 960) : 'b' + Math.floor(t / Math.max(beat, 480)));
    let run: StemmableNote[] = [], cur = '', turned = false;
    const flush = () => {
      if (run.length > 1) {
        const b = new Beam(run, !fixed);
        // Either side of a new clef the notes sit at unrelated heights; a level beam reads better than a steep one.
        b.renderOptions.maxSlope = 0.13; b.renderOptions.minSlope = -0.13;
        if (turned) b.renderOptions.flatBeams = true;
        beams.push(b);
      }
      run = []; turned = false;
    };
    items.forEach((it, i) => {
      const u = unit(it.start);
      if (it.kind !== 'note' || it.type > 240 || it.shake !== undefined) { flush(); cur = ''; return; }
      if (u !== cur) flush();
      if (run.length && it.clef !== items[i - 1].clef) turned = true;
      cur = u; run.push(notes[v][i]);
    });
    flush();
    // Clefs before grace notes: they are drawn in this order, and the clef moves the grace notes along.
    items.forEach((it, i) => { if (it.turn) notes[v][i].addModifier(new MidClef([new ClefNote(it.clef!, 'small', EIGHT[staves[staffOf(v)].eight])]), 0); });
    // Marks go on last, once beams have settled which way the stems point.
    items.forEach((it, i) => {
      if (!it.first || it.kind !== 'note') return;
      const n = notes[v][i] as StaveNote, { marks = [], grace } = it.ev!;
      const below = two ? layerOf(v) === 1 : n.getStemDirection() === 1;
      const { ABOVE, BELOW } = Modifier.Position;
      for (const mark of marks) {
        for (const code of ARTIC[mark] ?? []) {
          const up = mark === 'fermata' || mark === 'marcato' ? !(two && layerOf(v)) : !below;
          const a = new Articulation(code === 'a@a' && !up ? 'a@u' : code).setPosition(up ? ABOVE : BELOW);
          if (code === 'a>') a.setBetweenLines(false); // wide signs stay out of the staff
          n.addModifier(a, 0);
        }
        if (ORN[mark]) n.addModifier(new Ornament(ORN[mark]!), 0);
      }
      if (grace?.notes.length) {
        const g = new GraceNoteGroup(it.grace!.map((x) => {
          const q = new GraceNote({ keys: [`${x.step.toLowerCase()}/${x.octave}${x.shape ? '/' + x.shape : ''}`], duration: grace.notes.length > 1 ? '16' : '8', slash: grace.slash, clef: it.clef! });
          if (x.accidental) q.addModifier(new Accidental(x.accidental), 0);
          return q;
        }), false);
        if (grace.notes.length > 1) g.beamNotes();
        n.addModifier(g, 0);
      }
    });
    const voice = new Voice({ numBeats: len / 30, beatValue: 64 }).setMode(Voice.Mode.SOFT);
    voice.addTickables(notes[v]);
    (voice as Voice & { staff: number }).staff = staffOf(v);
    voices.push(voice);
  });
  const formatter = new Formatter();
  for (const staff of staves.keys()) {
    const vs = voices.filter((x) => (x as Voice & { staff: number }).staff === staff);
    if (vs.length) formatter.joinVoices(vs);
  }
  return { voices, notes, beams, tuplets, formatter, heads, starts: view.voices.map((x) => x.map((i) => i.start)) };
}

interface Spot { m: number; stem: boolean; beamed: boolean; item: Item; next?: Spot; rollX?: number; fingerY: number; under: boolean; x: number; top: number; bottom: number; headTop: number; headBottom: number; up: boolean; roomAbove: number; roomBelow: number; v: number; ev: Ev }
/** One line as drawn in one system, so it can be found again under a finger. */
interface Trace { id: string; kind: LineKind | Tag; staff: number; el: Element; opens: boolean; closes: boolean; pts: [number, number][] }
interface Layout {
  traces: Trace[]; staves: Staff[]; say: Map<string, number>;
  lines: Placed[]; sung: Sung[]; chords: { t: number; name: string }[]; signs: NonNullable<Score['signs']>; boxes: MeasureBox[]; spots: Map<string, Spot>;
  up: (staff: number, row: string) => number; down: (staff: number, row: string) => number; low: (staff: number) => number;
  t0: number; t1: number; from: number; to: number; xAt: (tick: number) => number;
}

/** Everything that spans notes or measures. A line cut by a line break carries on in the next. */
function drawSymbols(ctx: RenderContext, o: Layout) {
  const left = o.boxes[0].points[0].x - 10, right = o.boxes[o.boxes.length - 1].x1 - 6;
  const font = (family: string, size: number, italic = false, bold = false) => ctx.setFont(family, size, bold ? 'bold' : 'normal', italic ? 'italic' : 'normal');
  const say = (t: string, x: number, y: number, size = 11, bold = false) => { font('Edwin, serif', size, !bold, bold); ctx.fillText(t, x, y); return ctx.measureText(t).width; };
  const glyph = (g: string, x: number, y: number, size = 28) => { font('Leland', size); ctx.fillText(g, x, y); };
  const stroke = (pts: [number, number][], dash = false) => {
    ctx.setLineWidth(1.2); ctx.setLineDash(dash ? [5, 4] : []);
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.setLineDash([]);
  };
  ctx.save();
  ctx.setFillStyle('currentColor'); ctx.setStrokeStyle('currentColor');

  const dynAt = new Map<string, number>(), words: number[] = [];
  for (const p of o.spots.values()) {
    /** Something that can be picked up and carried to another note. */
    const tag = (kind: Tag, x: number, y: number, draw: () => number) => { const el = ctx.openGroup('line'), w = draw(); ctx.closeGroup(); o.traces.push({ id: `${kind}:${p.ev.id}`, kind, staff: staffOf(p.v), el, opens: false, closes: false, pts: [[x, y - 5], [x + w, y - 5]] }); };
    if (p.ev.dyn) { const y = o.down(staffOf(p.v), 'dyn'), w = 8 + p.ev.dyn.length * 9, x = p.rollX === undefined ? p.x - 8 : Math.max(p.x - 8, p.rollX + 9); tag('dyn', x, y, () => { glyph(DYN_GLYPH[p.ev.dyn!], x, y); return w; }); dynAt.set(p.ev.id, w); }
    if (p.ev.text) { font('Edwin, serif', SAY, true); const w = ctx.measureText(p.ev.text).width, x = Math.max(left - 14, Math.min(p.x - 6, right - w)), y = o.up(staffOf(p.v), 'say' + (o.say.get(p.ev.id) ?? 0)); tag('text', x, y, () => say(p.ev.text!, x, y, SAY)); }
    if (p.ev.aTempo) { font('Edwin, serif', 12, true); const x = Math.min(p.x - 6, right - ctx.measureText('a tempo').width); words.push(x); say('a tempo', x, o.up(0, 'words'), 12); }
  }

  for (const l of o.lines) {
    const opens = l.start >= o.t0, closes = l.end <= o.t1;
    const a = o.spots.get(l.from.id), b = o.spots.get(l.to.id);
    const x1 = opens && a ? a.x - 6 : left, el: Element = ctx.openGroup('line'), trace = (...pts: [number, number][]) => { ctx.closeGroup(); if (pts.length) o.traces.push({ id: l.id, kind: l.kind, staff: l.staff, el, opens, closes, pts }); };
    if (l.kind === 'gliss') {
      const from = opens ? a : undefined, to = b && l.to.start < o.t1 ? b : undefined; if (!from && !to) { trace(); continue; }
      const x1 = from ? from.x + 9 : left, x2 = to ? Math.max(x1 + 6, (to.rollX ?? to.x) - 10 - (to.item.heads.some((h) => h.accidental) ? 9 : 0)) : right, y1 = from ? from.headTop : to!.headTop, y2 = to ? to.headTop : from!.headTop, dx = x2 - x1, dy = y2 - y1;
      stroke([[x1, y1], [x2, y2]]); trace([x1, y1], [x2, y2]);
      // The word goes along the line when there is room for it to lie flat enough.
      font('Edwin, serif', 10, true); const w = ctx.measureText('gliss.').width; if (dx > w + 16 && Math.abs(dy) < dx * 0.22) say('gliss.', x1 + (dx - w) / 2, (y1 + y2) / 2 - Math.abs(dy / dx) * w / 2 - 4, 10);
      continue;
    }
    if (l.kind === 'slur') { trace(...slur(ctx, o, l, opens ? a : undefined, b && l.to.start < o.t1 ? b : undefined, left, right)); continue; }
    // Up to where the last note stops sounding, but not into the next note.
    let x2 = Math.max(x1 + 16, closes ? Math.max((b?.x ?? left) + 8, Math.min(right, o.xAt(l.end) - 12)) : right);
    if (l.kind === 'cresc' || l.kind === 'dim') {
      // Stop short of a dynamic that arrives before the line is over.
      for (const p of o.spots.values()) if (p.ev.dyn && staffOf(p.v) === l.staff && p.ev.start > l.start && p.ev.start < l.end) x2 = Math.min(x2, p.x - 14);
      const y = o.down(l.staff, 'dyn') - 4, s = x1 + (opens && a ? dynAt.get(l.from.id) ?? 0 : 0), e = Math.max(s + 14, x2);
      // Keep opening at the same rate across a line break.
      const f = (t: number) => Math.min(1, Math.max(0, (t - l.start) / (l.end - l.start)));
      let h1 = f(o.t0) * 6, h2 = f(o.t1) * 6;
      if (l.kind === 'dim') { h1 = 6 - h1; h2 = 6 - h2; }
      stroke([[s, y - h1], [e, y - h2]]); stroke([[s, y + h1], [e, y + h2]]); trace([s, y], [e, y]);
    } else if (l.kind === 'pedal') {
      const y = o.down(o.low(l.staff), 'pedal') + 4;
      if (opens) glyph('\uE650', x1 - 4, y, 24);
      stroke([[opens ? x1 + 34 : left, y - 1], [closes ? x2 - 12 : right, y - 1]], true);
      if (closes) glyph('\uE655', x2 - 10, y, 24);
      trace([x1, y - 5], [closes ? x2 : right, y - 5]);
    } else if (l.kind === 'rit' || l.kind === 'accel') {
      const y = o.up(0, 'words'), w = say(opens ? l.kind + '.' : `(${l.kind}.)`, x1, y, 12);
      const stop = Math.min(x2, ...words.filter((q) => q > x1).map((q) => q - 8));
      if (stop > x1 + w + 14) stroke([[x1 + w + 6, y - 3], [stop, y - 3]], true);
      trace([x1, y - 4], [Math.max(x1 + w, stop), y - 4]);
    } else {
      const high = OCTAVES[l.kind] > 0, y = high ? o.up(l.staff, 'oct') : o.down(l.staff, 'octLow');
      const w = say(opens ? l.kind : `(${l.kind})`, x1, y, 12);
      const ly = high ? y - 8 : y - 1;
      if (x2 > x1 + w + 6) stroke([[x1 + w + 4, ly], [x2, ly]], true);
      if (closes) stroke([[x2, ly], [x2, ly + (high ? 9 : -9)]]);
      trace([x1, y - 5], [Math.max(x1 + w, x2), y - 5]);
    }
  }

  const bar = (x1: number, y1: number, x2: number, y2: number, thick = 4) => { ctx.beginPath(); ctx.moveTo(x1, y1 - thick / 2); ctx.lineTo(x2, y2 - thick / 2); ctx.lineTo(x2, y2 + thick / 2); ctx.lineTo(x1, y1 + thick / 2); ctx.closePath(); ctx.fill(); };
  const rolls = new Map<string, Spot[]>();
  for (const p of o.spots.values()) {
    // Strokes through the stem, or over a note that has none.
    const times = p.ev.marks?.includes('trem1') ? 1 : p.ev.marks?.includes('trem2') ? 2 : p.ev.marks?.includes('trem3') ? 3 : 0;
    if (times) {
      const over = p.up || !p.stem, near = over ? p.headTop - 6 : p.headBottom + 6, tip = p.stem ? (over ? p.top : p.bottom) : near - 24, x = p.stem ? p.x + (p.up ? 5.2 : -5.6) : p.x, clear = p.beamed ? 7 : 0;
      const mid = (near + tip + (over ? clear : -clear)) / 2; for (let i = 0; i < times; i++) { const y = mid + (i - (times - 1) / 2) * 7; bar(x - 6, y + 2, x + 6, y - 2, 3.6); }
    }
    if (p.item.shake === 0 && p.next) {
      const q = p.next, stem = p.stem && q.stem, y = (s: Spot) => (!stem ? (s.headTop + s.headBottom) / 2 - 7 : s.up ? s.top + 4 : s.bottom - 18), x1 = p.x + (stem ? (p.up ? 9 : 0) : 12), x2 = q.x - (stem ? (p.up ? 0 : 9) : 12) - (q.item.heads.some((h) => h.accidental) ? 8 : 0);
      const most = (x2 - x1) * 0.13, dy = Math.max(-most, Math.min(most, y(q) - y(p))), mid = (y(p) + y(q)) / 2;
      for (let i = 0; i < 3; i++) bar(x1, mid - dy / 2 + i * 7, x2, mid + dy / 2 + i * 7);
    }
    if (p.rollX !== undefined) { const k = `${o.staves[staffOf(p.v)].pi}/${p.ev.start}`; rolls.set(k, [...(rolls.get(k) ?? []), p]); }
    // Fingers, stacked the way the hand lies on the keys.
    const own = p.ev.notes.filter((n) => n.finger); font('Edwin, serif', FINGER);
    own.forEach((n, i) => { const t = String(n.finger); ctx.fillText(t, p.x - ctx.measureText(t).width / 2, p.fingerY + (p.under ? own.length - 1 - i : -i) * FINGER_GAP); });
  }
  // One wavy line for all the chords that are rolled together, even across both hands.
  for (const ps of rolls.values()) {
    const x = Math.min(...ps.map((p) => p.rollX!)), y1 = Math.min(...ps.map((p) => p.headTop)) - 6, y2 = Math.max(...ps.map((p) => p.headBottom)) + 6, n = Math.max(2, Math.round((y2 - y1) / 9)), h = (y2 - y1) / n, down = ps[0].ev.marks!.includes('rollDown');
    ctx.setLineWidth(1.7); ctx.beginPath(); ctx.moveTo(x, y1);
    for (let i = 0; i < n; i++) { const y = y1 + i * h; ctx.bezierCurveTo(x + 4, y + h * 0.25, x + 4, y + h * 0.3, x, y + h / 2); ctx.bezierCurveTo(x - 4, y + h * 0.7, x - 4, y + h * 0.75, x, y + h); }
    ctx.stroke();
    if (down) { ctx.beginPath(); ctx.moveTo(x - 4.5, y2 - 1); ctx.lineTo(x + 4.5, y2 - 1); ctx.lineTo(x, y2 + 8); ctx.closePath(); ctx.fill(); }
  }

  // Chord symbols start where their note does.
  o.chords.forEach((c) => { font('Edwin, serif', CHORD); ctx.fillText(showChord(c.name), o.xAt(c.t) - 6, o.up(0, 'chord')); });
  // Words stand centred under their notes, joined by hyphens inside a word and by a line where the last syllable is held.
  for (const w of o.sung) {
    const a = o.spots.get(w.id), y = o.down(staffOf(w.v), `${w.v}.${w.n}`), half = textWidth(w.text, WORDS) / 2; font('Edwin, serif', WORDS);
    if (a) ctx.fillText(w.text, a.x - half, y);
    if (!w.join) continue;
    if (!w.until) { if (a) ctx.fillText('-', a.x + half, y); continue; } // the word has not been finished yet
    const from = a ? a.x + half : left - 4, b = w.until && w.to < o.t1 ? o.spots.get(w.until) : undefined;
    if (w.join === '_') { const to = b ? b.x + 6 : right; if (to > from + 6) stroke([[from + 3, y + 1], [to, y + 1]]); continue; }
    const next = b?.ev.lyrics?.[w.n] ?? '', to = b ? b.x - textWidth(next.replace(/(.)-$/, '$1'), WORDS) / 2 : right, room = to - from, wide = textWidth('-', WORDS), count = Math.max(1, Math.round(room / 80));
    font('Edwin, serif', WORDS);
    if (room > wide + 1) for (let i = 0; i < count; i++) ctx.fillText('-', from + (room * (i + 0.5)) / count - wide / 2, y);
  }

  for (const g of o.signs) {
    const box = o.boxes.find((x) => x.m === g.m);
    if (g.kind === 'section') {
      if (!box || !g.name) continue;
      const y = o.up(0, 'section'), x = box.x0 + (box.m === o.from ? 0 : 2); font('Edwin, serif', 14, false, true); const w = ctx.measureText(g.name).width;
      ctx.setLineWidth(1.3); ctx.beginPath(); for (const [i, [a, b]] of ([[x, y - 15], [x + w + 12, y - 15], [x + w + 12, y + 5], [x, y + 5]] as const).entries()) if (i) ctx.lineTo(a, b); else ctx.moveTo(a, b); ctx.closePath(); ctx.stroke();
      ctx.fillText(g.name, x + 6, y);
    } else if (g.kind === 'ending') {
      const a = o.boxes.find((x) => x.m === Math.max(g.m, o.from))!, b = o.boxes.find((x) => x.m === Math.min(g.to!, o.to - 1))!;
      const y = o.up(0, 'ending') - 12, starts = g.m >= o.from, stops = g.to! < o.to;
      stroke([...(starts ? [[a.x0 + 3, y + 16]] : []), [a.x0 + 3, y], [b.x1 - 3, y], ...(stops ? [[b.x1 - 3, y + 16]] : [])] as [number, number][]);
      say(starts ? g.n + '.' : `(${g.n}.)`, a.x0 + 8, y + 14, 11, true);
    } else if (box && g.kind === 'segno') glyph('\uE047', box.x0 + 2, o.up(0, 'nav') + 2, 21);
    else if (box && g.kind === 'coda') glyph('\uE048', box.x0 + 2, o.up(0, 'nav') + 2, 21);
    else if (box && JUMPS[g.kind]) { font('Edwin, serif', 12, false, true); say(JUMPS[g.kind], box.x1 - 4 - ctx.measureText(JUMPS[g.kind]).width, o.up(0, 'nav'), 12, true); }
  }
  ctx.restore();
}

/** How much space a note's marks take on each side, so slurs can pass outside them. */
function markRoom(e: Ev, below: boolean, low: boolean) {
  let roomAbove = 0, roomBelow = 0;
  for (const k of e.marks ?? []) {
    if (/^(roll|trem|shake)/.test(k)) continue; // beside the note or on its stem
    if (ORN[k]) roomAbove += 20;
    else if (k === 'fermata' || k === 'marcato') { if (low) roomBelow += 17; else roomAbove += 17; }
    else if (below) roomBelow += k === 'portato' ? 16 : 9; else roomAbove += k === 'portato' ? 16 : 9;
  }
  return { roomAbove, roomBelow };
}

function slur(ctx: RenderContext, o: Layout, l: Placed, a: Spot | undefined, b: Spot | undefined, left: number, right: number): [number, number][] {
  const inside = [...o.spots.values()].filter((p) => p.v === l.from.v && p.ev.start >= l.start && p.ev.start <= l.to.start);
  if (!inside.length && !a && !b) return [];
  const crowded = [...o.spots.values()].some((p) => (p.v ^ 1) === l.from.v && p.ev.start < l.end && endOf(p.ev) > l.start);
  const above = crowded ? layerOf(l.from.v) === 0 : inside.some((p) => !p.up);
  const dir = above ? -1 : 1;
  const edge = (p: Spot) => (above ? (p.up ? p.top + 2 : p.headTop) : p.up ? p.headBottom : p.bottom - 2) + dir * (9 + (above ? p.roomAbove : p.roomBelow));
  const far = inside.length ? inside.map(edge).reduce((x, y) => (above ? Math.min(x, y) : Math.max(x, y))) : 0;
  const x1 = a ? a.x + 1 : left, x2 = b ? b.x - 1 : right;
  const y1 = a ? edge(a) : b ? (above ? Math.min(edge(b), far) : Math.max(edge(b), far)) : far, y2 = b ? edge(b) : a ? (above ? Math.min(y1, far) : Math.max(y1, far)) : far;
  // Arch high enough to clear every note underneath.
  let h = Math.min(30, 7 + (x2 - x1) * 0.07);
  for (const p of inside) {
    const f = (p.x - x1) / Math.max(1, x2 - x1);
    if (f < 0.08 || f > 0.92) continue;
    const beyond = (edge(p) - (y1 + (y2 - y1) * f)) * dir;
    h = Math.max(h, beyond / (3 * f * (1 - f)));
  }
  h = Math.min(h, 60);
  const c1 = x1 + (x2 - x1) * 0.28, c2 = x1 + (x2 - x1) * 0.72;
  ctx.beginPath(); ctx.moveTo(x1, y1);
  ctx.bezierCurveTo(c1, y1 + dir * h, c2, y2 + dir * h, x2, y2);
  ctx.bezierCurveTo(c2, y2 + dir * (h - 3.2), c1, y1 + dir * (h - 3.2), x1, y1);
  ctx.closePath(); ctx.fill();
  return Array.from({ length: 13 }, (_, i) => { const t = i / 12, u = 1 - t, at = (p: number, q: number, r: number, s: number) => u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * r + t * t * t * s; return [at(x1, c1, c2, x2), at(y1, y1 + dir * (h - 1.6), y2 + dir * (h - 1.6), y2)]; });
}

/** The selection as one stretch of music: from its first note to its last, and where that is on the page. */
export interface Stretch { a: Point; b: Point; left: number; right: number; top: number; bottom: number }
export interface Point { line: number; x: number; staff: number }
/** A line while it is being dragged: the notes it would cover, and the staff it would go by. */
export interface Ghost { ids: Set<string>; name: string; staff: number }
/** Rings sit this far outside the ends of a line. */
const RING = 13;
export class ScoreView {
  private systems: System[] = [];
  private cache = new Map<string, System>();
  private widths = new Map<string, number>();
  private tights = new Map<string, number>();
  private starts: number[] = [0];
  private zoom = 1;
  private memo: Remembered[] = [];
  private looks = ''; // the instruments the caches were made for
  private lines: Placed[] = [];
  private sung: Sung[] = [];
  private verses: { v: VoiceId; n: number }[] = [];
  private page = false; // laid out for paper: closer together than on a screen, where fingers need room
  private timer = 0;
  /** onDrawn runs when lines that were waiting have been filled in. */
  constructor(readonly host: HTMLElement, private onDrawn: () => void = () => {}) {}
  destroy() { clearTimeout(this.timer); }

  /** focus: the tick whose line must be ready at once. Printing (pageWidth) draws everything. */
  render(s: Score, zoom: number, focus: number, pageWidth?: number) {
    const width = Math.max(320, (pageWidth ?? this.host.clientWidth) / zoom);
    this.zoom = zoom; const page = (this.page = pageWidth !== undefined);
    const st = (this.starts = measureStarts(s));
    const buckets: Ev[][] = Array.from({ length: s.measures }, () => []);
    for (const e of s.events) {
      for (let m = measureAt(st, e.start); m < s.measures && st[m] < endOf(e); m++) buckets[m].push(e);
    }
    const memo: Remembered[] = [], ctx = context(s), plain = !ctx.ties.out.size && !(s.lines ?? []).some((l) => OCTAVES[l.kind]);
    this.lines = placedLines(s); this.sung = sung(s); this.verses = verses(s);
    const staves = layout(s), tab = fingering(s), parts = partsOf(s);
    const looks = (page ? 'page' : '') + staves.map((x) => x.inst.id + x.k + (x.part.tab ? 't' : '') + (x.up ? 'w' : '')).join() + parts.map((_, i) => partName(s, i)).join();
    if (looks !== this.looks) { this.looks = looks; this.memo = []; this.cache.clear(); this.widths.clear(); this.tights.clear(); }
    const clefSig = (a: number, b: number) => (!s.clefs ? '' : staves.map((x) => clefAt(s, x.i, a)).join('') + s.clefs.filter((c) => c.t > a && c.t <= b).map((c) => c.t - a + c.clef + c.staff));
    const prep: Prepared[] = buckets.map((evs, m) => {
      const time = at(s.times, m), fifths = at(s.keys, m).fifths, rests = !!s.showAllRests, start = st[m];
      const old = this.memo[m], chords = this.chordsIn(s, start, st[m + 1]);
      // Ties and octave lines depend on notes in other measures too.
      const sig = chords.map((c) => c.t + c.name).join() + clefSig(start, st[m + 1]) + (plain ? '' : evs.map((e) => ctx.shift(e) + e.notes.map((n) => (ctx.ties.out.has(noteKey(e.id, n.p)) ? 'o' : '') + (ctx.ties.into.has(noteKey(e.id, n.p)) ? 'i' : '')).join()).join(';'));
      // Notes are never changed in place, so the same objects mean the same music.
      if (old && old.start === start && old.num === time.num && old.den === time.den && old.fifths === fifths && old.rests === rests && old.sig === sig &&
        old.evs.length === evs.length && old.evs.every((e, i) => e === evs[i])) { memo[m] = old; return old.out; }
      const view = notateMeasure(s, m, st[m], evs, ctx);
      const key = view.voices.map((x) => x.map(itemKey).join(' ')).join('|') + `@${time.num}/${time.den}/${fifths}/${view.clefs}/${view.ends}` + chords.map((c) => `~${c.t}${c.name}`).join('');
      let min = this.widths.get(key);
      if (min === undefined) {
        const b = build(view, beatLen(time), st[m + 1] - st[m], staves);
        min = Math.max(104, b.formatter.preCalculateMinTotalWidth(b.voices) * 1.15 + 24);
        // That is roomy. A measure that fills a line on its own can go closer before it has to shrink.
        if (page) { b.formatter.format(b.voices, min); min = Math.max(view.voices.some((x) => x.some((i) => i.kind === 'note')) ? 124 : 96, Math.min(b.formatter.getMinTotalWidth() * 1.55 + 30, b.formatter.getMinTotalWidth() * 1.13 + 96)); }
        else if (min > 500) { b.formatter.format(b.voices, min); this.tights.set(key, b.formatter.getMinTotalWidth() * 1.25 + 24); }
        const cues = cuesOf(view, chords);
        if (cues.length) {
          b.formatter.format(b.voices, min - 26);
          const over = part(b, cues, min - 26);
          // Words can't be squeezed together the way notes can.
          if (over > 0) { min = (min + over + 2) / (page ? 0.92 : 1); if (this.tights.has(key)) this.tights.set(key, Math.max(this.tights.get(key)!, min)); }
        }
        this.widths.set(key, min);
      }
      const out = { view, key, min };
      memo[m] = { evs, start, num: time.num, den: time.den, fifths, rests, sig, out };
      return out;
    });
    this.memo = memo;

    const lines: { from: number; to: number }[] = [];
    const head = (m: number, first: boolean) => {
      const k0 = at(s.keys, m).fifths, fifths = Math.max(...staves.map((x) => (x.inst.kit ? 0 : Math.abs(k0 + keyShift(x, k0)))));
      return (first ? 42 + fifths * 10 : s.keys.some((k) => k.m === m) ? 14 + fifths * 10 : 0) + (s.times.some((t) => t.m === m) ? 28 : 0) + (s.signs?.some((x) => x.m === m && /^repeat/.test(x.kind)) ? 20 : 0) + (staves.some((x) => endClef(prep, m, x.i)) ? 24 : 0);
    };
    const room = (m: number) => width - 34 - nameRoom(s, m === 0, page);
    if (page) lines.push(...evenLines(s.measures, (m, first) => prep[m].min + head(m, first), room));
    else for (let m = 0; m < s.measures; ) {
      let w = 0, to = m;
      while (to < s.measures) {
        const add = prep[to].min + head(to, to === m);
        if (to > m && (w + add > room(m) || to - m >= 8)) break;
        w += add; to++;
      }
      lines.push({ from: m, to }); m = to;
    }

    const next = new Map<string, System>();
    this.systems = lines.map(({ from, to }) => {
      const marks = [];
      for (let m = from; m < to; m++) marks.push([s.keys.find((x) => x.m === m)?.fifths, s.times.some((x) => x.m === m), s.tempos.find((x) => x.m === m)?.bpm]);
      const a = st[from], b = st[to];
      marks.push(s.signs?.filter((x) => x.m < to && (x.to ?? x.m) >= from), this.lines.filter((l) => l.start < b && l.end > a).map((l) => [l.id, l.kind, l.from.id, l.to.id, l.start - a, l.end - a]), this.sungIn(a, b).map((w) => [w.v, w.n, w.id, w.text, w.join, w.until, w.to - a]), this.verses);
      const key = JSON.stringify([from, Math.round(width), at(s.keys, from).fifths, to === s.measures, marks]) + prep.slice(from, to).map((p) => p.key).join('#');
      const frets = tab.size ? prep.slice(from, to).flatMap((_, i) => buckets[from + i].flatMap((e) => e.notes.map((n) => { const f = tab.get(noteKey(e.id, n.p)); return f ? `${f.string}.${f.fret}` : ''; }))).join() : '';
      let sys = this.cache.get(key + frets) ?? this.draw(s, prep, from, to, width, key + frets, head, tab);
      // On paper every line is drawn twice: once to measure it, then with the staves exactly as far apart as they need to be.
      if (page && sys.finish) { sys.finish(); sys = this.draw(s, prep, from, to, width, key + frets, head, tab, sys.real); }
      next.set(key + frets, sys);
      return sys;
    });
    this.cache = next;
    const els = this.systems.map((x) => x.el);
    // Take out old lines first, so the ones that stay are never moved.
    const keep = new Set<Element>(els);
    for (const c of [...this.host.children]) if (!keep.has(c)) c.remove();
    els.forEach((el, i) => { if (this.host.children[i] !== el) this.host.insertBefore(el, this.host.children[i] ?? null); });
    while (this.host.children.length > els.length) this.host.lastChild!.remove();
    for (const x of this.systems) x.el.style.height = x.height * x.scale * zoom + 'px';

    // Draw what can be seen now; fill in the rest between frames.
    clearTimeout(this.timer);
    const fm = Math.min(measureAt(st, focus), s.measures - 1);
    const near = lines.findIndex((l) => fm >= l.from && fm < l.to);
    const view = this.host.parentElement?.parentElement?.getBoundingClientRect();
    const waiting = this.systems.filter((x, i) => {
      if (!x.finish) return false;
      const r = x.el.getBoundingClientRect();
      if (!pageWidth && Math.abs(i - near) > 1 && view && (r.top > view.bottom || r.bottom < view.top)) return true;
      x.finish(); return false;
    });
    const some = () => {
      const t = performance.now();
      while (waiting.length && performance.now() - t < 10) waiting.shift()!.finish?.();
      if (waiting.length) this.timer = window.setTimeout(some, 8); else this.onDrawn();
    };
    if (waiting.length) this.timer = window.setTimeout(some, 30);
  }

  /** The chord symbols of a stretch, in ticks from its start and in the key the top staff reads. */
  private chordsIn(s: Score, a: number, b: number) {
    if (!s.chords) return [];
    const top = layout(s)[0], st = this.starts;
    return s.chords.filter((c) => c.t >= a && c.t < b).map((c) => ({ t: c.t - a, name: moveChord(c.name, keyShift(top, at(s.keys, measureAt(st, c.t)).fifths)) }));
  }
  /** The syllables of a stretch, with those from earlier lines that still carry on. */
  private sungIn(a: number, b: number) { return this.sung.filter((w) => w.start < b && (w.start >= a || (w.join === '_' ? w.to >= a : w.to > a))); }

  private draw(s: Score, prep: Prepared[], from: number, to: number, paper: number, key: string, head: (m: number, f: boolean) => number, tab: Map<string, Place>, real?: Reach): System {
    const el = document.createElement('div');
    el.className = 'system';
    const draw = document.createElement('div');
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    el.append(overlay, draw);

    const starts = this.starts, t0 = starts[from], t1 = starts[to];
    const lines = this.lines.filter((l) => l.start < t1 && l.end > t0);
    const signs = (s.signs ?? []).filter((x) => x.m < to && (x.to ?? x.m) >= from);
    const words0 = this.sungIn(t0, t1), chords = this.chordsIn(s, t0, t1), said = this.verses.filter(({ v, n }) => words0.some((w) => w.v === v && w.n === n));
    const line = (staff: number | null, ...kinds: string[]) => lines.some((l) => kinds.includes(l.kind) && (staff === null || l.staff === staff));

    // Leave room for whatever sticks out above, between and below the staves.
    const staves = layout(s), octaves = staves.map((x) => x.eight), groups = bands(staves), low = (i: number) => staves[i].first + staves[i].n - 1;
    const page = this.page, tall: number[][] = [], deep: number[][] = []; // the same for each measure on its own
    const hi = staves.map(() => 0), lo = staves.map(() => 0), dyn = staves.map((x) => line(x.i, 'cresc', 'dim'));
    let words = line(null, 'rit', 'accel');
    for (let m = from; m < to; m++) prep[m].view.voices.forEach((x, v, all) => {
      const k = staffOf(v), split = all[v ^ 1].some((i) => i.kind === 'note') || (!!staves[k].inst.kit && !layerOf(v));
      // Beams: stems grow to reach past the farthest note of the group, so mixed groups stand tall.
      const beat = (i: Item) => Math.floor(i.start / 480), reach = (i: Item): number => {
        const g = x.filter((q) => q.kind === 'note' && q.type <= 240 && beat(q) === beat(i)).map((q) => q.heads.map((h) => diatonic(h) - MIDDLE[q.clef!]));
        if (split || i.type > 240 || g.length < 2) return 0;
        const n = Math.log2(240 / i.type) + 3, off = g.flat().reduce((a, b) => a + b, 0);
        return off < 0 ? n : -n;
      };
      for (const i of x) if (i.kind === 'note') {
        const ds = i.heads.map(diatonic), marked = i.first && i.ev!.marks ? 3 * i.ev!.marks.filter((q) => !/^(roll|trem|shake)/.test(q)).length : 0;
        for (const q of (i.first && i.grace) || []) ds.push(diatonic(q) + 4);
        // With two voices the stems point outward and need headroom of their own.
        let h = Math.max(Math.max(...ds) + marked + (split && !layerOf(v) ? 6 : 0) + (i.tuplet && !(split && layerOf(v)) ? 3 : 0) + Math.max(0, reach(i)), i.tuplet && !(split && layerOf(v)) ? Math.min(...ds) + 11 : -99), l = Math.min(...ds) - marked - (split && layerOf(v) ? 6 : 0) + Math.min(0, reach(i));
        const mid = MIDDLE[i.clef!], hand = i.first ? fingers(i.ev!) : 0, low = hand > 0 && fingersUnder(staves[k], v, all[v ^ 1].some((q) => q.kind === 'note')); // the staff reaches four steps either side
        // Fingers go past the tip of the stem.
        if (hand) { const top = Math.max(...ds), deep = Math.min(...ds), stem = i.type < 1920 && !split ? (top + deep < mid * 2 ? 1 : -1) : 0; if (low) l = Math.min(l, mid - 4, stem < 0 ? deep - 7 : l) - 1 - hand * 2.4; else h = Math.max(h, mid + 4, stem > 0 ? top + 7 : h) + 1 + hand * 2.4; }
        hi[k] = Math.max(hi[k], h - mid - 4); lo[k] = Math.max(lo[k], mid - 4 - l);
        const a = (tall[m - from] ??= staves.map(() => 0)), b = (deep[m - from] ??= staves.map(() => 0));
        a[k] = Math.max(a[k], h - mid - 4); b[k] = Math.max(b[k], mid - 4 - l);
        if (i.first && i.ev!.dyn) dyn[k] = true;
        if (i.first && i.ev!.aTempo) words = true;
      }
    });
    if (real) {
      tall.splice(0, tall.length, ...real.tall); deep.splice(0, deep.length, ...real.deep);
      staves.forEach((_, i) => { hi[i] = Math.max(0, ...tall.map((q) => q[i])); lo[i] = Math.max(0, ...deep.map((q) => q[i])); });
    }
    const pedals = staves.map((x) => x.i === low(x.i) && lines.some((l) => l.kind === 'pedal' && low(l.staff) === x.i));
    for (const { i } of staves) {
      if (line(i, 'slur')) { hi[i] += 3; lo[i] += 3; }
      if (dyn[i] || pedals[i] || said.some(({ v }) => staffOf(v) === i)) lo[i] = Math.max(lo[i], 3);
    }
    // Long directions that would run into each other take turns on up to three rows.
    const says = new Map<string, number>(), saying = (i: number, row: number) => s.events.some((e) => says.get(e.id) === row && staffOf(e.v) === i), ends = new Map<string, number>();
    const across = (t: number) => { const m = measureAt(starts, t); let x = 0; for (let q = from; q < m; q++) x += prep[q].min; return x + (prep[m].min * (t - starts[m])) / (starts[m + 1] - starts[m]); };
    for (const e of s.events) if (e.text && e.start >= t0 && e.start < t1) {
      const x = across(e.start), k = staffOf(e.v), end = (r: number) => ends.get(k + '/' + r) ?? -1, free = [0, 1, 2].findIndex((r) => x >= end(r)), row = free < 0 ? 2 : free;
      says.set(e.id, row); ends.set(k + '/' + row, x + textWidth(e.text, SAY) + 18);
    }
    const stack = (...rows: [string, boolean][]) => rows.filter((r) => r[1]).map((r) => r[0]);
    const over = staves.map(({ i }) => stack(['oct', line(i, '8va', '15ma')], ['say0', saying(i, 0)], ['say1', saying(i, 1)], ['say2', saying(i, 2)], ...(i ? [] : [['chord', chords.length > 0], ['ending', signs.some((x) => x.kind === 'ending')], ['words', words || s.tempos.some((x) => x.m >= from && x.m < to)], ['nav', signs.some((x) => x.kind === 'segno' || x.kind === 'coda' || !!JUMPS[x.kind])], ['section', signs.some((x) => x.kind === 'section' && x.m >= from)]] as [string, boolean][])));
    const under = staves.map(({ i }) => stack(['octLow', line(i, '8vb', '15mb')], ...said.filter(({ v }) => staffOf(v) === i).map(({ v, n }): [string, boolean] => [`${v}.${n}`, true]), ['dyn', dyn[i]], ['pedal', pedals[i]]));
    const ROW = page ? 21 : 23;
    // Dynamics and pedal marks share one height, clear of the notes in the measures that have any.
    const marked = staves.map(({ i }) => Array.from({ length: to - from }, (_, q) => {
      const a = starts[from + q], b = starts[from + q + 1];
      return !page || prep[from + q].view.voices.some((x, v) => staffOf(v) === i && x.some((e) => e.kind === 'note' && e.first && (e.ev!.dyn || e.ev!.lyrics)))
        || lines.some((l) => l.start < b && l.end > a && l.kind !== 'slur' && (l.kind === 'pedal' ? pedals[i] && low(l.staff) === i : l.staff === i));
    }));
    if (page) staves.forEach(({ i }) => { if (under[i].length) lo[i] = Math.max(line(i, 'slur') ? 5 : 3, ...marked[i].map((x, q) => (x ? (deep[q]?.[i] ?? 0) + 0.8 : 0))); });
    // On paper a tempo mark only has to clear the notes under it, not the highest one on the line.
    const plainTempo = page && over[0].join() === 'words' && !words && !line(0, 'slur'), under0 = plainTempo ? Math.max(0, ...s.tempos.filter((x) => x.m >= from && x.m < to).map((x) => tall[x.m - from]?.[0] ?? 0)) : hi[0];
    const clear = Math.max(12, under0 * 5 + (page ? 11 : 14) + (line(0, 'slur') ? 8 : 0));
    // A section's box is taller than other rows, and stays clear of the measure number at the start of a line.
    const sect = over[0].indexOf('section'), lift = sect > 0 ? 9 : sect === 0 && from > 0 && signs.some((x) => x.kind === 'section' && x.m === from) ? Math.max(0, 35 - clear) : 0;
    /** How far the staff above hangs down plus how far this one reaches up. */
    const between = (i: number) => {
      const tabbed = !!tabTop[i - 1], n = tabbed ? 0 : under[i - 1].length;
      if (!page || over[i].length) return (tabbed ? 0 : lo[i - 1] * 5) + hi[i] * 5 + (page ? 20 : 48) + (n + over[i].length) * ROW;
      const slurs = (line(i - 1, 'slur') ? 12 : 0) + (line(i, 'slur') ? 12 : 0);
      return Math.max(0, ...Array.from({ length: to - from }, (_, q) => {
        const d = tabbed ? 0 : (deep[q]?.[i - 1] ?? 0) * 5, t = (tall[q]?.[i] ?? 0) * 5;
        return t + (n && marked[i - 1][q] ? Math.max(d + 14, lo[i - 1] * 5 + 16 + n * ROW) : d + 16);
      })) + slurs;
    };
    const rows: RowBox[] = [];
    // The tab goes under everything that belongs to the notes above it.
    const tabTop = staves.map(() => 0), tabs = (x: Staff) => (x.part.tab && !x.k ? stringsOf(x.part)?.length ?? 0 : 0);
    for (const x of staves) {
      const { i } = x, was = rows[i - 1];
      const y = !was ? Math.max(26, over[0].length ? clear + over[0].length * ROW + 10 + lift : hi[0] * 5 + 34)
        // Different instruments keep a little more distance than two hands do.
        : was.end + (page ? Math.max(x.k ? 62 : 74, between(i)) : Math.max((x.k ? 56 : 66) + ((tabTop[i - 1] ? 0 : under[i - 1].length) + over[i].length) * ROW, between(i)));
      if (tabs(x)) tabTop[i] = y + 40 + Math.max(31, lo[i] * 5 + 18) + under[i].length * ROW;
      rows.push({ y, end: tabTop[i] ? tabTop[i] + (tabs(x) - 1) * TAB_GAP : y + 40 });
    }
    const end = staves.length - 1, height = rows[end].end + (tabTop[end] ? 26 : Math.max(26, lo[end] * 5 + 34) + under[end].length * ROW);
    /** Baseline for a row of symbols; rows are numbered outward from the staff. */
    const up = (i: number, n: string) => rows[i].y - (i ? Math.max(10, hi[i] * 5 + 12) : clear) - over[i].indexOf(n) * ROW - (n === 'section' ? lift : 0);
    const down = (i: number, n: string) => rows[i].y + 40 + lo[i] * 5 + (i === end && !tabTop[i] ? 22 : 20) + under[i].indexOf(n) * ROW;
    const indent = nameRoom(s, from === 0, page);

    const alone = to - from === 1, mins = prep.slice(from, to).map((p, i) => ((alone && this.tights.get(p.key)) || p.min) + head(from + i, i === 0)), total = mins.reduce((a, b) => a + b, 0);
    // A measure too full for the page is drawn wider and then shrunk to fit.
    const width = Math.max(paper, total * (page ? SQUEEZE : 1) + 34 + indent), sys: System = { key, el, overlay, width, height, scale: paper / width, heads: [], boxes: [], rows, traces: [], finish: null };
    sys.finish = () => {
    sys.finish = null;
    const left = 18 + indent, usable = width - left - 16;
    // The last line is allowed to stay short rather than stretch out.
    const stretch = to === s.measures && total < usable * 0.6 ? Math.min(usable / total, 1.35) : usable / total;

    const renderer = new Renderer(draw, Renderer.Backends.SVG);
    renderer.resize(width, height);
    const ctx = renderer.getContext();
    ctx.setFillStyle('currentColor'); ctx.setStrokeStyle('currentColor'); // follows light and dark
    const { heads, boxes } = sys;
    const ties: { v: number; m: number; i: number }[] = [];
    const spots = new Map<string, Spot>();
    const builts: Built[] = [];
    let x = left;
    for (let m = from; m < to; m++) {
      const i = m - from, w = mins[i] * stretch;
      const time = at(s.times, m), fifths = at(s.keys, m).fifths;
      let tail = 0;
      // A repeat that starts on the same spot takes the place of a double line.
      const double = signs.some((q) => q.kind === 'double' && q.m === m) && !(m + 1 < to && signs.some((q) => q.kind === 'repeatStart' && q.m === m + 1));
      const staffs = rows.map(({ y }, k) => {
        const stave = new Stave(x, y, w, { spaceAboveStaffLn: 0, spaceBelowStaffLn: 0, clef: prep[m].view.clefs[k] });
        if (i === 0) stave.addClef(prep[m].view.clefs[k], undefined, EIGHT[octaves[k]]);
        const next = endClef(prep, m, k);
        if (next) { stave.addEndClef(next, 'small', EIGHT[octaves[k]]); tail = 24; }
        const changed = s.keys.findIndex((q) => q.m === m), own = (f: number) => KEYS[f + keyShift(staves[k], f)];
        if ((i === 0 || changed >= 0) && !staves[k].inst.kit) stave.addKeySignature(own(fifths), changed > 0 ? own(s.keys[changed - 1].fifths) : undefined); // drums have no key
        if (s.times.some((t) => t.m === m)) stave.addTimeSignature(`${time.num}/${time.den}`);
        const sign = (kind: string) => signs.some((x) => x.kind === kind && x.m === m);
        if (sign('repeatStart')) { stave.setBegBarType(Barline.type.REPEAT_BEGIN); (stave.getModifiers()[0] as Barline).setWidth(10); }
        if (sign('repeatEnd')) stave.setEndBarType(Barline.type.REPEAT_END);
        else if (double) stave.setEndBarType(Barline.type.DOUBLE);
        else if (sign('final') || (m === s.measures - 1 && !sign('double'))) stave.setEndBarType(Barline.type.END);
        return stave;
      });
      const tempo = s.tempos.find((t) => t.m === m);
      Stave.formatBegModifiers(staffs);
      for (const stv of staffs) stv.setContext(ctx).draw();
      if (tempo) {
        // Over the time signature when there is one, else over the first beat.
        const tx = i === 0 && !s.times.some((q) => q.m === m) ? staffs[0].getNoteStartX() - 4 : i === 0 ? staffs[0].getNoteStartX() - 26 : x + 4, ty = up(0, 'words');
        ctx.save(); ctx.setFillStyle('currentColor'); ctx.setFont('Leland', 22); ctx.fillText('\uECA5', tx, ty); const w = ctx.measureText('\uECA5').width;
        ctx.setFont('Edwin, serif', 16.5, 'bold'); ctx.fillText(`= ${tempo.bpm}`, tx + w + 5, ty); ctx.restore();
      }
      const here = (...k: string[]) => signs.some((x) => x.m === m && k.includes(x.kind));
      const last = here('repeatEnd', 'final') || (m === s.measures - 1 && !here('double')) ? 'final' : double ? 'double' : 'plain';
      tail += here('repeatEnd') ? REACH.repeatEnd : REACH[last];
      const start = here('repeatStart') ? staffs[0].getModifiers()[0].getX() : null;
      if (i === 0 && staves.length > 1) new StaveConnector(staffs[0], staffs[staffs.length - 1]).setType('singleLeft').setContext(ctx).draw();
      for (const g of groups) {
        const connect = (a: Staff, b: Staff, t: string) => new StaveConnector(staffs[a.i], staffs[b.i]).setType(t as never).setContext(ctx).draw();
        // An organ's brace holds the two manuals; the pedals stand on their own.
        const hands = g[0].inst.staves.length === 3 && g.length === 3 ? g.slice(0, 2) : g;
        if (hands.length > 1) { if (i === 0) connect(hands[0], hands[hands.length - 1], 'brace'); const a = staffs[hands[0].i], b = staffs[hands[hands.length - 1].i]; barLines(ctx, x + w, a.getBarlineBounds().topY, b.getBarlineBounds().botY, last); if (start !== null) barLines(ctx, start, a.getBarlineBounds().topY, b.getBarlineBounds().botY, 'start'); }
      }
      if (i === 0 && partsOf(s).length > 1) for (const g of groups) {
        const words = partName(s, g[0].pi, from > 0), mid = (rows[g[0].i].y + rows[g[g.length - 1].i].end) / 2;
        ctx.save(); ctx.setFont('Edwin, serif', from ? 11 : 13); ctx.setFillStyle('currentColor');
        const two = wrapName(words); two.forEach((t, n) => ctx.fillText(t, left - (g.length > 1 ? 21 : 14) - ctx.measureText(t).width, mid + 4 + (n - (two.length - 1) / 2) * 14)); ctx.restore();
      }
      if (i === 0 && m > 0) {
        ctx.save(); if (page) { ctx.setFont('Edwin, serif', 12.5, 'normal', 'italic'); ctx.setFillStyle('currentColor'); } else { ctx.setFont('system-ui, sans-serif', 11); ctx.setFillStyle('#7b7f86'); }
        ctx.fillText(String(m + 1), page ? x : x + 2, rows[0].y - 17); ctx.restore();
      }

      const b = build(prep[m].view, beatLen(time), starts[m + 1] - starts[m], staves);
      builts.push(b);
      const nx = staffs[0].getNoteStartX();
      spread(b, Math.max(30, x + w - nx - 14 - tail), cuesOf(prep[m].view, this.chordsIn(s, starts[m], starts[m + 1])));
      b.voices.forEach((vo) => vo.setStave(staffs[(vo as Voice & { staff: number }).staff]).draw(ctx));
      b.beams.forEach((q) => q.setContext(ctx).draw());
      b.tuplets.forEach((q) => q.setContext(ctx).draw());

      const gaps: Gap[] = [], points = new Map<number, number>();
      prep[m].view.voices.forEach((items, v) => items.forEach((it, k) => {
        const n = b.notes[v][k];
        if (it.wholeMeasure) return;
        const nxAbs = n.getAbsoluteX();
        points.set(it.start, Math.min(points.get(it.start) ?? Infinity, nxAbs));
        if (it.kind !== 'note') return;
        const ys = n.getYs(), hs = b.heads[v][k];
        if (it.first) {
          const stem = it.type < 1920 ? n.getStemExtents() : null, tips = stem ? [stem.topY, stem.baseY] : [];
          const split = prep[m].view.voices[v ^ 1].some((q) => q.kind === 'note'), room = markRoom(it.ev!, split ? layerOf(v) === 1 : n.getStemDirection() === 1, layerOf(v) === 1), count = fingers(it.ev!), under = fingersUnder(staves[staffOf(v)], v, split), row = rows[staffOf(v)], loud = it.ev!.marks?.some((q) => /accent|marcato|portato|fermata/.test(q));
          const top = Math.min(...ys, ...tips), bottom = Math.max(...ys, ...tips), high = Math.min(top - (tips.length && n.getStemDirection() === 1 ? 0 : 5) - room.roomAbove, row.y - (it.ev!.marks?.some((q) => ORN[q]) ? 22 : room.roomAbove && loud ? 14 : 0)) - 4, deep = Math.max(bottom + (tips.length && n.getStemDirection() !== 1 ? 0 : 5) + room.roomBelow, row.y + 40 + (room.roomBelow && loud ? 14 : 0)) + 4 + FINGER;
          if (count) { if (under) room.roomBelow = deep + (count - 1) * FINGER_GAP - bottom; else room.roomAbove = top - (high - (count - 1) * FINGER_GAP - FINGER); }
          const wave = n.getModifiers().find((q): q is RollRoom => q instanceof RollRoom), prev = it.shake === 1 ? spots.get(items[k - 1]?.ev?.id ?? '') : undefined;
          spots.set(it.ev!.id, { m, stem: !!stem, beamed: !!(n as StaveNote).getBeam?.(), item: it, rollX: wave?.at, fingerY: under ? deep : high, under, x: nxAbs + 6, top: Math.min(...ys, ...tips), bottom: Math.max(...ys, ...tips), headTop: Math.min(...ys), headBottom: Math.max(...ys), up: !!stem && n.getStemDirection() === 1, ...room, v, ev: it.ev! });
          if (prev) prev.next = spots.get(it.ev!.id);
        }
        const part = (id: unknown) => draw.querySelector(`[id="vf-${id}"]`) ?? undefined, chord = part(n.getAttribute('id'));
        hs.forEach((h, j) => heads.push({ key: noteKey(it.ev!.id, h.p), id: it.ev!.id, p: h.p, v: v as VoiceId, m, tick: it.start, x: nxAbs + 6, y: ys[j], el: part((n as StaveNote).noteHeads?.[j]?.getAttribute('id')), chord, of: hs.length }));
        const ty = tabTop[staffOf(v)];
        if (ty && it.first) hs.forEach((h) => {
          const f = tab.get(noteKey(it.ev!.id, h.p)); if (!f || h.tieFrom) return;
          const t = f.string < 0 ? '?' : String(f.fret), q = staves[staffOf(v)], open = stringsOf(q.part)!, string = f.string >= 0 ? f.string : h.p < Math.min(...open) ? open.length - 1 : 0, y = ty + string * TAB_GAP;
          ctx.save(); ctx.setFont('Edwin, serif', 12.5, 'bold');
          const tw = ctx.measureText(t).width;
          gaps.push({ k: staffOf(v), string, a: nxAbs + 6 - tw / 2 - 1.5, b: nxAbs + 6 + tw / 2 + 1.5 });
          ctx.setFillStyle(h.color ?? 'currentColor'); ctx.fillText(t, nxAbs + 6 - tw / 2, y + 4.4); ctx.restore();
          heads.push({ key: noteKey(it.ev!.id, h.p), id: it.ev!.id, p: h.p, v, m, tick: it.start, x: nxAbs + 6, y });
        });
        if (hs.some((h) => h.tieTo || h.tieFrom)) ties.push({ v, m, i: k });
      }));
      for (const q of staves) if (tabTop[q.i]) this.tabLines(ctx, x, w, rows[q.i].y, tabTop[q.i], tabs(q), i === 0, last, start, gaps.filter((g) => g.k === q.i));
      if (!points.has(0)) points.set(0, nx + 6);
      boxes.push({ m, x0: x, x1: x + w, points: [...points].map(([t, px]) => ({ t, x: px })).sort((a, q) => a.t - q.t) });
      x += w;
    }

    for (const t of ties) {
      const items = prep[t.m].view.voices[t.v], b = builts[t.m - from];
      const hs = b.heads[t.v][t.i], note = b.notes[t.v][t.i] as StaveNote;
      const tie = (firstNote: StaveNote | null, lastNote: StaveNote | null, pairs: [number, number][], color?: string) => {
        if (!pairs.length) return;
        const q = new StaveTie({ firstNote, lastNote, firstIndexes: pairs.map((x) => x[0]), lastIndexes: pairs.map((x) => x[1]) } as never);
        Object.assign(q.renderOptions, { cp1: 9, cp2: 14 }); // a little fuller in the middle
        q.setStyle({ fillStyle: color ?? 'currentColor', strokeStyle: color ?? 'currentColor' });
        q.setContext(ctx).draw();
      };
      const same = t.i + 1 < items.length, nb = same ? b : builts[t.m + 1 - from], j = same ? t.i + 1 : 0;
      hs.forEach((h, k) => {
        if (h.tieTo) {
          const to = nb ? nb.heads[t.v][j]?.findIndex((x) => x.p === h.p) ?? -1 : -1;
          tie(note, nb && to >= 0 ? (nb.notes[t.v][j] as StaveNote) : null, [[k, to >= 0 ? to : k]], h.color);
        }
        if (h.tieFrom && t.i === 0 && t.m === from) tie(null, note, [[k, k]], h.color);
      });
    }

    drawSymbols(ctx, { staves, say: says, traces: sys.traces, lines, sung: words0, chords: chords.map((c) => ({ ...c, t: c.t + t0 })), signs, boxes, spots, up, down, low, t0, t1, from, to, xAt: (tick) => {
      const box = boxes[Math.min(boxes.length - 1, Math.max(0, measureAt(starts, tick) - from))];
      return this.tickX(this.curve(box), tick - starts[box.m]);
    } });

    if (page) {
      const blank = () => Array.from({ length: to - from }, () => staves.map(() => 0)), r = (sys.real = { tall: blank(), deep: blank() });
      for (const p of spots.values()) {
        const q = measureAt(starts, p.ev.start) - from, k = staffOf(p.v), y = rows[k].y; if (!r.tall[q]) continue;
        const three = prep[from + q].view.voices[p.v].some((x) => x.tuplet) ? 14 : 0;
        r.tall[q][k] = Math.max(r.tall[q][k], (y - p.top + p.roomAbove + three) / 5); r.deep[q][k] = Math.max(r.deep[q][k], (p.bottom + p.roomBelow - y - 40) / 5);
      }
    }
    const svg = draw.querySelector('svg')!;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.removeAttribute('width'); svg.removeAttribute('height');
    svg.style.width = '100%'; svg.style.height = '100%';
    draw.style.width = ''; // the library pins a pixel width, which would defeat zoom
    draw.className = 'ink';
    };
    return sys;
  }

  /** The lines under a guitar staff, one per string, tied to the notes above by the bar line. */
  private tabLines(ctx: RenderContext, x: number, w: number, y: number, top: number, n: number, first: boolean, end: BarKind, start: number | null, gaps: Gap[]) {
    const foot = top + (n - 1) * TAB_GAP;
    ctx.save(); ctx.setFillStyle('currentColor');
    for (let k = 0; k < n; k++) {
      // The line stops either side of each number, so the number is easy to read.
      let from = x;
      const run = (to: number) => { if (to > from) ctx.fillRect(from, top + k * TAB_GAP - 0.4, to - from, 0.8); };
      for (const g of gaps.filter((q) => q.string === k).sort((p, q) => p.a - q.a)) { run(g.a); from = Math.max(from, g.b); }
      run(x + w);
    }
    if (first) { barLines(ctx, x, y, foot, 'plain'); ctx.setFont('Leland', n > 4 ? 32 : 30); ctx.fillText(n > 4 ? '\uE06D' : '\uE06E', x + 6, (top + foot) / 2); }
    barLines(ctx, x + w, y, foot, end); if (start !== null) barLines(ctx, start, y, foot, 'start');
    ctx.restore();
  }

  /** Where a measure's line is, to keep it in place while sizes change. */
  topOf(m: number): number | null { return this.systems.find((x) => x.boxes.some((b) => b.m === m))?.el.getBoundingClientRect().top ?? null; }

  /** What is under the finger? Generous, because fingers are wide. */
  hit(clientX: number, clientY: number): { head?: HeadBox; m: number; tick: number; staff: number; far: number } | null {
    for (const sys of this.systems) {
      const r = sys.el.getBoundingClientRect();
      if (clientY < r.top || clientY > r.bottom) continue;
      sys.finish?.();
      const z = this.zoom * sys.scale, x = (clientX - r.left) / z, y = (clientY - r.top) / z;
      const box = sys.boxes.find((b) => x < b.x1) ?? sys.boxes[sys.boxes.length - 1];
      let head: HeadBox | undefined, best = 18;
      for (const h of sys.heads) {
        const d = Math.hypot((h.x - x) * 0.9, h.y - y);
        if (d < best) { best = d; head = h; }
      }
      let staff = 0; while (staff + 1 < sys.rows.length && y > (sys.rows[staff].end + sys.rows[staff + 1].y) / 2) staff++;
      return { head, m: box.m, tick: this.xToTick(box, x), staff, far: head ? best * z : Infinity };
    }
    return null;
  }
  /** The line (8va, pedal, slur…) under the finger, unless a note is closer. */
  lineAt(clientX: number, clientY: number): { id: string; kind: LineKind | Tag } | null {
    const h = this.hit(clientX, clientY), sys = h && this.systems.find((q) => q.boxes.some((b) => b.m === h.m)); if (!sys) return null;
    const r = sys.el.getBoundingClientRect(), z = this.zoom * sys.scale, x = (clientX - r.left) / z, y = (clientY - r.top) / z;
    let best = Math.min(15, h.far), out: Trace | null = null;
    for (const t of sys.traces) for (let i = 1; i < t.pts.length; i++) {
      const [ax, ay] = t.pts[i - 1], [bx, by] = t.pts[i], f = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
      const d = Math.hypot(x - ax - f * (bx - ax), y - ay - f * (by - ay)) * z; if (d < best) { best = d; out = t; }
    }
    return out;
  }
  /** Every note's place on the page, in reading order. */
  notePlaces(): { id: string; line: number; x: number; staff: number }[] {
    const seen = new Set<string>();
    return this.systems.flatMap((sys, line) => { sys.finish?.(); return [...sys.heads].sort((a, b) => a.x - b.x).filter((h) => !seen.has(h.id) && seen.add(h.id)).map((h) => ({ id: h.id, line, x: h.x, staff: staffOf(h.v) })); });
  }
  /** Where a drag of a line starts from: for an end, its tip; for the whole line, the first note it covers in this system and the middle of its staff. */
  lineStart(id: string, end: 'first' | 'last' | '', clientX: number, clientY: number, covers: Set<string>): { x: number; y: number; over?: string } | null {
    const p = this.point(clientX, clientY), sys = p && this.systems[p.line], t = sys?.traces.find((q) => q.id === id); if (!sys || !t) return null;
    const r = sys.el.getBoundingClientRect(), z = this.zoom * sys.scale, row = sys.rows[t.staff], mid = r.top + (row.y + 20) * z;
    if (end) return { x: r.left + (end === 'first' ? t.pts[0][0] - RING : t.pts[t.pts.length - 1][0] + RING) * z, y: mid };
    const h = sys.heads.filter((q) => covers.has(q.id)).reduce<HeadBox | null>((a, b) => (a && a.x <= b.x ? a : b), null);
    return h && { x: r.left + h.x * z, y: mid, over: h.id };
  }
  /** Where a drag is: which line, how far along it, and on which staff. Past the edges, the nearest there is. */
  point(clientX: number, clientY: number): Point | null {
    let best: Point | null = null, far = Infinity;
    this.systems.forEach((sys, line) => {
      const r = sys.el.getBoundingClientRect(), d = Math.max(0, r.top - clientY, clientY - r.bottom);
      if (d >= far) return;
      const z = this.zoom * sys.scale, y = (clientY - r.top) / z;
      let staff = 0; while (staff + 1 < sys.rows.length && y > (sys.rows[staff].end + sys.rows[staff + 1].y) / 2) staff++;
      far = d; best = { line, x: (clientX - r.left) / z, staff };
    });
    return best;
  }
  /** The notes from one point to another, read like text: along the line and on to the next, on these staves only. */
  between(a: Point, b: Point, staves: [number, number]): Set<string> {
    if (a.line > b.line || (a.line === b.line && a.x > b.x)) [a, b] = [b, a];
    const out = new Set<string>();
    for (let i = a.line; i <= b.line; i++) {
      const sys = this.systems[i]; sys.finish?.();
      for (const h of sys.heads) {
        const k = staffOf(h.v);
        if (k >= staves[0] && k <= staves[1] && (i > a.line || h.x > a.x - 9) && (i < b.line || h.x < b.x + 9)) out.add(h.key);
      }
    }
    return out;
  }
  private curve(b: MeasureBox) {
    const len = this.starts[b.m + 1] - this.starts[b.m];
    return [...b.points, { t: len, x: Math.max(b.x1 - 6, b.points[b.points.length - 1].x + 8) }];
  }
  private xToTick(b: MeasureBox, x: number): number {
    const c = this.curve(b), len = c[c.length - 1].t;
    let best = 0, d = Infinity;
    // Snap to where notes already are, or to eighths in the open.
    const marks = new Set([...b.points.map((p) => p.t)]);
    for (let t = 0; t < len; t += 240) marks.add(t);
    for (const t of marks) { const e = Math.abs(this.tickX(c, t) - x); if (e < d) { d = e; best = t; } }
    return this.starts[b.m] + best;
  }
  private tickX(c: { t: number; x: number }[], t: number): number {
    let i = 0;
    while (i < c.length - 2 && c[i + 1].t <= t) i++;
    const f = (t - c[i].t) / (c[i + 1].t - c[i].t);
    return c[i].x + Math.min(1, Math.max(0, f)) * (c[i + 1].x - c[i].x);
  }

  /** Set by overlay: null unless the selection is an unbroken stretch of two notes or more. */
  stretch: Stretch | null = null;
  private stretchOf: Set<string> | null = null;
  private bands: { line: number; staff: number; x0: number; x1: number; y0: number; y1: number }[] = [];
  /** Works out the band behind the selected notes. Notes picked one by one with others between them get none. */
  private measureBands(sel: Set<string>) {
    this.stretch = null; this.bands = [];
    if (sel.size < 2) return;
    const all = this.systems.flatMap((sys, line) => sys.heads.map((h) => ({ h, line, staff: staffOf(h.v), on: sel.has(h.key) })));
    const before = (p: { line: number; h: HeadBox }, q: { line: number; h: HeadBox }) => p.line < q.line || (p.line === q.line && p.h.x < q.h.x - 0.5);
    for (const staff of new Set(all.filter((q) => q.on).map((q) => q.staff))) {
      const mine = all.filter((q) => q.staff === staff), on = mine.filter((q) => q.on);
      const a = on.reduce((p, q) => (before(q, p) ? q : p)), b = on.reduce((p, q) => (before(p, q) ? q : p));
      if (mine.some((q) => !q.on && !before(q, a) && !before(b, q))) { this.bands = []; return; }
      for (let line = a.line; line <= b.line; line++) {
        const sys = this.systems[line], row = sys.rows[staff], here = on.filter((q) => q.line === line).map((q) => q.h); if (!sys.boxes.length) continue;
        const xs = here.map((h) => h.x), ys = here.map((h) => h.y), first = Math.min(...sys.boxes[0].points.map((p) => p.x)), last = sys.boxes[sys.boxes.length - 1].x1;
        this.bands.push({ line, staff, x0: line === a.line ? Math.min(...xs) - 15 : first - 15, x1: line === b.line ? Math.max(...xs) + 15 : last - 3, y0: Math.min(row.y, ...ys.map((y) => y - 7)) - 5, y1: Math.max(row.y + 40, ...ys.map((y) => y + 7)) + 5 });
      }
    }
    if (!this.bands.length) return;
    const p = this.bands.reduce((p, q) => (q.line < p.line || (q.line === p.line && q.x0 < p.x0) ? q : p)), q = this.bands.reduce((p, q) => (q.line > p.line || (q.line === p.line && q.x1 > p.x1) ? q : p));
    if (p.line === q.line && q.x1 - p.x0 < 34) return void (this.bands = []); // a single chord
    const staves = this.bands.map((x) => x.staff), sys = this.systems[p.line], z = this.zoom * sys.scale, top = this.bands.filter((x) => x.line === p.line), box = sys.el, end = this.systems[q.line], ez = this.zoom * end.scale;
    this.stretch = {
      a: { line: p.line, x: p.x0 + 15, staff: Math.min(...staves) }, b: { line: q.line, x: q.x1 - 15, staff: Math.max(...staves) },
      left: p.x0 * z, right: Math.max(...top.map((x) => x.x1)) * z, top: box.offsetTop + Math.min(...top.map((x) => x.y0)) * z, bottom: end.el.offsetTop + Math.max(...this.bands.filter((x) => x.line === q.line).map((x) => x.y1)) * ez,
    };
  }

  /** Paint the cursor, selection and take highlight over the music. */
  overlay(o: { cursor: number | null; staves: [number, number] | null; sel: Set<string>; fresh?: Set<string>; playhead?: boolean; follow?: number | null; held?: string; ghost?: Ghost | null }): HTMLElement | null {
    const last = this.starts.length - 2;
    const cm = o.cursor === null ? -1 : Math.min(measureAt(this.starts, o.cursor), last);
    let caret: HTMLElement | null = null; const fm = o.follow == null ? -1 : Math.min(measureAt(this.starts, o.follow), last);
    const old = this.systems.some((x) => x.shown !== o.sel && !x.finish);
    if (old || this.stretchOf !== o.sel) { this.stretchOf = o.sel; this.measureBands(o.sel); }
    for (const [line, sys] of this.systems.entries()) {
      const z = this.zoom * sys.scale, parts: HTMLElement[] = [];
      const add = (cls: string, x: number, y: number, w: number, h: number) => {
        const d = document.createElement('div');
        d.className = cls;
        d.style.cssText = `left:${x * z}px;top:${y * z}px;width:${w * z}px;height:${h * z}px`;
        parts.push(d); return d;
      };
      const box = sys.boxes.find((b) => b.m === cm);
      if (box && o.cursor !== null) {
        const x = this.tickX(this.curve(box), o.cursor - this.starts[cm]);
        const [a, b] = o.staves ?? [0, sys.rows.length - 1];
        const y0 = sys.rows[Math.min(a, sys.rows.length - 1)].y - 12, y1 = sys.rows[Math.min(b, sys.rows.length - 1)].end + 12;
        if (!o.playhead) add('here', box.x0, sys.rows[Math.min(a, sys.rows.length - 1)].y - 7, box.x1 - box.x0, y1 - y0 - 10);
        caret = add(o.playhead ? 'caret playhead' : 'caret', x - 3, y0, 2, y1 - y0);
      }
      // Where the video is, next to the marker where notes go.
      const heard = sys.boxes.find((b) => b.m === fm);
      if (heard) { const y0 = sys.rows[0].y - 12, h = sys.rows[sys.rows.length - 1].end + 12 - y0; add('heard', heard.x0, y0 + 5, heard.x1 - heard.x0, h - 10); add('caret playhead follow', this.tickX(this.curve(heard), o.follow! - this.starts[fm]) - 3, y0, 2, h); }
      const bands = this.bands.filter((b) => b.line === line);
      for (const b of bands) add('band', b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
      const grip = (cls: string, x: number, bs: typeof bands) => { const y = (Math.min(...bs.map((b) => b.y0)) + Math.max(...bs.map((b) => b.y1))) / 2 * z; add('grip ' + cls, x, 0, 0, 0).style.top = y + 'px'; };
      const { stretch } = this;
      if (stretch?.a.line === line) grip('first', stretch.a.x - 15, bands);
      if (stretch?.b.line === line) grip('last', stretch.b.x + 15, bands);
      if (o.sel.size || o.fresh?.size) for (const h of sys.heads) {
        if (o.sel.has(h.key)) add(bands.length ? 'halo in' : 'halo', h.x - 10, h.y - 8, 20, 16);
        else if (o.fresh?.has(h.id)) add('halo fresh', h.x - 9, h.y - 7, 18, 14);
      }
      for (const t of sys.traces) {
        t.el.classList.toggle('chosen', t.id === o.held); t.el.classList.toggle('moving', t.id === o.held && !!o.ghost);
        if (t.id !== o.held || o.ghost) continue;
        const ys = t.pts.map((q) => q[1]), [x0, y0] = t.pts[0], [x1, y1] = t.pts[t.pts.length - 1], top = Math.min(...ys) - 12;
        if (t.opens) add('grip end first', x0 - RING, y0, 0, 0);
        if (t.closes) add('grip end last', x1 + RING, y1, 0, 0);
        add('linehold', x0, top, x1 - x0, Math.max(...ys) + 12 - top);
      }
      if (o.ghost) {
        const on = sys.heads.filter((h) => o.ghost!.ids.has(h.id)), xs = on.map((h) => h.x), was = this.systems.flatMap((q) => q.traces.filter((t) => t.id === o.held).map((t) => t.pts[0][1] - q.rows[t.staff].y))[0] ?? -16;
        for (const h of on) add('halo', h.x - 10, h.y - 8, 20, 16);
        if (on.length) { const d = add('ghost', Math.min(...xs) - 12, sys.rows[o.ghost.staff].y + was, Math.max(...xs) - Math.min(...xs) + 24, 0); d.dataset.name = o.ghost.name; }
      }
      sys.overlay.replaceChildren(...parts);
      if (sys.shown !== o.sel && !sys.finish) {
        sys.shown = o.sel;
        for (const e of sys.lit ?? []) e.classList.remove('chosen');
        const on = sys.heads.filter((h) => h.el && o.sel.has(h.key)), count = new Map<Element, number>();
        for (const h of on) if (h.chord) count.set(h.chord, (count.get(h.chord) ?? 0) + 1);
        // A whole chord turns blue with its stem and signs; one note out of it, just the head. Over a band the heads are enough.
        sys.lit = on.flatMap((h) => (h.chord && !this.stretch && count.get(h.chord) === h.of ? [h.chord] : [h.el!]));
        for (const e of sys.lit) e.classList.add('chosen');
      }
    }
    return caret;
  }
}
