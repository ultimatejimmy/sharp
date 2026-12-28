// Reads MusicXML, the format flat.io, MuseScore and the rest use to swap scores.
import { DYNS, PPQ, measureLen, uid, type ClefChange, type Dyn, type KeySig, type Mark, type Note, type Sign, type SignKind, type Tempo, type TimeSig } from '../model';
import { assemble, isATempo, jumpFrom, lineFrom, written, type Imported, type Mark0, type Span0 } from './assemble';
import { list, timeFor, type Loose } from './tidy';
import { all, numOf, one, parseXml, textOf, type El } from './xml';

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const UNIT: Record<string, number> = { whole: 1920, half: 960, quarter: 480, eighth: 240, '16th': 120, '32nd': 60 };
const MARK: Record<string, Mark> = {
  staccato: 'staccato', staccatissimo: 'staccatissimo', spiccato: 'staccatissimo', tenuto: 'tenuto', 'detached-legato': 'portato', accent: 'accent', 'strong-accent': 'marcato',
  'trill-mark': 'trill', 'inverted-mordent': 'mordent', mordent: 'lowerMordent', turn: 'turn', 'inverted-turn': 'turn', 'delayed-turn': 'turn',
};
const LOUD: Record<string, Dyn> = { pppp: 'ppp', ppppp: 'ppp', ffff: 'fff', fffff: 'fff', sf: 'sfz', fz: 'sfz', sffz: 'sfz', rf: 'sfz', rfz: 'sfz', sfp: 'fp', sfpp: 'fp' };
const LEFT_OUT: Record<string, string> = { lyric: 'lyrics', harmony: 'chord symbols', fingering: 'fingerings', arpeggiate: 'rolled chords', tremolo: 'tremolos', glissando: 'glissandos', slide: 'glissandos' };

interface Raw extends Loose { voice: string; src: number }

