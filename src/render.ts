// Draws the score. Each line of music is its own SVG, cached by content, so an
// edit only redraws the line it is on - that keeps a tablet responsive.
import { Accidental, Barline, Beam, Dot, Formatter, GhostNote, Renderer, Stave, StaveConnector, StaveNote, StaveTie, Tuplet, Voice, type StemmableNote } from 'vexflow';
import { at, beatLen, endOf, layerOf, measureAt, measureStarts, noteKey, staffOf, type Ev, type Score, type VoiceId } from './model';
import { notateMeasure, type Head, type Item, type MeasureView } from './notate';

const DUR: Record<number, string> = { 1920: 'w', 960: 'h', 480: 'q', 240: '8', 120: '16', 60: '32' };
const KEYS: Record<string, string> = { '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F', '0': 'C', '1': 'G', '2': 'D', '3': 'A', '4': 'E', '5': 'B', '6': 'F#', '7': 'C#' };
const STEP: Record<string, number> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
const diatonic = (h: Head) => h.octave * 7 + STEP[h.step];

export interface HeadBox { key: string; id: string; p: number; v: VoiceId; m: number; tick: number; x: number; y: number }
interface MeasureBox { m: number; x0: number; x1: number; points: { t: number; x: number }[] }
interface System {
  key: string; el: HTMLElement; overlay: HTMLElement; width: number; height: number;
  heads: HeadBox[]; boxes: MeasureBox[]; trebleY: number; bassY: number;
  finish: (() => void) | null; // set while the line is still a blank placeholder
}
interface Prepared { view: MeasureView; key: string; min: number }
interface Remembered { evs: Ev[]; start: number; num: number; den: number; fifths: number; rests: boolean; out: Prepared }

const itemKey = (i: Item) => `${i.kind[0]}${i.start},${i.type},${i.dots},${i.tuplet}${i.wholeMeasure ? 'W' : ''}${i.ev?.id ?? ''}` +
  i.heads.map((h) => `${h.step}${h.alter}${h.octave}${h.accidental ?? ''}${h.color ?? ''}${h.tieFrom ? '<' : ''}${h.tieTo ? '>' : ''}`).join('/');

export async function loadFonts() {
  await Promise.all(['Bravura', 'Academico'].map((f) => document.fonts.load(`30px ${f}`).catch(() => [])));
}

interface Built { voices: Voice[]; notes: (StemmableNote | StaveNote)[][]; beams: Beam[]; tuplets: Tuplet[]; formatter: Formatter; heads: Head[][][] }

