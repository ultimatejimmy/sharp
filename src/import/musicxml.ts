// Reads MusicXML, the format flat.io, MuseScore and the rest use to swap scores.
import { pieceAt, pieceOf, type Shape } from '../drums';
import { tidyRunning } from '../running';
import { chordFrom, moveChord } from '../chords';
import { fillHolds, VERSES } from '../lyrics';
import { INSTRUMENTS, TUNINGS, guessInstrument, instrument, type Instrument } from '../instruments';
import { DYNS, MAX_STAVES, PPQ, measureLen, partName, whoIsWho, type Part, uid, type ClefChange, type Dyn, type KeySig, type Mark, type Note, type Sign, type SignKind, type Tempo, type TimeSig } from '../model';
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
const SHAPE: Record<string, Shape> = { x: 'X', cross: 'X', 'circle-x': 'CX', 'circle dot': 'CX', circled: 'CX', diamond: 'DI', triangle: 'TU', 'inverted triangle': 'TU' };

interface Raw extends Loose { voice: string; src: number }

export function fromMusicXML(text: string, name = ''): Imported {
  const root = parseXml(text);
  if (root.tag !== 'score-partwise') throw new Error(root.tag === 'score-timewise' ? 'timewise' : 'Not MusicXML');
  const parts = all(root, 'part').filter((p) => all(p, 'measure').length);
  if (!parts.length) throw new Error('Empty score');
  const info = new Map(all(one(root, 'part-list'), 'score-part').map((p) => [p.attr.id, p]));
  const label = (p: El) => (textOf(info.get(p.attr.id), 'part-name') || 'an unnamed part').replace(/\s+/g, ' ').trim().slice(0, 40);
  const ours = textOf(one(root, 'identification'), 'encoding', 'software') === 'Sharp';

  const guess = (p: El): Instrument | null => {
    const el = info.get(p.attr.id), exact = textOf(el, 'score-instrument', 'instrument-name').toLowerCase(), gm = numOf(el, 'midi-instrument', 'midi-program');
    return INSTRUMENTS.find((x) => x.name.toLowerCase() === exact) ?? guessInstrument(label(p) === 'an unnamed part' ? exact : label(p), gm === undefined ? undefined : gm - 1);
  };
  const tabs = new Map((ours ? all(one(one(root, 'identification'), 'miscellaneous'), 'miscellaneous-field') : []).filter((x) => x.attr.name === 'tab').flatMap((x) => x.text.trim().split(/\s+/)).map((x) => x.split(':')).map(([id, on, tuning]) => [id, { on: on === '1', tuning }]));
  /** The tuning written next to a tab staff, if it is one we know. */
  const tuned = (p: El): string | undefined => {
    const list = all(p, 'measure').slice(0, 1).flatMap((m) => all(m, 'attributes')).flatMap((a) => all(a, 'staff-details')).flatMap((d) => all(d, 'staff-tuning'))
      .sort((a, b) => +(b.attr.line ?? 0) - +(a.attr.line ?? 0)).map((x) => ((numOf(x, 'tuning-octave') ?? 0) + 1) * 12 + STEP[textOf(x, 'tuning-step')] + (numOf(x, 'tuning-alter') ?? 0)).join();
    return Object.keys(TUNINGS).find((k) => TUNINGS[k].strings.join() === list);
  };
  // What each written staff becomes. Tab repeats the notes of the staff above it, so those are only counted once.
  let room = 0;
  /** How far this part is written above what it sounds, without octaves, in semitones and in fifths. */
  const away = (p: El) => { const c = numOf(all(p, 'measure').slice(0, 1).flatMap((m) => all(m, 'attributes')).find((a) => one(a, 'transpose')), 'transpose', 'chromatic') ?? 0, up = ((-c % 12) + 12) % 12; return { up, fifths: (((7 * up) % 12) + 17) % 12 - 5 }; };
  const seats = parts.map((p) => {
    const atts = all(p, 'measure').slice(0, 1).flatMap((m) => all(m, 'attributes')), n = Math.max(1, ...atts.map((a) => numOf(a, 'staves') ?? 1));
    const signs0 = new Map(atts.flatMap((a) => all(a, 'clef')).reverse().map((c) => [+(c.attr.number ?? 1) || 1, textOf(c, 'sign')]));
    const isTab = (k: number) => signs0.get(k + 1) === 'TAB', only = Array.from({ length: n }, (_, k) => isTab(k)).every(Boolean);
    const has = (tag: string) => all(p, 'measure').some((m) => m.kids.some((x) => x.tag === 'note' && one(x, tag))), pitched = has('pitch') || has('unpitched') || parts.length === 1;
    const g = guess(p), drums = [...signs0.values()].includes('percussion') || (has('unpitched') && !has('pitch')), inst = !drums || g?.kit ? g : instrument(/drum|kit|batt/i.test(label(p)) ? 'drums' : 'percussion');
    /** The drum each of the part's instruments stands for. */
    const pieces = new Map(all(info.get(p.attr.id), 'midi-instrument').flatMap((x) => { const n = numOf(x, 'midi-unpitched'); return n && inst?.kit ? [[x.attr.id, pieceOf(inst.kit, n - 1).p] as const] : []; }));
    let k = 0; const map = Array.from({ length: n }, (_, i) => (isTab(i) && !only ? -1 : k++));
    const fits = pitched && room + k <= MAX_STAVES, base = room; if (fits) room += k;
    return { p, map, n: k, base, fits, pitched, tab: tabs.get(p.attr.id)?.on ?? [...signs0.values()].includes('TAB'), tuning: tabs.get(p.attr.id)?.tuning || tuned(p), inst, pieces, away: away(p) };
  });
  const uses = seats.filter((x) => x.fits), used = uses.map((x) => x.p), plain = uses.every((x) => x.n === 1 && !x.tab && (!x.inst || x.inst.id === 'piano'));
  // Two single staves of piano are its two hands. One on its own is sorted into the hands by its clef.
  const reads = (x: (typeof seats)[number]) => x.away.up > 0 && x.inst?.reads?.up === x.away.up;
  const lone = plain && used.length === 1, hands = plain && used.length === 2;
  const score0: Part[] | undefined = lone || hands ? undefined : uses.map((x) => {
    const inst = x.inst ?? instrument('piano'), n = Math.max(1, x.n), vol = numOf(info.get(x.p.attr.id), 'midi-instrument', 'volume');
    return { inst: inst.id, name: label(x.p), ...(n === inst.staves.length ? {} : { staves: n }), ...(x.tab && inst.strings ? { tab: true } : {}), ...(reads(x) ? { transposed: true } : {}), ...(x.tuning && x.tuning in TUNINGS && inst.strings?.length === 6 ? { tuning: x.tuning } : {}), ...(ours && vol !== undefined ? { level: Math.min(1, Math.max(0, vol / 100)) } : {}) };
  });
  // A name that only says what the instrument is adds nothing.
  score0?.forEach((p, i) => { const bare = score0.map((q, j) => (j === i || partName({ parts: [{ ...q, name: undefined }] }, 0) === q.name ? { ...q, name: undefined } : q)); if (partName({ parts: bare }, i).toLowerCase() === p.name!.toLowerCase() || p.name === 'an unnamed part') delete p.name; });

  const notes: string[] = [], skipped = new Set<string>();
  const times: TimeSig[] = [], keys: KeySig[] = [], tempos: Tempo[] = [], signs: Sign[] = [];
  const raws: Raw[] = [], dyns: (Mark0 & { dyn: Dyn })[] = [], spans: Span0[] = [], aTempos: Mark0[] = [], slurs: { a: string; b: string; kind?: 'gliss' }[] = [], texts: (Mark0 & { text: string })[] = [];
  const count = Math.max(...used.map((p) => all(p, 'measure').length));
  const cols = used.map((p) => all(p, 'measure')), state = used.map(() => ({ div: 1, move: 0, clefs: ['G'] as string[], octave: new Map<string, Span0>(), wedge: new Map<string, Span0>(), pedal: null as Span0 | null, words: null as Span0 | null, dashes: new Map<string, Span0>(), glide: new Map<string, string>(), slur: [] as { key: string; n: string; id: string | null }[], grace: new Map<string, { notes: number[]; slash: boolean }>() }));
  let now: { num: number; den: number } = { num: 4, den: 4 }, base = 0, fifths = 0, turn = 0; // turn: from the first part's key to everyone's
  const clefs: ClefChange[] = [], chords = new Map<number, string>();
  const own: number[] = []; // measures that are not the length the signature says

  for (let m = 0; m < count; m++) {
    const at0 = raws.length;
    let longest = 0, implicit = false;
    cols.forEach((col, pi) => {
      const el = col[m], st = state[pi]; if (!el) return;
      implicit ||= el.attr.implicit === 'yes';
      const seat = uses[pi], strung = !!seat.inst?.strings && seat.tab;
      /** -1 for a tab staff that only repeats another. */
      const staffOf = (x: El): number => { if (hands) return pi; if (lone) return st.clefs[0] === 'F' ? 1 : 0; const k = seat.map[Math.min(seat.map.length, numOf(x, 'staff') ?? 1) - 1] ?? 0; return k < 0 ? -1 : seat.base + k; };
      let pos = 0, lastStart = 0;
      const tick = (d: number) => base + Math.round((d * PPQ) / st.div);
      const close = (s: Span0 | null | undefined, t: number) => { if (s) { s.end = t; if (t > s.t) spans.push(s); } };
      for (const x of el.kids) {
        if (x.tag === 'attributes') {
          st.div = numOf(x, 'divisions') || st.div;
          if (one(x, 'transpose')) st.move = (numOf(x, 'transpose', 'chromatic') ?? 0) + 12 * (numOf(x, 'transpose', 'octave-change') ?? 0);
          for (const c of all(x, 'clef')) {
            const n = (+(c.attr.number ?? 1) || 1) - 1, sign = textOf(c, 'sign'), k = seat.map[n] ?? -1, staff = hands ? pi : k < 0 ? -1 : seat.base + k;
            st.clefs[n] = sign;
            // A single staff is sorted into the hands by its clef instead.
            if (!lone && staff >= 0 && 'GFC'.includes(sign || '-')) clefs.push({ t: tick(pos), staff, clef: sign === 'G' ? 'treble' : sign === 'C' && (numOf(c, 'line') ?? 3) === 3 ? 'alto' : 'bass' });
          }
          if (pi) continue;
          // A clarinet's own key is not the key everyone hears.
          const k0 = numOf(x, 'key', 'fifths'), by = ((((7 * st.move) % 12) + 17) % 12) - 5, most = by ? 6 : 7, k = k0 === undefined ? undefined : k0 + by > most ? k0 + by - 12 : k0 + by < -most ? k0 + by + 12 : k0 + by;
          if (k !== undefined) turn = k - k0!;
          if (k !== undefined && Math.abs(k) <= 7 && (k !== fifths || !keys.length)) { fifths = k; keys.push({ m, fifths }); }
          const beats = textOf(x, 'time', 'beats').split('+').reduce((a, b) => a + Number(b), 0), den = numOf(x, 'time', 'beat-type');
          if (beats > 0 && beats < 100 && den && [1, 2, 4, 8, 16, 32].includes(den)) now = { num: beats, den };
        } else if (x.tag === 'backup') pos -= numOf(x, 'duration') ?? 0;
        else if (x.tag === 'forward') pos += numOf(x, 'duration') ?? 0;
        else if (x.tag === 'note') {
          const d = numOf(x, 'duration') ?? 0, chord = !!one(x, 'chord'), grace = one(x, 'grace'), start = chord ? lastStart : pos;
          if (!chord && !grace) { lastStart = pos; pos += d; }
          longest = Math.max(longest, tick(pos) - base);
          const { kit } = seat.inst ?? {}, un = one(x, 'unpitched'), step = textOf(x, 'pitch', 'step') || (un && kit ? textOf(un, 'display-step') || 'B' : '');
          if (!(step in STEP) || one(x, 'cue')) continue;
          const alter = Math.round(numOf(x, 'pitch', 'alter') ?? 0), p = kit && (un || st.clefs.includes('percussion'))
            ? seat.pieces.get(one(x, 'instrument')?.attr.id ?? '') ?? pieceAt(kit, step + (numOf(x, 'pitch', 'octave') ?? numOf(un, 'display-octave') ?? 4), SHAPE[textOf(x, 'notehead')] ?? '').p
            : (numOf(x, 'pitch', 'octave')! + 1) * 12 + STEP[step] + alter + st.move;
          if (!(p >= 0 && p < 128)) continue;
          const staff = staffOf(x); if (staff < 0) continue;
          const voice = pi + '/' + (textOf(x, 'voice') || '1'), key = voice + '/' + staff;
          const nots = all(x, 'notations');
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
          // Spelled the way the part shows it: in its player's key, or in everyone's.
          const { up } = seat.away, f = reads(seat) ? fifths + (fifths + seat.inst!.reads!.fifths > 7 ? seat.inst!.reads!.fifths - 12 : seat.inst!.reads!.fifths) : fifths;
          const note: Note = kit ? { p } : reads(seat) ? { ...written(p + up, step, f), p } : up ? { p } : written(p, step, fifths);
          all(x, 'lyric').forEach((l, i) => {
            const n = (parseInt(l.attr.number ?? '', 10) || i + 1) - 1, t = l.kids.filter((k) => k.tag === 'text' || k.tag === 'elision').map((k) => k.text.trim() || (k.tag === 'elision' ? '‿' : '')).join('').replace(/\s+/g, '\u00a0').slice(0, 40);
            if (n >= VERSES) { skipped.add(`more than ${VERSES} verses of lyrics`); return; } if (!t || t === '_' || t === '*') return;
            const list = (e.lyrics ??= []), held = one(l, 'extend'); while (list.length <= n) list.push('');
            list[n] = /^(begin|middle)$/.test(textOf(l, 'syllabic')) ? t.replace(/-+$/, '') + '-' : t.replace(/[-_]+$/, '') + (held && held.attr.type !== 'stop' ? '_' : '');
          });
          const color = (x.attr.color ?? one(x, 'notehead')?.attr.color ?? '').replace(/^#(?:[0-9a-f]{2})?([0-9a-f]{6})$/i, '#$1').toLowerCase();
          if (/^#[0-9a-f]{6}$/.test(color) && color !== '#000000') note.color = color;
          if (all(x, 'tie').some((q) => q.attr.type === 'start') || nots.some((n) => all(n, 'tied').some((q) => q.attr.type === 'start'))) note.tie = true;
          const str = strung ? nots.flatMap((n) => all(n, 'technical')).map((n) => numOf(n, 'string')).find((n) => n) : undefined;
          if (str && str <= seat.inst!.strings!.length) note.str = str - 1;
          const finger = nots.flatMap((n) => all(n, 'technical')).map((n) => numOf(n, 'fingering')).find((n) => n); if (finger && Number.isInteger(finger) && finger > 0 && finger < 6 && !kit) note.finger = finger;
          if (!e.notes.some((q) => q.p === p)) e.notes.push(note);
          const marks = new Set<Mark>(e.marks);
          for (const n of nots) {
            for (const g of [...all(n, 'articulations'), ...all(n, 'ornaments')]) for (const k of g.kids) if (MARK[k.tag]) marks.add(MARK[k.tag]);
            if (one(n, 'fermata')) marks.add('fermata');
            const roll = one(n, 'arpeggiate'); if (roll) marks.add(roll.attr.direction === 'down' ? 'rollDown' : 'roll');
            for (const q of all(n, 'ornaments').flatMap((o) => all(o, 'tremolo'))) { if (q.attr.type === 'start') marks.add('shake'); else if (q.attr.type !== 'stop') marks.add(`trem${Math.min(3, Math.max(1, Math.round(+q.text) || 3))}` as Mark); }
            for (const s of [...all(n, 'glissando'), ...all(n, 'slide')]) { const k = s.tag + (s.attr.number ?? '1') + '/' + pi; if (s.attr.type === 'start') st.glide.set(k, e.id); else { const a = st.glide.get(k); st.glide.delete(k); if (a && a !== e.id && !kit) slurs.push({ a, b: e.id, kind: 'gliss' }); } }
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
        } else if (x.tag === 'harmony') {
          const root = textOf(x, 'root', 'root-step') || (textOf(x, 'kind') === 'none' ? 'C' : ''), t = tick(pos + (numOf(x, 'offset') ?? 0));
          const name = root && chordFrom({ root, alter: Math.round(numOf(x, 'root', 'root-alter') ?? 0), kind: textOf(x, 'kind'), text: one(x, 'kind')?.attr.text, bass: textOf(x, 'bass', 'bass-step'), bassAlter: Math.round(numOf(x, 'bass', 'bass-alter') ?? 0), degrees: all(x, 'degree').map((d) => ({ value: numOf(d, 'degree-value') ?? 0, alter: numOf(d, 'degree-alter') ?? 0, type: textOf(d, 'degree-type') })) });
          if (!name) skipped.add('some chord symbols'); else if (!chords.has(t)) chords.set(t, moveChord(name, pi ? -uses[pi].away.fifths : turn));
        }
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
          const t = tick(pos + (numOf(x, 'offset') ?? 0)), staff = Math.max(staffOf(x), uses[pi].base * +!plain), sound = x.tag === 'sound' ? x : one(x, 'sound');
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
            else if (k.tag === 'rehearsal') { const name = k.text.trim().slice(0, 40); if (name && !signs.some((q) => q.kind === 'section' && q.m === m)) signs.push({ m, kind: 'section', name }); }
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
          else if (/[^\W\d_]{2}/u.test(words) && !lineFrom(low) && !isATempo(low) && !texts.some((q) => q.t === t && q.text === words)) texts.push({ ...here, text: words.replace(/\s+/g, ' ') });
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
      if (implicit) { const moved = [...chords]; chords.clear(); for (const [t, name] of moved) chords.set(t + by, name); for (const q of [...last, ...dyns, ...aTempos, ...texts, ...clefs.filter((c) => c.t > 0)]) shiftOne(q, by); for (const q of new Set([...spans, ...state.flatMap((s) => [...s.octave.values(), ...s.wedge.values(), ...s.dashes.values(), ...(s.pedal ? [s.pedal] : [])])])) { q.t += by; if (q.end !== undefined) q.end += by; } }
    } else if (longest > full || (implicit && longest > 0 && longest < full)) { time = timeFor(longest) ?? now; if (time !== now) own.push(m); }
    const was = times.at(-1);
    if (!was || was.num !== time.num || was.den !== time.den) times.push({ m, ...time });
    base += Math.max(measureLen(time), 1);
  }
  for (const s of state) for (const q of [s.pedal, ...s.octave.values(), ...s.wedge.values(), ...s.dashes.values()]) if (q) { q.end = base; spans.push(q); }

  // Voices: the ones that live on a staff come before visitors from the other hand.
  const tally = new Map<string, number[]>();
  for (const r of raws) { const c = tally.get(r.voice) ?? Array.from({ length: Math.max(2, room) }, () => 0); c[r.staff]++; tally.set(r.voice, c); }
  const order = Array.from({ length: Math.max(2, room) }, (_, s) => [...tally].filter(([, c]) => c[s]).sort(([a, x], [b, y]) => Number(x[s] < Math.max(...x)) - Number(y[s] < Math.max(...y)) || a.localeCompare(b, 'en', { numeric: true })).map(([v]) => v));
  // A measure with three voices written may still only use two of them.
  const inM = new Map<string, Set<string>>();
  for (const r of raws) { const k = r.src + '/' + r.staff; inM.set(k, (inM.get(k) ?? new Set()).add(r.voice)); }
  for (const r of raws) {
    const o = order[r.staff];
    r.rank = o.length <= 2 ? o.indexOf(r.voice) : o.filter((v) => inM.get(r.src + '/' + r.staff)!.has(v)).indexOf(r.voice);
    r.notes.sort((a, b) => a.p - b.p);
  }
  // When every part says "rit." it still only slows down once.
  const once = new Set<string>(), heard = spans.filter((q) => { if (q.kind !== 'rit' && q.kind !== 'accel') return true; const k = q.kind + q.t; return !once.has(k) && !!once.add(k); });
  const ident = one(root, 'identification'), made = (k: string) => all(ident, 'creator').filter((c) => c.attr.type === k).map((c) => c.text.trim()).join(', ');
  const who = whoIsWho([made('composer')]), words = (k: string) => all(root, 'credit').filter((c) => textOf(c, 'credit-type') === k).map((c) => textOf(c, 'credit-words')).join(' ');
  const head = { subtitle: words('subtitle'), arranger: made('arranger') || who.arranger, lyricist: made('lyricist') || made('poet') || who.lyricist, copyright: textOf(ident, 'rights'), notes: all(one(ident, 'miscellaneous'), 'miscellaneous-field').find((x) => x.attr.name === 'notes')?.text };
  const { score: bare, lost, odd } = assemble({ parts: score0, title: title(root, name), composer: who.composer, head, measures: count, times, keys, tempos, signs, clefs, raws: raws.map(({ voice: _, src: _2, ...r }) => r), dyns, spans: heard, aTempos, slurs, texts });
  const score = fillHolds(bare), end = base; if (chords.size) score.chords = [...chords].filter(([t]) => t >= 0 && t < end).sort((a, b) => a[0] - b[0]).map(([t, name]) => ({ t, name }));
  const empty = seats.filter((x) => !x.pitched), late = seats.filter((x) => x.pitched && !x.fits), said = (l: typeof seats) => l.map((x) => `“${label(x.p)}”`).join(', ');
  if (empty.length) notes.push(`${empty.length === 1 ? 'This part has' : 'These parts have'} no notes, so ${empty.length === 1 ? 'it was' : 'they were'} left out: ${said(empty)}.`);
  if (late.length) notes.push(`There were too many instruments for one score. Left out: ${said(late)}.`);
  const unsure = uses.filter((x) => !x.inst);
  if (!plain && unsure.length) notes.push(`Sharp doesn't have a sound for ${said(unsure)}, so ${unsure.length === 1 ? 'it uses' : 'they use'} the piano. You can change that under Instruments.`);
  if (lost) notes.push(`${lost} ${lost === 1 ? 'note' : 'notes'} didn't fit, because Sharp has two voices for each staff.`);
  if (odd.length) notes.push(`Check the rhythm in ${list(odd)}. It uses something Sharp can't write exactly, so it's very close rather than exact.`);
  if (own.length) notes.push(`${list(own)[0].toUpperCase() + list(own).slice(1)} had an unusual length and got ${own.length === 1 ? 'its' : 'their'} own time signature.`);
  if (skipped.size) notes.push(`Sharp doesn't have these yet, so they were left out: ${[...skipped].join(', ')}.`);
  if (!score.events.length) notes.push('There were no notes in this file.');
  try {
    const kept = tidyRunning(JSON.parse(all(one(ident, 'miscellaneous'), 'miscellaneous-field').find((x) => x.attr.name === 'header-footer')?.text ?? 'null'));
    if (kept) score.running = kept;
  } catch { /* someone else's field of the same name */ }
  return { score, notes };
}

const shiftOne = (q: { t: number } | { start: number }, by: number) => { if ('start' in q) q.start += by; else q.t += by; };

/** Keep at most one mark from each family that cannot share a note. */
function sortOut(m: Set<Mark>): Mark[] {
  if (m.has('tenuto') && m.has('staccato')) { m.delete('tenuto'); m.delete('staccato'); m.add('portato'); }
  const out: Mark[] = [];
  for (const g of [['portato', 'staccatissimo', 'staccato', 'tenuto'], ['marcato', 'accent'], ['trill', 'mordent', 'lowerMordent', 'turn'], ['fermata'], ['rollDown', 'roll'], ['shake', 'trem3', 'trem2', 'trem1']] as Mark[][]) { const k = g.find((x) => m.has(x)); if (k) out.push(k); }
  return out;
}
function title(root: El, name: string) {
  const credit = all(root, 'credit').find((c) => textOf(c, 'credit-type') === 'title');
  return (textOf(root, 'work', 'work-title') || textOf(root, 'movement-title') || textOf(credit, 'credit-words') || name || 'Untitled').replace(/\s+/g, ' ').slice(0, 200);
}
