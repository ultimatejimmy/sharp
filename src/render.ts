// Draws the score. Each line of music is its own SVG, cached by content, so an
// edit only redraws the line it is on - that keeps a tablet responsive.
import { Accidental, Articulation, Barline, Beam, ClefNote, Dot, Formatter, GhostNote, GraceNote, GraceNoteGroup, Modifier, NoteSubGroup, Ornament, Renderer, type RenderContext, Stave, StaveConnector, StaveNote, StaveTie, Tuplet, Voice, type StemmableNote } from 'vexflow';
import { at, beatLen, clefAt, endOf, layerOf, measureAt, measureStarts, noteKey, placedLines, staffOf, type Clef, type Dyn, type Ev, type Mark, type Placed, type Score, type VoiceId } from './model';
import { JUMPS } from './export/musicxml';
import { OCTAVES, context, notateMeasure, spell, type Head, type Item, type MeasureView } from './notate';

const DUR: Record<number, string> = { 1920: 'w', 960: 'h', 480: 'q', 240: '8', 120: '16', 60: '32', 30: '64' };
const ARTIC: Partial<Record<Mark, string[]>> = { staccato: ['a.'], staccatissimo: ['av'], tenuto: ['a-'], portato: ['a.', 'a-'], accent: ['a>'], marcato: ['a^'], fermata: ['a@a'] };
const ORN: Partial<Record<Mark, string>> = { trill: 'tr', mordent: 'mordent', lowerMordent: 'mordentInverted', turn: 'turn' };
/** Music-font characters, shared with the buttons. */
export const DYN_GLYPH: Record<Dyn, string> = { ppp: '\uE52A', pp: '\uE52B', p: '\uE520', mp: '\uE52C', mf: '\uE52D', f: '\uE522', ff: '\uE52F', fff: '\uE530', sfz: '\uE539', fp: '\uE534' };
const KEYS: Record<string, string> = { '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F', '0': 'C', '1': 'G', '2': 'D', '3': 'A', '4': 'E', '5': 'B', '6': 'F#', '7': 'C#' };
const STEP: Record<string, number> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const diatonic = (h: { octave: number; step: string }) => h.octave * 7 + STEP[h.step];
/** The middle line of each clef, counted in white keys like diatonic(). */
const MIDDLE: Record<Clef, number> = { treble: 34, bass: 22 };

export interface HeadBox { key: string; id: string; p: number; v: VoiceId; m: number; tick: number; x: number; y: number }
interface MeasureBox { m: number; x0: number; x1: number; points: { t: number; x: number }[] }
interface System {
  /** scale: below 1 when one crowded measure is squeezed to fit. All positions here are before scaling. */
  key: string; el: HTMLElement; overlay: HTMLElement; width: number; height: number; scale: number;
  heads: HeadBox[]; boxes: MeasureBox[]; trebleY: number; bassY: number;
  finish: (() => void) | null; // set while the line is still a blank placeholder
}
interface Prepared { view: MeasureView; key: string; min: number }
interface Remembered { evs: Ev[]; start: number; num: number; den: number; fifths: number; rests: boolean; sig: string; out: Prepared }

/** Space the notes over the room there is. The library can overshoot by half in crowded measures, so pull those back in. */
function spread(b: Built, room: number) {
  b.formatter.format(b.voices, room);
  const { list, map } = b.formatter.getTickContexts()!, all = list.map((t) => map[t]), first = all[0].getX(), last = all[all.length - 1];
  const most = room - last.getMetrics().notePx - last.getMetrics().totalRightPx - 4;
  if (all.length > 1 && last.getX() > most && most > first) { const f = (most - first) / (last.getX() - first); for (const c of all) c.setX(first + (c.getX() - first) * f); }
}
const itemKey = (i: Item) => `${i.kind[0]}${i.start},${i.type},${i.dots},${i.tuplet}${i.ratio?.[0] ?? ''}${i.first ? 'f' : ''}${i.first && (i.ev!.marks || i.ev!.dyn || i.ev!.grace || i.ev!.aTempo) ? JSON.stringify([i.ev!.marks, i.ev!.dyn, i.ev!.grace, i.grace, i.ev!.aTempo]) : ''}${i.wholeMeasure ? 'W' : ''}${i.clef === 'bass' ? 'B' : 'T'}${i.turn ? '!' : ''}${i.ev?.id ?? ''}` +
  i.heads.map((h) => `${h.step}${h.alter}${h.octave}${h.accidental ?? ''}${h.color ?? ''}${h.tieFrom ? '<' : ''}${h.tieTo ? '>' : ''}`).join('/');