export function fromMusicXML(text: string, name = ''): Imported {
  const root = parseXml(text);
  if (root.tag !== 'score-partwise') throw new Error(root.tag === 'score-timewise' ? 'timewise' : 'Not MusicXML');
  const parts = all(root, 'part').filter((p) => all(p, 'measure').length);
  if (!parts.length) throw new Error('Empty score');
  const info = new Map(all(one(root, 'part-list'), 'score-part').map((p) => [p.attr.id, textOf(p, 'part-name')]));
  const label = (p: El) => info.get(p.attr.id) || 'an unnamed part';

  // A piano part has two staves. Failing that, two single-staff parts make the two hands.
  const staves = (p: El) => Math.max(1, ...all(p, 'measure').slice(0, 1).flatMap((m) => all(m, 'attributes')).map((a) => numOf(a, 'staves') ?? 1));
  const grand = parts.filter((p) => staves(p) >= 2);
  const piano = grand.find((p) => /piano|keyboard/i.test(label(p))) ?? grand[0];
  const used = piano ? [piano] : parts.slice(0, 2);
  const lone = !piano && used.length === 1;

  const notes: string[] = [], skipped = new Set<string>();
  const times: TimeSig[] = [], keys: KeySig[] = [], tempos: Tempo[] = [], signs: Sign[] = [];
  const raws: Raw[] = [], dyns: (Mark0 & { dyn: Dyn })[] = [], spans: Span0[] = [], aTempos: Mark0[] = [], slurs: { a: string; b: string }[] = [];
  const count = Math.max(...used.map((p) => all(p, 'measure').length));
  const cols = used.map((p) => all(p, 'measure')), state = used.map(() => ({ div: 1, move: 0, clefs: ['G', piano ? 'F' : 'G'] as string[], octave: new Map<string, Span0>(), wedge: new Map<string, Span0>(), pedal: null as Span0 | null, words: null as Span0 | null, dashes: new Map<string, Span0>(), slur: [] as { key: string; n: string; id: string | null }[], grace: new Map<string, { notes: number[]; slash: boolean }>() }));
  let now: { num: number; den: number } = { num: 4, den: 4 }, base = 0, fifths = 0;
  const clefs: ClefChange[] = [];
  const own: number[] = []; // measures that are not the length the signature says

  for (let m = 0; m < count; m++) {
    const at0 = raws.length;
    let longest = 0, implicit = false;
    cols.forEach((col, pi) => {
      const el = col[m], st = state[pi]; if (!el) return;
      implicit ||= el.attr.implicit === 'yes';
      const staffOf = (x: El): 0 | 1 => (piano ? ((numOf(x, 'staff') ?? 1) >= 2 ? 1 : 0) : lone ? (st.clefs[0] === 'F' ? 1 : 0) : (pi as 0 | 1));
      let pos = 0, lastStart = 0;
      const tick = (d: number) => base + Math.round((d * PPQ) / st.div);
      const close = (s: Span0 | null | undefined, t: number) => { if (s) { s.end = t; if (t > s.t) spans.push(s); } };
      for (const x of el.kids) {
        if (x.tag === 'attributes') {
          st.div = numOf(x, 'divisions') || st.div;
          if (one(x, 'transpose')) st.move = (numOf(x, 'transpose', 'chromatic') ?? 0) + 12 * (numOf(x, 'transpose', 'octave-change') ?? 0);
          for (const c of all(x, 'clef')) {
            const n = (+(c.attr.number ?? 1) || 1) - 1, sign = textOf(c, 'sign'), staff = piano ? n : pi;
            st.clefs[n] = sign;
            // A single staff is sorted into the hands by its clef instead.
            if (!lone && staff < 2 && (sign === 'G' || sign === 'F')) clefs.push({ t: tick(pos), staff: staff as 0 | 1, clef: sign === 'G' ? 'treble' : 'bass' });
          }
          if (pi) continue;
          const k = numOf(x, 'key', 'fifths');
          if (k !== undefined && Math.abs(k) <= 7 && (k !== fifths || !keys.length)) { fifths = k; keys.push({ m, fifths }); }
          const beats = textOf(x, 'time', 'beats').split('+').reduce((a, b) => a + Number(b), 0), den = numOf(x, 'time', 'beat-type');
          if (beats > 0 && beats < 100 && den && [1, 2, 4, 8, 16, 32].includes(den)) now = { num: beats, den };
        } else if (x.tag === 'backup') pos -= numOf(x, 'duration') ?? 0;
        else if (x.tag === 'forward') pos += numOf(x, 'duration') ?? 0;
        else if (x.tag === 'note') {
          const d = numOf(x, 'duration') ?? 0, chord = !!one(x, 'chord'), grace = one(x, 'grace'), start = chord ? lastStart : pos;
          if (!chord && !grace) { lastStart = pos; pos += d; }
          longest = Math.max(longest, tick(pos) - base);
          const step = textOf(x, 'pitch', 'step');
          if (!(step in STEP) || one(x, 'cue')) continue;
          const alter = Math.round(numOf(x, 'pitch', 'alter') ?? 0), p = (numOf(x, 'pitch', 'octave')! + 1) * 12 + STEP[step] + alter + st.move;
          if (!(p >= 0 && p < 128)) continue;
          const staff = staffOf(x), voice = pi + '/' + (textOf(x, 'voice') || '1'), key = voice + '/' + staff;
          const nots = all(x, 'notations');
          if (one(x, 'lyric')) skipped.add('lyrics');
          for (const n of nots) for (const k of n.kids) { if (LEFT_OUT[k.tag]) skipped.add(LEFT_OUT[k.tag]); for (const q of k.kids) if (LEFT_OUT[q.tag]) skipped.add(LEFT_OUT[q.tag]); }
          if (grace) {
            const g = st.grace.get(key) ?? { notes: [], slash: grace.attr.slash === 'yes' };
            if (g.notes.length < 8) g.notes.push(p);
            st.grace.set(key, g);
            for (const n of nots) for (const s of all(n, 'slur')) if (s.attr.type === 'start') st.slur.push({ key, n: s.attr.number ?? '1', id: null });
            continue;
          }
          if (d <= 0) continue;
          const t = tick(start), dur = tick(start + d) - t; if (dur <= 0) continue;
          let e = chord ? raws.findLast((r) => r.voice === voice && r.staff === staff && r.start === t && r.dur === dur) : undefined;
          if (!e) {
            const [a, n] = [numOf(x, 'time-modification', 'actual-notes'), numOf(x, 'time-modification', 'normal-notes')];
            e = { id: uid(), staff, voice, rank: 0, src: m, start: t, dur, notes: [], ...((a === 2 && n === 3) || (a === 4 && (n === 3 || n === 6)) ? { duplet: true } : {}) };
            const g = st.grace.get(key); if (g) { e.grace = g; st.grace.delete(key); }
            raws.push(e);
          }
          const note: Note = st.move ? { p } : written(p, step, fifths);
          const color = (x.attr.color ?? one(x, 'notehead')?.attr.color ?? '').replace(/^#(?:[0-9a-f]{2})?([0-9a-f]{6})$/i, '#$1').toLowerCase();
          if (/^#[0-9a-f]{6}$/.test(color) && color !== '#000000') note.color = color;
          if (all(x, 'tie').some((q) => q.attr.type === 'start') || nots.some((n) => all(n, 'tied').some((q) => q.attr.type === 'start'))) note.tie = true;
          if (!e.notes.some((q) => q.p === p)) e.notes.push(note);
          const marks = new Set<Mark>(e.marks);
          for (const n of nots) {
            for (const g of [...all(n, 'articulations'), ...all(n, 'ornaments')]) for (const k of g.kids) if (MARK[k.tag]) marks.add(MARK[k.tag]);
            if (one(n, 'fermata')) marks.add('fermata');
            for (const s of all(n, 'slur')) {
              const num = s.attr.number ?? '1';
              if (s.attr.type === 'stop') {
                let i = st.slur.findLastIndex((q) => q.n === num && q.key === key);
                if (i < 0) i = st.slur.findLastIndex((q) => q.n === num);
                if (i >= 0) { const [o] = st.slur.splice(i, 1); if (o.id && o.id !== e.id) slurs.push({ a: o.id, b: e.id }); }
              }
            }
            for (const s of all(n, 'slur')) if (s.attr.type === 'start') st.slur.push({ key, n: s.attr.number ?? '1', id: e.id });
          }
          if (marks.size) e.marks = sortOut(marks);
        } else if (x.tag === 'harmony') skipped.add('chord symbols');
        else if (x.tag === 'barline' && !pi) {
          const add = (kind: SignKind) => { if (!signs.some((q) => q.m === m && q.kind === kind)) signs.push({ m, kind }); };
          const rep = one(x, 'repeat')?.attr.direction, style = textOf(x, 'bar-style'), end = one(x, 'ending'), left = x.attr.location === 'left';
          if (rep === 'forward') add('repeatStart'); else if (rep === 'backward') add('repeatEnd');
          else if (!left && style === 'light-light') add('double');
          else if (!left && style === 'light-heavy' && m < count - 1) add('final');
          if (end) {
            if (end.attr.type === 'start') signs.push({ m, kind: 'ending', n: parseInt(end.attr.number ?? '1', 10) || 1, to: m });
            else { const o = signs.findLast((q) => q.kind === 'ending'); if (o) o.to = m; }
          }
        } else if (x.tag === 'direction' || x.tag === 'sound') {
          const t = tick(pos + (numOf(x, 'offset') ?? 0)), staff = staffOf(x), sound = x.tag === 'sound' ? x : one(x, 'sound');
          const kinds = all(x, 'direction-type').flatMap((q) => q.kids), here: Mark0 = { t, staff };
          let bpm = Number(sound?.attr.tempo);
          const words = kinds.filter((k) => k.tag === 'words').map((k) => k.text.trim()).join(' ').trim(), low = words.toLowerCase();
          for (const k of kinds) {
            const n = k.attr.number ?? '1', id = n + '/' + staff, type = k.attr.type;
            // The matching line may be filed under the other staff.
            const take = (map: Map<string, Span0>) => { const q = map.has(id) ? id : [...map.keys()].find((z) => z.startsWith(n + '/')); if (!q) return undefined; const r = map.get(q); map.delete(q); return r; };
            if (k.tag === 'dynamics') { const d = k.kids[0]?.tag ?? '', dyn = DYNS.includes(d as Dyn) ? (d as Dyn) : LOUD[d]; if (dyn) dyns.push({ ...here, dyn }); }
            else if (k.tag === 'wedge') { if (type === 'stop') close(take(st.wedge), t); else if (type === 'crescendo' || type === 'diminuendo') { close(take(st.wedge), t); st.wedge.set(id, { ...here, kind: type === 'crescendo' ? 'cresc' : 'dim' }); } }
            else if (k.tag === 'octave-shift') {
              if (type === 'stop') close(take(st.octave), t);
              else if (type === 'up' || type === 'down') { close(take(st.octave), t); const two = +(k.attr.size ?? 8) > 8; st.octave.set(id, { ...here, kind: type === 'down' ? (two ? '15ma' : '8va') : two ? '15mb' : '8vb' }); }
            } else if (k.tag === 'pedal') { if (type !== 'continue') close(st.pedal, t); if (type === 'stop' || type === 'discontinue') st.pedal = null; else if (type !== 'continue') st.pedal = { ...here, kind: 'pedal', any: true }; }
            else if (k.tag === 'metronome' && !(bpm > 0)) { const per = parseFloat(textOf(k, 'per-minute').replace(/^\D+/, '')), u = UNIT[textOf(k, 'beat-unit')]; if (per > 0 && u) bpm = (per * u * (one(k, 'beat-unit-dot') ? 1.5 : 1)) / PPQ; }
            else if (k.tag === 'segno' || k.tag === 'coda') { if (!signs.some((q) => q.kind === k.tag)) signs.push({ m, kind: k.tag }); }
            else if (k.tag === 'dashes') { if (type === 'start' && st.words && st.words.t === t) { st.dashes.set(id, st.words); st.words = null; } else if (type === 'stop') close(take(st.dashes), t); }
            if (k.tag === 'words' && words) {
              const kind = lineFrom(low);
              if (isATempo(low)) { close(st.words, t); st.words = null; aTempos.push(here); }
              else if (kind && st.words?.t !== t) { close(st.words, t); st.words = { ...here, kind, any: kind === 'rit' || kind === 'accel' }; }
            }
          }
          const a = sound?.attr ?? {}, jump = jumpFrom(low) ?? (a.dacapo === 'yes' ? 'dc' : a.dalsegno ? 'ds' : a.tocoda ? 'toCoda' : a.fine ? 'fine' : null);
          const put = (kind: SignKind) => { if (!signs.some((q) => q.m === m && q.kind === kind)) signs.push({ m, kind }); };
          if (jump) put(jump);
          else if (words && !jump && !/rit|rall|accel|cresc|dim|a tempo|tempo/.test(low) && !(bpm > 0)) skipped.add('text');
          if (bpm > 0) { bpm = Math.min(300, Math.max(20, Math.round(bpm))); const prev = tempos.at(-1); if (prev?.m !== m) { if (prev?.bpm !== bpm) tempos.push({ m, bpm }); } }
        }
        longest = Math.max(longest, tick(pos) - base);
      }
      // "rit." with nothing to say where it stops lasts to the end of the measure.
      if (st.words) { close(st.words, base + Math.max(longest, 1)); st.words = null; }
    });

    const full = measureLen(now);
    let time = now;
    if (m === 0 && longest > 0 && longest < full && (implicit || cols[0][1])) {
      // A pickup: push it to the end of a full first measure.
      const by = full - longest, last = raws.slice(at0);
      if (implicit) { for (const q of [...last, ...dyns, ...aTempos, ...clefs.filter((c) => c.t > 0)]) shiftOne(q, by); for (const q of new Set([...spans, ...state.flatMap((s) => [...s.octave.values(), ...s.wedge.values(), ...s.dashes.values(), ...(s.pedal ? [s.pedal] : [])])])) { q.t += by; if (q.end !== undefined) q.end += by; } }
    } else if (longest > full || (implicit && longest > 0 && longest < full)) { time = timeFor(longest) ?? now; if (time !== now) own.push(m); }
    const was = times.at(-1);
    if (!was || was.num !== time.num || was.den !== time.den) times.push({ m, ...time });
    base += Math.max(measureLen(time), 1);
  }
  for (const s of state) for (const q of [s.pedal, ...s.octave.values(), ...s.wedge.values(), ...s.dashes.values()]) if (q) { q.end = base; spans.push(q); }

  // Voices: the ones that live on a staff come before visitors from the other hand.
  const tally = new Map<string, [number, number]>();
  for (const r of raws) { const c = tally.get(r.voice) ?? [0, 0]; c[r.staff]++; tally.set(r.voice, c); }
  const order = [0, 1].map((s) => [...tally].filter(([, c]) => c[s]).sort(([a, x], [b, y]) => Number(x[s] < x[1 - s]) - Number(y[s] < y[1 - s]) || a.localeCompare(b, 'en', { numeric: true })).map(([v]) => v));
  // A measure with three voices written may still only use two of them.
  const inM = new Map<string, Set<string>>();
  for (const r of raws) { const k = r.src + '/' + r.staff; inM.set(k, (inM.get(k) ?? new Set()).add(r.voice)); }
  for (const r of raws) {
    const o = order[r.staff];
    r.rank = o.length <= 2 ? o.indexOf(r.voice) : o.filter((v) => inM.get(r.src + '/' + r.staff)!.has(v)).indexOf(r.voice);
    r.notes.sort((a, b) => a.p - b.p);
  }
  const { score, lost, odd } = assemble({ title: title(root, name), composer: textOf(all(one(root, 'identification'), 'creator').find((c) => c.attr.type === 'composer')), measures: count, times, keys, tempos, signs, clefs, raws: raws.map(({ voice: _, src: _2, ...r }) => r), dyns, spans, aTempos, slurs });
  const others = parts.filter((p) => !used.includes(p));
  if (others.length) notes.push(`Sharp writes for piano, so only ${used.map((p) => `“${label(p)}”`).join(' and ')} came in. Left out: ${others.map((p) => `“${label(p)}”`).join(', ')}.`);
  if (lost) notes.push(`${lost} ${lost === 1 ? 'note' : 'notes'} didn't fit, because Sharp has two voices for each hand.`);
  if (odd.length) notes.push(`Check the rhythm in ${list(odd)}. It uses something Sharp can't write exactly, so it's very close rather than exact.`);
  if (own.length) notes.push(`${list(own)[0].toUpperCase() + list(own).slice(1)} had an unusual length and got ${own.length === 1 ? 'its' : 'their'} own time signature.`);
  if (skipped.size) notes.push(`Sharp doesn't have these yet, so they were left out: ${[...skipped].join(', ')}.`);
  if (!score.events.length) notes.push('There were no notes in this file.');
  return { score, notes };
}

const shiftOne = (q: { t: number } | { start: number }, by: number) => { if ('start' in q) q.start += by; else q.t += by; };

/** Keep at most one mark from each family that cannot share a note. */
function sortOut(m: Set<Mark>): Mark[] {
  if (m.has('tenuto') && m.has('staccato')) { m.delete('tenuto'); m.delete('staccato'); m.add('portato'); }
  const out: Mark[] = [];
  for (const g of [['portato', 'staccatissimo', 'staccato', 'tenuto'], ['marcato', 'accent'], ['trill', 'mordent', 'lowerMordent', 'turn'], ['fermata']] as Mark[][]) { const k = g.find((x) => m.has(x)); if (k) out.push(k); }
  return out;
}
function title(root: El, name: string) {
  const credit = all(root, 'credit').find((c) => textOf(c, 'credit-type') === 'title');
  return (textOf(root, 'work', 'work-title') || textOf(root, 'movement-title') || textOf(credit, 'credit-words') || name || 'Untitled').replace(/\s+/g, ' ').slice(0, 200);
}