function build(view: MeasureView, beat: number, len: number): Built {
  const voices: Voice[] = [], notes: Built['notes'] = [], beams: Beam[] = [], tuplets: Tuplet[] = [], heads: Head[][][] = [];
  view.voices.forEach((items, v) => {
    notes[v] = []; heads[v] = [];
    if (!items.length) return;
    const other = view.voices[v ^ 1].some((i) => i.kind === 'note');
    const two = other && items.some((i) => i.kind === 'note');
    const stem = layerOf(v) ? -1 : 1;
    const clef = staffOf(v) ? 'bass' : 'treble';
    items.forEach((it, i) => {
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
      const t = new Tuplet(idx.map((i) => notes[v][i]), { numNotes: 3, notesOccupied: 2, bracketed: idx.some((i) => items[i].type > 240 || items[i].kind !== 'note') });
      if (two && layerOf(v)) t.setTupletLocation(-1);
      if (idx.some((i) => items[i].kind === 'note')) tuplets.push(t);
    }
    // Beams: by the beat, or by the half bar for plain running eighths.
    const canHalf = len === 1920 && beat === 480;
    const plain = (a: number) => items.filter((i) => i.start >= a && i.start < a + 960).every((i) => i.kind === 'note' && i.type === 240 && !i.dots && !i.tuplet);
    const unit = (t: number) => (canHalf && plain(Math.floor(t / 960) * 960) ? 'h' + Math.floor(t / 960) : 'b' + Math.floor(t / Math.max(beat, 480)));
    let run: StemmableNote[] = [], cur = '';
    const flush = () => { if (run.length > 1) beams.push(new Beam(run, !two)); run = []; };
    items.forEach((it, i) => {
      const u = unit(it.start);
      if (it.kind !== 'note' || it.type > 240) { flush(); cur = ''; return; }
      if (u !== cur) flush();
      cur = u; run.push(notes[v][i]);
    });
    flush();
    const voice = new Voice({ numBeats: len / 480, beatValue: 4 }).setMode(Voice.Mode.SOFT);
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

export class ScoreView {
  private systems: System[] = [];
  private cache = new Map<string, System>();
  private widths = new Map<string, number>();
  private starts: number[] = [0];
  private zoom = 1;
  private memo: Remembered[] = [];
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
    const memo: Remembered[] = [];
    const prep: Prepared[] = buckets.map((evs, m) => {
      const time = at(s.times, m), fifths = at(s.keys, m).fifths, rests = !!s.showAllRests, start = st[m];
      const old = this.memo[m];
      // Notes are never changed in place, so the same objects mean the same music.
      if (old && old.start === start && old.num === time.num && old.den === time.den && old.fifths === fifths && old.rests === rests &&
        old.evs.length === evs.length && old.evs.every((e, i) => e === evs[i])) { memo[m] = old; return old.out; }
      const view = notateMeasure(s, m, st[m], evs);
      const key = view.voices.map((x) => x.map(itemKey).join(' ')).join('|') + `@${time.num}/${time.den}`;
      let min = this.widths.get(key);
      if (min === undefined) {
        const b = build(view, beatLen(time), st[m + 1] - st[m]);
        min = Math.max(104, b.formatter.preCalculateMinTotalWidth(b.voices) * 1.15 + 24);
        this.widths.set(key, min);
      }
      const out = { view, key, min };
      memo[m] = { evs, start, num: time.num, den: time.den, fifths, rests, out };
      return out;
    });
    this.memo = memo;

    const lines: { from: number; to: number }[] = [];
    const head = (m: number, first: boolean) => {
      const fifths = Math.abs(at(s.keys, m).fifths);
      return (first ? 42 + fifths * 10 : s.keys.some((k) => k.m === m) ? 14 + fifths * 10 : 0) + (s.times.some((t) => t.m === m) ? 28 : 0);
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
    for (const x of this.systems) x.el.style.height = x.height * zoom + 'px';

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

  private draw(s: Score, prep: Prepared[], from: number, to: number, width: number, key: string, head: (m: number, f: boolean) => number): System {
    const el = document.createElement('div');
    el.className = 'system';
    const draw = document.createElement('div');
    const overlay = document.createElement('div');
    overlay.className = 'overlay';
    el.append(overlay, draw);

    // Leave room for whatever sticks out above, between and below the staves.
    let hiT = 0, loT = 0, hiB = 0, loB = 0;
    for (let m = from; m < to; m++) prep[m].view.voices.forEach((x, v) => x.forEach((i) => i.heads.forEach((h) => {
      const d = diatonic(h);
      if (staffOf(v) === 0) { hiT = Math.max(hiT, d - 38); loT = Math.max(loT, 30 - d); }
      else { hiB = Math.max(hiB, d - 26); loB = Math.max(loB, 18 - d); }
    })));
    // Upper-voice stems point up and need headroom of their own.
    for (let m = from; m < to; m++) if (prep[m].view.voices[1].some((i) => i.kind === 'note'))
      for (const i of prep[m].view.voices[0]) for (const h of i.heads) hiT = Math.max(hiT, diatonic(h) - 38 + 6);
    const tempoHere = s.tempos.some((x) => x.m >= from && x.m < to);
    const top = Math.max(tempoHere ? 42 : 26, hiT * 5 + 34 + (tempoHere ? 22 : 0));
    const trebleY = top, bassY = trebleY + 40 + Math.max(56, loT * 5 + hiB * 5 + 48);
    const height = bassY + 40 + Math.max(26, loB * 5 + 34);

    const starts = this.starts;
    const sys: System = { key, el, overlay, width, height, heads: [], boxes: [], trebleY, bassY, finish: null };
    sys.finish = () => {
    sys.finish = null;
    const left = 18, usable = width - left - 16;
    const mins = prep.slice(from, to).map((p, i) => p.min + head(from + i, i === 0));
    const total = mins.reduce((a, b) => a + b, 0);
    // The last line is allowed to stay short rather than stretch out.
    const stretch = to === s.measures && total < usable * 0.6 ? Math.min(usable / total, 1.35) : usable / total;

    const renderer = new Renderer(draw, Renderer.Backends.SVG);
    renderer.resize(width, height);
    const ctx = renderer.getContext();
    ctx.setFillStyle('currentColor'); ctx.setStrokeStyle('currentColor'); // follows light and dark
    const { heads, boxes } = sys;
    const ties: { v: number; m: number; i: number }[] = [];
    const builts: Built[] = [];
    let x = left;
    for (let m = from; m < to; m++) {
      const i = m - from, w = mins[i] * stretch;
      const time = at(s.times, m), fifths = at(s.keys, m).fifths;
      const staves = [trebleY, bassY].map((y, k) => {
        const stave = new Stave(x, y, w, { spaceAboveStaffLn: 0, spaceBelowStaffLn: 0 });
        if (i === 0) stave.addClef(k ? 'bass' : 'treble');
        const changed = s.keys.findIndex((q) => q.m === m);
        if (i === 0 || changed >= 0) stave.addKeySignature(KEYS[fifths], changed > 0 ? KEYS[s.keys[changed - 1].fifths] : undefined);
        if (s.times.some((t) => t.m === m)) stave.addTimeSignature(`${time.num}/${time.den}`);
        if (m === s.measures - 1) stave.setEndBarType(Barline.type.END);
        return stave;
      });
      const tempo = s.tempos.find((t) => t.m === m);
      if (tempo) staves[0].setTempo({ duration: 'q', bpm: tempo.bpm }, -Math.max(12, hiT * 5 + 14));
      Stave.formatBegModifiers(staves);
      for (const stv of staves) stv.setContext(ctx).draw();
      const connect = (t: string) => new StaveConnector(staves[0], staves[1]).setType(t as never).setContext(ctx).draw();
      if (i === 0) { connect('brace'); connect('singleLeft'); }
      connect(m === s.measures - 1 ? 'boldDoubleRight' : 'singleRight');
      if (i === 0 && m > 0) {
        ctx.save(); ctx.setFont('system-ui, sans-serif', 9); ctx.setFillStyle('#7b7f86'); ctx.fillText(String(m + 1), x + 2, trebleY - 8); ctx.restore();
      }

      const b = build(prep[m].view, beatLen(time), starts[m + 1] - starts[m]);
      builts.push(b);
      const nx = staves[0].getNoteStartX();
      b.formatter.format(b.voices, Math.max(30, x + w - nx - 14));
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
      const color = hs.every((h) => h.color === hs[0].color) ? hs[0].color : undefined;
      const all = hs.map((_, k) => k);
      const tie = (firstNote: StaveNote | null, lastNote: StaveNote | null, idx: number[]) => {
        const q = new StaveTie({ firstNote, lastNote, firstIndexes: idx, lastIndexes: idx } as never);
        if (color) q.setStyle({ fillStyle: color, strokeStyle: color });
        q.setContext(ctx).draw();
      };
      if (hs[0].tieTo) {
        const same = t.i + 1 < items.length;
        const nb = same ? b : builts[t.m + 1 - from];
        tie(note, nb ? (nb.notes[t.v][same ? t.i + 1 : 0] as StaveNote) : null, all);
      }
      if (hs[0].tieFrom && t.i === 0 && t.m === from) tie(null, note, all);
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

  /** What is under the finger? Generous, because fingers are wide. */
  hit(clientX: number, clientY: number): { head?: HeadBox; m: number; tick: number; staff: 0 | 1 } | null {
    for (const sys of this.systems) {
      const r = sys.el.getBoundingClientRect();
      if (clientY < r.top || clientY > r.bottom) continue;
      sys.finish?.();
      const x = (clientX - r.left) / this.zoom, y = (clientY - r.top) / this.zoom;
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
      const z = this.zoom, parts: HTMLElement[] = [];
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