/** A clef that takes over at the bar line is printed just before it, unless the music is over. */
const endClef = (prep: Prepared[], m: number, staff: number) => (m + 1 < prep.length ? prep[m].view.ends[staff] : null);

export async function loadFonts() {
  await Promise.all(['Bravura', 'Academico'].map((f) => document.fonts.load(`30px ${f}`).catch(() => [])));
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

interface Built { voices: Voice[]; notes: (StemmableNote | StaveNote)[][]; beams: Beam[]; tuplets: Tuplet[]; formatter: Formatter; heads: Head[][][] }

function build(view: MeasureView, beat: number, len: number, fifths: number): Built {
  const voices: Voice[] = [], notes: Built['notes'] = [], beams: Beam[] = [], tuplets: Tuplet[] = [], heads: Head[][][] = [];
  view.voices.forEach((items, v) => {
    notes[v] = []; heads[v] = [];
    if (!items.length) return;
    const other = view.voices[v ^ 1].some((i) => i.kind === 'note');
    const two = other && items.some((i) => i.kind === 'note');
    const stem = layerOf(v) ? -1 : 1;
    items.forEach((it, i) => {
      const clef = it.clef!;
      const duration = DUR[it.type];
      let n: StaveNote | GhostNote;
      if (it.kind === 'hidden') n = new GhostNote({ duration, dots: it.dots });
      else if (it.kind === 'rest') {
        const shift = two ? (layerOf(v) ? -4 : 4) : 0;
        const pos = 4 * 7 + 6 + shift; // middle line, or nudged clear of the other voice
        const key = `${'cdefgab'[pos % 7]}/${Math.floor(pos / 7)}`;
        n = new StaveNote({ keys: [key], duration: duration + 'r', dots: it.dots, clef: 'treble', alignCenter: !!it.wholeMeasure } as never);
      } else {
        const hs = [...it.heads].sort((a, b) => diatonic(a) - diatonic(b) || a.p - b.p);
        heads[v][i] = hs;
        n = new StaveNote({
          keys: hs.map((h) => `${h.step.toLowerCase()}${h.alter > 0 ? '#'.repeat(h.alter) : 'b'.repeat(-h.alter)}/${h.octave}`),
          duration, dots: it.dots, clef, ...(two ? { stemDirection: stem } : { autoStem: true }),
        });
        hs.forEach((h, k) => {
          if (h.accidental) n.addModifier(new Accidental(h.accidental), k);
          if (h.color) (n as StaveNote).setKeyStyle(k, { fillStyle: h.color, strokeStyle: h.color });
        });
        if (hs.length && hs.every((h) => h.color && h.color === hs[0].color)) {
          (n as StaveNote).setStemStyle({ strokeStyle: hs[0].color, fillStyle: hs[0].color });
          (n as StaveNote).setFlagStyle({ fillStyle: hs[0].color, strokeStyle: hs[0].color });
        }
      }
      if (it.dots && it.kind !== 'hidden') Dot.buildAndAttach([n], { all: true });
      notes[v].push(n as StaveNote);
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
        const b = new Beam(run, !two);
        // Either side of a new clef the notes sit at unrelated heights; a level beam reads better than a steep one.
        if (turned) b.renderOptions.flatBeams = true;
        beams.push(b);
      }
      run = []; turned = false;
    };
    items.forEach((it, i) => {
      const u = unit(it.start);
      if (it.kind !== 'note' || it.type > 240) { flush(); cur = ''; return; }
      if (u !== cur) flush();
      if (run.length && it.clef !== items[i - 1].clef) turned = true;
      cur = u; run.push(notes[v][i]);
    });
    flush();
    // Clefs before grace notes: they are drawn in this order, and the clef moves the grace notes along.
    items.forEach((it, i) => { if (it.turn) notes[v][i].addModifier(new MidClef([new ClefNote(it.clef!, 'small')]), 0); });
    // Marks go on last, once beams have settled which way the stems point.
    items.forEach((it, i) => {
      if (!it.first || it.kind !== 'note') return;
      const n = notes[v][i] as StaveNote, { marks = [], grace } = it.ev!;
      const below = two ? layerOf(v) === 1 : n.getStemDirection() === 1;
      const { ABOVE, BELOW } = Modifier.Position;
      for (const mark of marks) {
        for (const code of ARTIC[mark] ?? []) {
          const up = mark === 'fermata' || mark === 'marcato' ? !(two && layerOf(v)) : !below;
          n.addModifier(new Articulation(code === 'a@a' && !up ? 'a@u' : code).setPosition(up ? ABOVE : BELOW), 0);
        }
        if (ORN[mark]) n.addModifier(new Ornament(ORN[mark]!), 0);
      }
      if (grace?.notes.length) {
        const g = new GraceNoteGroup(it.grace!.map((x) => {
          const q = new GraceNote({ keys: [`${x.step.toLowerCase()}/${x.octave}`], duration: grace.notes.length > 1 ? '16' : '8', slash: grace.slash, clef: it.clef! });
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
  for (const staff of [0, 1]) {
    const vs = voices.filter((x) => (x as Voice & { staff: number }).staff === staff);
    if (vs.length) formatter.joinVoices(vs);
  }
  return { voices, notes, beams, tuplets, formatter, heads };
}

interface Spot { x: number; top: number; bottom: number; headTop: number; headBottom: number; up: boolean; roomAbove: number; roomBelow: number; v: number; ev: Ev }
type Row = (n: string) => number;
interface Layout {
  lines: Placed[]; signs: NonNullable<Score['signs']>; boxes: MeasureBox[]; spots: Map<string, Spot>;
  rowY: { over: Row; under: Row; overB: Row; underB: Row };
  t0: number; t1: number; from: number; to: number; xAt: (tick: number) => number;
}

/** Everything that spans notes or measures. A line cut by a line break carries on in the next. */
function drawSymbols(ctx: RenderContext, o: Layout) {
  const left = o.boxes[0].points[0].x - 10, right = o.boxes[o.boxes.length - 1].x1 - 6;
  const font = (family: string, size: number, italic = false, bold = false) => ctx.setFont(family, size, bold ? 'bold' : 'normal', italic ? 'italic' : 'normal');
  const say = (t: string, x: number, y: number, size = 11, bold = false) => { font('Academico, serif', size, !bold, bold); ctx.fillText(t, x, y); return ctx.measureText(t).width; };
  const glyph = (g: string, x: number, y: number, size = 28) => { font('Bravura', size); ctx.fillText(g, x, y); };
  const stroke = (pts: [number, number][], dash = false) => {
    ctx.setLineWidth(1.2); ctx.setLineDash(dash ? [5, 4] : []);
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.setLineDash([]);
  };
  ctx.save();
  ctx.setFillStyle('currentColor'); ctx.setStrokeStyle('currentColor');

  const dynAt = new Map<string, number>(), words: number[] = [];
  for (const p of o.spots.values()) {
    if (p.ev.dyn) { const y = p.v > 1 ? o.rowY.underB('dyn') : o.rowY.under('dyn'); glyph(DYN_GLYPH[p.ev.dyn], p.x - 8, y); dynAt.set(p.ev.id, 8 + p.ev.dyn.length * 9); }
    if (p.ev.aTempo) { font('Academico, serif', 12, true); const x = Math.min(p.x - 6, right - ctx.measureText('a tempo').width); words.push(x); say('a tempo', x, o.rowY.over('words'), 12); }
  }

  for (const l of o.lines) {
    const opens = l.start >= o.t0, closes = l.end <= o.t1;
    const a = o.spots.get(l.from.id), b = o.spots.get(l.to.id);
    const x1 = opens && a ? a.x - 6 : left;
    const rows = l.staff ? { up: o.rowY.overB, down: o.rowY.underB } : { up: o.rowY.over, down: o.rowY.under };
    if (l.kind === 'slur') { slur(ctx, o, l, opens ? a : undefined, b && l.to.start < o.t1 ? b : undefined, left, right); continue; }
    // Up to where the last note stops sounding, but not into the next note.
    let x2 = Math.max(x1 + 16, closes ? Math.max((b?.x ?? left) + 8, Math.min(right, o.xAt(l.end) - 12)) : right);
    if (l.kind === 'cresc' || l.kind === 'dim') {
      // Stop short of a dynamic that arrives before the line is over.
      for (const p of o.spots.values()) if (p.ev.dyn && staffOf(p.v) === l.staff && p.ev.start > l.start && p.ev.start < l.end) x2 = Math.min(x2, p.x - 14);
      const y = rows.down('dyn') - 4, s = x1 + (opens && a ? dynAt.get(l.from.id) ?? 0 : 0), e = Math.max(s + 14, x2);
      // Keep opening at the same rate across a line break.
      const f = (t: number) => Math.min(1, Math.max(0, (t - l.start) / (l.end - l.start)));
      let h1 = f(o.t0) * 6, h2 = f(o.t1) * 6;
      if (l.kind === 'dim') { h1 = 6 - h1; h2 = 6 - h2; }
      stroke([[s, y - h1], [e, y - h2]]); stroke([[s, y + h1], [e, y + h2]]);
    } else if (l.kind === 'pedal') {
      const y = o.rowY.underB('pedal') + 4;
      if (opens) glyph('\uE650', x1 - 4, y, 24);
      stroke([[opens ? x1 + 34 : left, y - 1], [closes ? x2 - 12 : right, y - 1]], true);
      if (closes) glyph('\uE655', x2 - 10, y, 24);
    } else if (l.kind === 'rit' || l.kind === 'accel') {
      const y = o.rowY.over('words'), w = say(opens ? l.kind + '.' : `(${l.kind}.)`, x1, y, 12);
      const stop = Math.min(x2, ...words.filter((q) => q > x1).map((q) => q - 8));
      if (stop > x1 + w + 14) stroke([[x1 + w + 6, y - 3], [stop, y - 3]], true);
    } else {
      const high = OCTAVES[l.kind] > 0, y = high ? rows.up('oct') : rows.down('octLow');
      const w = say(opens ? l.kind : `(${l.kind})`, x1, y, 12);
      const ly = high ? y - 8 : y - 1;
      if (x2 > x1 + w + 6) stroke([[x1 + w + 4, ly], [x2, ly]], true);
      if (closes) stroke([[x2, ly], [x2, ly + (high ? 9 : -9)]]);
    }
  }

  for (const g of o.signs) {
    const box = o.boxes.find((x) => x.m === g.m);
    if (g.kind === 'ending') {
      const a = o.boxes.find((x) => x.m === Math.max(g.m, o.from))!, b = o.boxes.find((x) => x.m === Math.min(g.to!, o.to - 1))!;
      const y = o.rowY.over('ending') - 12, starts = g.m >= o.from, stops = g.to! < o.to;
      stroke([...(starts ? [[a.x0 + 3, y + 16]] : []), [a.x0 + 3, y], [b.x1 - 3, y], ...(stops ? [[b.x1 - 3, y + 16]] : [])] as [number, number][]);
      say(starts ? g.n + '.' : `(${g.n}.)`, a.x0 + 8, y + 14, 11, true);
    } else if (box && g.kind === 'segno') glyph('\uE047', box.x0 + 2, o.rowY.over('nav') + 2, 21);
    else if (box && g.kind === 'coda') glyph('\uE048', box.x0 + 2, o.rowY.over('nav') + 2, 21);
    else if (box && JUMPS[g.kind]) { font('Academico, serif', 12, false, true); say(JUMPS[g.kind], box.x1 - 4 - ctx.measureText(JUMPS[g.kind]).width, o.rowY.over('nav'), 12, true); }
  }
  ctx.restore();
}

/** How much space a note's marks take on each side, so slurs can pass outside them. */
function markRoom(e: Ev, below: boolean, low: boolean) {
  let roomAbove = 0, roomBelow = 0;
  for (const k of e.marks ?? []) {
    if (ORN[k]) roomAbove += 20;
    else if (k === 'fermata' || k === 'marcato') { if (low) roomBelow += 17; else roomAbove += 17; }
    else if (below) roomBelow += k === 'portato' ? 16 : 9; else roomAbove += k === 'portato' ? 16 : 9;
  }
  return { roomAbove, roomBelow };
}

function slur(ctx: RenderContext, o: Layout, l: Placed, a: Spot | undefined, b: Spot | undefined, left: number, right: number) {
  const inside = [...o.spots.values()].filter((p) => p.v === l.from.v && p.ev.start >= l.start && p.ev.start <= l.to.start);
  if (!inside.length && !a && !b) return;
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
  ctx.bezierCurveTo(c2, y2 + dir * (h - 2.6), c1, y1 + dir * (h - 2.6), x1, y1);
  ctx.closePath(); ctx.fill();
}

export class ScoreView {
  private systems: System[] = [];
  private cache = new Map<string, System>();
  private widths = new Map<string, number>();
  private tights = new Map<string, number>();
  private starts: number[] = [0];
  private zoom = 1;
  private memo: Remembered[] = [];
  private lines: Placed[] = [];
  private timer = 0;
  /** onDrawn runs when lines that were waiting have been filled in. */
  constructor(readonly host: HTMLElement, private onDrawn: () => void = () => {}) {}
  destroy() { clearTimeout(this.timer); }

  /** focus: the tick whose line must be ready at once. Printing (pageWidth) draws everything. */
  render(s: Score, zoom: number, focus: number, pageWidth?: number) {
    const width = Math.max(320, (pageWidth ?? this.host.clientWidth) / zoom);
    this.zoom = zoom;
    const st = (this.starts = measureStarts(s));
    const buckets: Ev[][] = Array.from({ length: s.measures }, () => []);
    for (const e of s.events) {
      for (let m = measureAt(st, e.start); m < s.measures && st[m] < endOf(e); m++) buckets[m].push(e);
    }
    const memo: Remembered[] = [], ctx = context(s), plain = !ctx.ties.out.size && !(s.lines ?? []).some((l) => OCTAVES[l.kind]);
    this.lines = placedLines(s);
    const clefSig = (a: number, b: number) => (!s.clefs ? '' : clefAt(s, 0, a) + clefAt(s, 1, a) + s.clefs.filter((c) => c.t > a && c.t <= b).map((c) => c.t - a + c.clef + c.staff));
    const prep: Prepared[] = buckets.map((evs, m) => {
      const time = at(s.times, m), fifths = at(s.keys, m).fifths, rests = !!s.showAllRests, start = st[m];
      const old = this.memo[m];
      // Ties and octave lines depend on notes in other measures too.
      const sig = clefSig(start, st[m + 1]) + (plain ? '' : evs.map((e) => ctx.shift(e) + e.notes.map((n) => (ctx.ties.out.has(noteKey(e.id, n.p)) ? 'o' : '') + (ctx.ties.into.has(noteKey(e.id, n.p)) ? 'i' : '')).join()).join(';'));
      // Notes are never changed in place, so the same objects mean the same music.
      if (old && old.start === start && old.num === time.num && old.den === time.den && old.fifths === fifths && old.rests === rests && old.sig === sig &&
        old.evs.length === evs.length && old.evs.every((e, i) => e === evs[i])) { memo[m] = old; return old.out; }
      const view = notateMeasure(s, m, st[m], evs, ctx);
      const key = view.voices.map((x) => x.map(itemKey).join(' ')).join('|') + `@${time.num}/${time.den}/${fifths}/${view.clefs}/${view.ends}`;
      let min = this.widths.get(key);
      if (min === undefined) {
        const b = build(view, beatLen(time), st[m + 1] - st[m], fifths);
        min = Math.max(104, b.formatter.preCalculateMinTotalWidth(b.voices) * 1.15 + 24);
        // That is roomy. A measure that fills a line on its own can go closer before it has to shrink.
        if (min > 500) { b.formatter.format(b.voices, min); this.tights.set(key, b.formatter.getMinTotalWidth() * 1.25 + 24); }
        this.widths.set(key, min);
      }
      const out = { view, key, min };
      memo[m] = { evs, start, num: time.num, den: time.den, fifths, rests, sig, out };
      return out;
    });
    this.memo = memo;

    const lines: { from: number; to: number }[] = [];
    const head = (m: number, first: boolean) => {
      const fifths = Math.abs(at(s.keys, m).fifths);
      return (first ? 42 + fifths * 10 : s.keys.some((k) => k.m === m) ? 14 + fifths * 10 : 0) + (s.times.some((t) => t.m === m) ? 28 : 0) + (s.signs?.some((x) => x.m === m && /^repeat/.test(x.kind)) ? 20 : 0) + (endClef(prep, m, 0) || endClef(prep, m, 1) ? 24 : 0);
    };
    const avail = width - 34;
    for (let m = 0; m < s.measures; ) {
      let w = 0, to = m;
      while (to < s.measures) {
        const add = prep[to].min + head(to, to === m);
        if (to > m && (w + add > avail || to - m >= 8)) break;
        w += add; to++;
      }
      lines.push({ from: m, to }); m = to;
    }

    const next = new Map<string, System>();
    this.systems = lines.map(({ from, to }) => {
      const marks = [];
      for (let m = from; m < to; m++) marks.push([s.keys.find((x) => x.m === m)?.fifths, s.times.some((x) => x.m === m), s.tempos.find((x) => x.m === m)?.bpm]);
      const a = st[from], b = st[to];
      marks.push(s.signs?.filter((x) => x.m < to && (x.to ?? x.m) >= from), this.lines.filter((l) => l.start < b && l.end > a).map((l) => [l.kind, l.from.id, l.to.id, l.start - a, l.end - a]));
      const key = JSON.stringify([from, Math.round(width), at(s.keys, from).fifths, to === s.measures, marks]) + prep.slice(from, to).map((p) => p.key).join('#');
      const sys = this.cache.get(key) ?? this.draw(s, prep, from, to, width, key, head);
      next.set(key, sys);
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

  private draw(s: Score, prep: Prepared[], from: number, to: number, paper: number, key: string, head: (m: number, f: boolean) => number): System {
    const el = document.createElement('div');
    el.className = 'system';
    const draw = document.createElement('div');
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    el.append(overlay, draw);

    const starts = this.starts, t0 = starts[from], t1 = starts[to];
    const lines = this.lines.filter((l) => l.start < t1 && l.end > t0);
    const signs = (s.signs ?? []).filter((x) => x.m < to && (x.to ?? x.m) >= from);
    const line = (staff: number | null, ...kinds: string[]) => lines.some((l) => kinds.includes(l.kind) && (staff === null || l.staff === staff));

    // Leave room for whatever sticks out above, between and below the staves.
    let hiT = 0, loT = 0, hiB = 0, loB = 0, dynT = line(0, 'cresc', 'dim'), dynB = line(1, 'cresc', 'dim'), words = line(null, 'rit', 'accel');
    for (let m = from; m < to; m++) prep[m].view.voices.forEach((x, v, all) => {
      const split = all[v ^ 1].some((i) => i.kind === 'note');
      // Beams: stems grow to reach past the farthest note of the group, so mixed groups stand tall.
      const beat = (i: Item) => Math.floor(i.start / 480), reach = (i: Item): number => {
        const g = x.filter((q) => q.kind === 'note' && q.type <= 240 && beat(q) === beat(i)).map((q) => q.heads.map((h) => diatonic(h) - MIDDLE[q.clef!]));
        if (split || i.type > 240 || g.length < 2) return 0;
        const n = Math.log2(240 / i.type) + 3, off = g.flat().reduce((a, b) => a + b, 0);
        return off < 0 ? n : -n;
      };
      for (const i of x) if (i.kind === 'note') {
        const ds = i.heads.map(diatonic), marked = i.first && i.ev!.marks ? 3 * i.ev!.marks.length : 0;
        for (const p of (i.first && i.ev!.grace?.notes) || []) { const q = spell(p, 0); ds.push(q.octave * 7 + STEP[q.step] + 4); }
        // With two voices the stems point outward and need headroom of their own.
        const hi = Math.max(Math.max(...ds) + marked + (split && !layerOf(v) ? 6 : 0) + (i.tuplet && !(split && layerOf(v)) ? 3 : 0) + Math.max(0, reach(i)), i.tuplet && !(split && layerOf(v)) ? Math.min(...ds) + 11 : -99), lo = Math.min(...ds) - marked - (split && layerOf(v) ? 6 : 0) + Math.min(0, reach(i));
        const mid = MIDDLE[i.clef!]; // the staff reaches four steps either side
        if (staffOf(v) === 0) { hiT = Math.max(hiT, hi - mid - 4); loT = Math.max(loT, mid - 4 - lo); }
        else { hiB = Math.max(hiB, hi - mid - 4); loB = Math.max(loB, mid - 4 - lo); }
        if (i.first && i.ev!.dyn) { if (staffOf(v)) dynB = true; else dynT = true; }
        if (i.first && i.ev!.aTempo) words = true;
      }
    });
    if (line(0, 'slur')) { hiT = Math.max(hiT + 3, 3); loT = Math.max(loT + 3, 3); }
    if (line(1, 'slur')) { hiB = Math.max(hiB + 3, 3); loB = Math.max(loB + 3, 3); }
    if (dynT) loT = Math.max(loT, 3);
    if (dynB || line(null, 'pedal')) loB = Math.max(loB, 3);
    const stack = (...rows: [string, boolean][]) => rows.filter((r) => r[1]).map((r) => r[0]);
    const over = stack(['oct', line(0, '8va', '15ma')], ['ending', signs.some((x) => x.kind === 'ending')], ['words', words || s.tempos.some((x) => x.m >= from && x.m < to)], ['nav', signs.some((x) => x.kind === 'segno' || x.kind === 'coda' || !!JUMPS[x.kind])]);
    const under = stack(['octLow', line(0, '8vb', '15mb')], ['dyn', dynT]);
    const overB = stack(['oct', line(1, '8va', '15ma')]);
    const underB = stack(['octLow', line(1, '8vb', '15mb')], ['dyn', dynB], ['pedal', line(null, 'pedal')]);
    const ROW = 23, clear = Math.max(12, hiT * 5 + 14);
    const top = Math.max(26, over.length ? clear + over.length * ROW + 10 : hiT * 5 + 34);
    const trebleY = top, bassY = trebleY + 40 + Math.max(56, loT * 5 + hiB * 5 + 48) + (under.length + overB.length) * ROW;
    const height = bassY + 40 + Math.max(26, loB * 5 + 34) + underB.length * ROW;
    /** Baseline for a row of symbols; rows are numbered outward from the staff. */
    const rowY = {
      over: (n: string) => trebleY - clear - over.indexOf(n) * ROW,
      under: (n: string) => trebleY + 40 + loT * 5 + 20 + under.indexOf(n) * ROW,
      overB: (n: string) => bassY - Math.max(10, hiB * 5 + 12) - overB.indexOf(n) * ROW,
      underB: (n: string) => bassY + 40 + loB * 5 + 22 + underB.indexOf(n) * ROW,
    };

    const alone = to - from === 1, mins = prep.slice(from, to).map((p, i) => ((alone && this.tights.get(p.key)) || p.min) + head(from + i, i === 0)), total = mins.reduce((a, b) => a + b, 0);
    // A measure too full for the page is drawn wider and then shrunk to fit.
    const width = Math.max(paper, total + 34), sys: System = { key, el, overlay, width, height, scale: paper / width, heads: [], boxes: [], trebleY, bassY, finish: null };
    sys.finish = () => {
    sys.finish = null;
    const left = 18, usable = width - left - 16;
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
      const staves = [trebleY, bassY].map((y, k) => {
        const stave = new Stave(x, y, w, { spaceAboveStaffLn: 0, spaceBelowStaffLn: 0, clef: prep[m].view.clefs[k] });
        if (i === 0) stave.addClef(prep[m].view.clefs[k]);
        const next = endClef(prep, m, k);
        if (next) { stave.addEndClef(next, 'small'); tail = 24; }
        const changed = s.keys.findIndex((q) => q.m === m);
        if (i === 0 || changed >= 0) stave.addKeySignature(KEYS[fifths], changed > 0 ? KEYS[s.keys[changed - 1].fifths] : undefined);
        if (s.times.some((t) => t.m === m)) stave.addTimeSignature(`${time.num}/${time.den}`);
        const sign = (kind: string) => signs.some((x) => x.kind === kind && x.m === m);
        if (sign('repeatStart')) stave.setBegBarType(Barline.type.REPEAT_BEGIN);
        if (sign('repeatEnd')) stave.setEndBarType(Barline.type.REPEAT_END);
        else if (sign('double')) stave.setEndBarType(Barline.type.DOUBLE);
        else if (sign('final') || m === s.measures - 1) stave.setEndBarType(Barline.type.END);
        return stave;
      });
      const tempo = s.tempos.find((t) => t.m === m);
      if (tempo) staves[0].setTempo({ duration: 'q', bpm: tempo.bpm }, -(trebleY - rowY.over('words')));
      Stave.formatBegModifiers(staves);
      for (const stv of staves) stv.setContext(ctx).draw();
      const connect = (t: string) => new StaveConnector(staves[0], staves[1]).setType(t as never).setContext(ctx).draw();
      if (i === 0) { connect('brace'); connect('singleLeft'); }
      const here = (...k: string[]) => signs.some((x) => x.m === m && k.includes(x.kind));
      connect(here('repeatEnd', 'final') ? 'boldDoubleRight' : here('double') ? 'thinDouble' : m === s.measures - 1 ? 'boldDoubleRight' : 'singleRight');
      if (i === 0 && m > 0) {
        ctx.save(); ctx.setFont('system-ui, sans-serif', 9); ctx.setFillStyle('#7b7f86'); ctx.fillText(String(m + 1), x + 2, trebleY - 8); ctx.restore();
      }

      const b = build(prep[m].view, beatLen(time), starts[m + 1] - starts[m], fifths);
      builts.push(b);
      const nx = staves[0].getNoteStartX();
      spread(b, Math.max(30, x + w - nx - 14 - tail));
      b.voices.forEach((vo) => vo.setStave(staves[(vo as Voice & { staff: number }).staff]).draw(ctx));
      b.beams.forEach((q) => q.setContext(ctx).draw());
      b.tuplets.forEach((q) => q.setContext(ctx).draw());

      const points = new Map<number, number>();
      prep[m].view.voices.forEach((items, v) => items.forEach((it, k) => {
        const n = b.notes[v][k];
        if (it.wholeMeasure) return;
        const nxAbs = n.getAbsoluteX();
        points.set(it.start, Math.min(points.get(it.start) ?? Infinity, nxAbs));
        if (it.kind !== 'note') return;
        const ys = n.getYs(), hs = b.heads[v][k];
        if (it.first) {
          const stem = it.type < 1920 ? n.getStemExtents() : null, tips = stem ? [stem.topY, stem.baseY] : [];
          spots.set(it.ev!.id, { x: nxAbs + 6, top: Math.min(...ys, ...tips), bottom: Math.max(...ys, ...tips), headTop: Math.min(...ys), headBottom: Math.max(...ys), up: !!stem && n.getStemDirection() === 1, ...markRoom(it.ev!, prep[m].view.voices[v ^ 1].some((q) => q.kind === 'note') ? layerOf(v) === 1 : n.getStemDirection() === 1, layerOf(v) === 1), v, ev: it.ev! });
        }
        hs.forEach((h, j) => heads.push({ key: noteKey(it.ev!.id, h.p), id: it.ev!.id, p: h.p, v: v as VoiceId, m, tick: it.start, x: nxAbs + 6, y: ys[j] }));
        if (hs.some((h) => h.tieTo || h.tieFrom)) ties.push({ v, m, i: k });
      }));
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

    drawSymbols(ctx, { lines, signs, boxes, spots, rowY, t0, t1, from, to, xAt: (tick) => {
      const box = boxes[Math.min(boxes.length - 1, Math.max(0, measureAt(starts, tick) - from))];
      return this.tickX(this.curve(box), tick - starts[box.m]);
    } });

    const svg = draw.querySelector('svg')!;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.removeAttribute('width'); svg.removeAttribute('height');
    svg.style.width = '100%'; svg.style.height = '100%';
    draw.style.width = ''; // the library pins a pixel width, which would defeat zoom
    draw.className = 'ink';
    };
    return sys;
  }

  /** What is under the finger? Generous, because fingers are wide. */
  hit(clientX: number, clientY: number): { head?: HeadBox; m: number; tick: number; staff: 0 | 1 } | null {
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
      const staff = y > (sys.trebleY + 40 + sys.bassY) / 2 ? 1 : 0;
      return { head, m: box.m, tick: this.xToTick(box, x), staff };
    }
    return null;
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

  /** Paint the cursor, selection and take highlight over the music. */
  overlay(o: { cursor: number | null; staff: number | null; sel: Set<string>; fresh?: Set<string>; playhead?: boolean }): HTMLElement | null {
    const last = this.starts.length - 2;
    const cm = o.cursor === null ? -1 : Math.min(measureAt(this.starts, o.cursor), last);
    let caret: HTMLElement | null = null;
    for (const sys of this.systems) {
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
        const both = o.staff === null;
        const y0 = both || o.staff === 0 ? sys.trebleY - 12 : sys.bassY - 12;
        const y1 = both || o.staff === 1 ? sys.bassY + 52 : sys.trebleY + 52;
        caret = add(o.playhead ? 'caret playhead' : 'caret', x - 3, y0, 2, y1 - y0);
      }
      if (o.sel.size || o.fresh?.size) for (const h of sys.heads) {
        if (o.sel.has(h.key)) add('halo', h.x - 11, h.y - 9, 22, 18);
        else if (o.fresh?.has(h.id)) add('halo fresh', h.x - 9, h.y - 7, 18, 14);
      }
      sys.overlay.replaceChildren(...parts);
    }
    return caret;
  }
}
