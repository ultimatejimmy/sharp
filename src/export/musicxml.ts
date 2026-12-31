import { chordXml, moveChord } from '../chords';
import { sung } from '../lyrics';
import { pieceOf, type Kit, type Piece } from '../drums';
import { fingering, type Place } from '../tab';
import { PPQ, at, clefAt, keyShift, layerOf, layout, measureLen, measureStarts, noteKey, partName, partsOf, placedLines, staffOf, type Clef, type Placed, type Score, type Staff } from '../model';
import { OCTAVES, context, notateMeasure, spell, type Item, type MeasureView } from '../notate';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TYPE: Record<number, string> = { 1920: 'whole', 960: 'half', 480: 'quarter', 240: 'eighth', 120: '16th', 60: '32nd', 30: '64th' };
const ACC: Record<string, string> = { '#': 'sharp', b: 'flat', n: 'natural', '##': 'double-sharp', bb: 'flat-flat' };
const ARTIC: Record<string, string> = { staccato: 'staccato', staccatissimo: 'staccatissimo', tenuto: 'tenuto', portato: 'detached-legato', accent: 'accent', marcato: 'strong-accent' };
const ORN: Record<string, string> = { trill: 'trill-mark', mordent: 'inverted-mordent', lowerMordent: 'mordent', turn: 'turn' };
export const JUMPS: Record<string, string> = { fine: 'Fine', dc: 'D.C.', ds: 'D.S.', dcFine: 'D.C. al Fine', dsFine: 'D.S. al Fine', dcCoda: 'D.C. al Coda', dsCoda: 'D.S. al Coda', toCoda: 'To Coda' };

const CLEF: Record<Clef, string> = { treble: '<sign>G</sign><line>2</line>', bass: '<sign>F</sign><line>4</line>', alto: '<sign>C</sign><line>3</line>', percussion: '<sign>percussion</sign>' };
const SHAPE: Record<string, string> = { X: 'x', CX: 'circle-x', DI: 'diamond', TU: 'triangle' };
const unpitched = (x: Piece) => `<unpitched><display-step>${x.at[0]}</display-step><display-octave>${x.at[1]}</display-octave></unpitched>`;
/** Staves are numbered within their instrument here. */
const clefXml = (st: Staff, c: Clef) => `<clef number="${st.k + 1}">${CLEF[c]}${st.eight ? `<clef-octave-change>${st.eight}</clef-octave-change>` : ''}</clef>`;
const dir = (type: string, k: number, place = 'below', sound = '') =>
  `<direction placement="${place}"><direction-type>${type}</direction-type><staff>${k + 1}</staff>${sound}</direction>`;

/** The syllables of each note. Between two parts of a word nothing needs to be said about the notes in between. */
function lyricsXml(s: Score): Map<string, string> {
  const out = new Map<string, string>(), add = (id: string, x: string) => out.set(id, (out.get(id) ?? '') + x), all = sung(s), mid = new Set(all.flatMap((w) => (w.join === '-' && w.until ? [`${w.until}/${w.n}`] : [])));
  for (const w of all) {
    const on = w.join === '-', was = mid.has(`${w.id}/${w.n}`);
    add(w.id, `<lyric number="${w.n + 1}"><syllabic>${on ? (was ? 'middle' : 'begin') : was ? 'end' : 'single'}</syllabic><text>${esc(w.text)}</text>${w.join === '_' ? '<extend type="start"/>' : ''}</lyric>`);
    if (w.join === '_' && w.until) add(w.until, `<lyric number="${w.n + 1}"><extend type="stop"/></lyric>`);
  }
  return out;
}

/** The directions that open or close each line, keyed by the note they hang on. */
function lineDirections(lines: Placed[], staves: Staff[]) {
  const open = new Map<string, string[]>(), close = new Map<string, string[]>(), slurs = new Map<string, string[]>();
  const glides = new Map<string, string[]>(), add = (m: Map<string, string[]>, k: string, v: string) => m.set(k, [...(m.get(k) ?? []), v]);
  lines.forEach((l, i) => {
    const n = (i % 6) + 1, s = staves[l.staff].k, low = staves[l.staff].n - 1;
    if (l.kind === 'slur') { add(slurs, l.from.id, `<slur type="start" number="${n}"/>`); add(slurs, l.to.id, `<slur type="stop" number="${n}"/>`); }
    else if (l.kind === 'gliss') { add(glides, l.from.id, `<glissando type="start" number="${n}" line-type="solid">gliss.</glissando>`); add(glides, l.to.id, `<glissando type="stop" number="${n}" line-type="solid"/>`); }
    else if (l.kind === 'cresc' || l.kind === 'dim') {
      add(open, l.from.id, dir(`<wedge type="${l.kind === 'cresc' ? 'crescendo' : 'diminuendo'}" number="${n}"/>`, s));
      add(close, l.to.id, dir(`<wedge type="stop" number="${n}"/>`, s));
    } else if (l.kind === 'pedal') {
      add(open, l.from.id, dir('<pedal type="start" line="no" sign="yes"/>', low, 'below', '<sound damper-pedal="yes"/>'));
      add(close, l.to.id, dir('<pedal type="stop" line="no" sign="yes"/>', low, 'below', '<sound damper-pedal="no"/>'));
    } else if (l.kind === 'rit' || l.kind === 'accel') add(open, l.from.id, dir(`<words font-style="italic">${l.kind}.</words>`, 0, 'above'));
    else {
      const o = OCTAVES[l.kind], size = Math.abs(o) * 7 + 1, place = o > 0 ? 'above' : 'below';
      add(open, l.from.id, dir(`<octave-shift type="${o > 0 ? 'down' : 'up'}" size="${size}" number="${n}"/>`, s, place));
      add(close, l.to.id, dir(`<octave-shift type="stop" size="${size}" number="${n}"/>`, s, place));
    }
  });
  return { open, close, slurs, glides };
}

export function toMusicXML(s: Score): string {
  const st = measureStarts(s), ctx = context(s), staves = layout(s), dirs = lineDirections(placedLines(s), staves), tab = fingering(s), words = lyricsXml(s);
  const views = Array.from({ length: s.measures }, (_, m) => notateMeasure(s, m, st[m], undefined, ctx)), parts = partsOf(s);
  const channel = (i: number) => (i % 15 >= 9 ? (i % 15) + 2 : (i % 15) + 1); // channel 10 is for drums
  const list = parts.map((p, i) => {
    const id = `P${i + 1}`, name = esc(partName(s, i)), inst = staves.find((x) => x.pi === i)!.inst, { kit } = inst, vol = p.level === undefined ? '' : `<volume>${Math.round(p.level * 100)}</volume>`;
    if (kit) { // every drum is listed as an instrument of its own, after the kit itself
      const mine = new Set(staves.filter((x) => x.pi === i).map((x) => x.i)), used = kit.pieces.filter((x) => s.events.some((e) => mine.has(staffOf(e.v)) && [...e.notes.map((n) => n.p), ...(e.grace?.notes ?? [])].some((q) => pieceOf(kit, q) === x)));
      const ch = `<midi-channel>${kit.ten ? 10 : channel(i)}</midi-channel><midi-program>${inst.gm + 1}</midi-program>`;
      return `<score-part id="${id}"><part-name>${name}</part-name><part-abbreviation>${esc(partName(s, i, true))}</part-abbreviation><score-instrument id="${id}-I1"><instrument-name>${esc(inst.name)}</instrument-name></score-instrument>${used.map((x) => `<score-instrument id="${id}-D${x.p}"><instrument-name>${esc(x.name)}</instrument-name></score-instrument>`).join('')}<midi-instrument id="${id}-I1">${ch}${vol}</midi-instrument>${used.map((x) => `<midi-instrument id="${id}-D${x.p}">${ch}<midi-unpitched>${x.p + 1}</midi-unpitched>${vol}</midi-instrument>`).join('')}</score-part>`;
    }
    return `<score-part id="${id}"><part-name>${name}</part-name><part-abbreviation>${esc(partName(s, i, true))}</part-abbreviation><score-instrument id="${id}-I1"><instrument-name>${esc(inst.name)}</instrument-name></score-instrument><midi-instrument id="${id}-I1"><midi-channel>${channel(i)}</midi-channel><midi-program>${inst.gm + 1}</midi-program>${p.level === undefined ? '' : `<volume>${Math.round(p.level * 100)}</volume>`}</midi-instrument></score-part>`;
  }).join('');
  // Which instruments show tab, and their tuning, for when the file comes back here.
  const tabs = parts.flatMap((p, i) => (p.tab || p.tuning ? [`P${i + 1}:${p.tab ? 1 : 0}:${esc(p.tuning ?? '')}`] : [])).join(' ');
  const h = s.head ?? {}, made = ([['composer', s.composer], ['arranger', h.arranger], ['lyricist', h.lyricist]] as [string, string | undefined][]).filter((x): x is [string, string] => !!x[1]);
  // Apps read a subtitle from here, and then expect to find everything else here as well.
  const credits = h.subtitle ? ([['title', s.title], ['subtitle', h.subtitle], ...made, ['rights', h.copyright]] as [string, string | undefined][]).filter((x) => x[1]).map(([k, v]) => `<credit page="1"><credit-type>${k}</credit-type><credit-words${k === 'title' || k === 'subtitle' || k === 'rights' ? ' justify="center"' : k === 'lyricist' ? '' : ' justify="right"'}>${esc(v!)}</credit-words></credit>`).join('') : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>${esc(s.title)}</work-title></work><identification>${made.map(([k, v]) => `<creator type="${k}">${esc(v)}</creator>`).join('')}${h.copyright ? `<rights>${esc(h.copyright)}</rights>` : ''}<encoding><software>Sharp</software></encoding>${tabs || h.notes || s.running ? `<miscellaneous>${tabs ? `<miscellaneous-field name="tab">${tabs}</miscellaneous-field>` : ''}${h.notes ? `<miscellaneous-field name="notes">${esc(h.notes)}</miscellaneous-field>` : ''}${s.running ? `<miscellaneous-field name="header-footer">${esc(JSON.stringify(s.running))}</miscellaneous-field>` : ''}</miscellaneous>` : ''}</identification>${credits}<part-list>${list}</part-list>
${parts.map((_, i) => `<part id="P${i + 1}">\n${partXml(s, st, views, staves.filter((x) => x.pi === i), dirs, tab, words)}\n</part>`).join('\n')}</score-partwise>
`;
}

function partXml(s: Score, st: number[], views: MeasureView[], staves: Staff[], dirs: ReturnType<typeof lineDirections>, tab: Map<string, Place>, words: Map<string, string>): string {
  const signs = s.signs ?? [], lead = staves[0].i === 0, { up } = staves[0]; // tempo and signs for everyone go in the top part
  // Players of some instruments read other notes than everyone hears.
  const written = (f: number) => f + keyShift(staves[0], f), octave = up ? staves[0].octave : 0;
  const transpose = up ? `<transpose><diatonic>${-Math.round((up * 7) / 12)}</diatonic><chromatic>${-up}</chromatic>${octave ? `<octave-change>${octave}</octave-change>` : ''}</transpose>` : '';
  const out: string[] = [];
  let ends: (Clef | null)[] = [];
  for (let m = 0; m < s.measures; m++) {
    const time = at(s.times, m), len = measureLen(time), fifths = at(s.keys, m).fifths;
    const has = (k: string) => signs.some((x) => x.m === m && x.kind === k);
    const endings = signs.filter((x) => x.kind === 'ending');
    out.push(`<measure number="${m + 1}">`);
    const start = endings.find((x) => x.m === m), stop = endings.find((x) => x.to === m);
    if (has('repeatStart') || start) out.push(`<barline location="left">${has('repeatStart') ? '<bar-style>heavy-light</bar-style>' : ''}${start ? `<ending number="${start.n}" type="start"/>` : ''}${has('repeatStart') ? '<repeat direction="forward"/>' : ''}</barline>`);
    const newKey = s.keys.some((x) => x.m === m), newTime = s.times.some((x) => x.m === m);
    const view = views[m], turn = staves.map((x) => (ends[x.i] ? clefXml(x, ends[x.i]!) : '')).join('');
    ends = view.ends;
    if (m === 0 || newKey || newTime || turn) {
      out.push('<attributes>');
      if (m === 0) out.push(`<divisions>${PPQ}</divisions>`);
      if (newKey && !staves[0].inst.kit) out.push(`<key><fifths>${written(fifths)}</fifths></key>`);
      if (newTime) out.push(`<time><beats>${time.num}</beats><beat-type>${time.den}</beat-type></time>`);
      if (m === 0) out.push(`<staves>${staves.length}</staves>` + staves.map((x) => clefXml(x, clefAt(s, x.i, 0))).join('') + transpose);
      out.push(turn);
      out.push('</attributes>');
    }
    const tempo = s.tempos.find((x) => x.m === m);
    if (tempo && lead) out.push(dir(`<metronome><beat-unit>quarter</beat-unit><per-minute>${tempo.bpm}</per-minute></metronome>`, 0, 'above', `<sound tempo="${tempo.bpm}"/>`));
    if (has('segno') && lead) out.push(dir('<segno/>', 0, 'above', '<sound segno="segno"/>'));
    if (has('coda') && lead) out.push(dir('<coda/>', 0, 'above', '<sound coda="coda"/>'));

    const part = signs.find((x) => x.m === m && x.kind === 'section'); if (part && lead) out.push(dir(`<rehearsal>${esc(part.name!)}</rehearsal>`, 0, 'above'));

    let first = true;
    const chords = lead ? (s.chords ?? []).filter((c) => c.t >= st[m] && c.t < st[m] + len) : [];
    view.voices.forEach((items, v) => {
      const mine = staves.find((x) => x.i === staffOf(v)); if (!mine || !items.length) return;
      const voice = mine.k * 4 + layerOf(v) + 1;
      if (!first) out.push(`<backup><duration>${len}</duration></backup>`);
      const top = first; first = false;
      items.forEach((it, i) => {
        if (top) for (const c of chords) if (c.t - st[m] >= it.start && c.t - st[m] < it.start + it.ticks) out.push(chordXml(moveChord(c.name, keyShift(staves[0], fifths)), c.t - st[m] - it.start, 1));
        if (it.turn) out.push(`<attributes>${clefXml(mine, it.clef!)}</attributes>`);
        if (it.first) {
          out.push(...(dirs.open.get(it.ev!.id) ?? []));
          if (it.ev!.dyn) out.push(dir(`<dynamics><${it.ev!.dyn}/></dynamics>`, mine.k));
          if (it.ev!.text) out.push(dir(`<words font-style="italic">${esc(it.ev!.text)}</words>`, mine.k, 'above'));
          if (it.ev!.aTempo) out.push(dir('<words font-style="italic">a tempo</words>', 0, 'above'));
          const g = it.ev!.grace;
          g?.notes.forEach((p) => {
            const drum = mine.inst.kit && pieceOf(mine.inst.kit, p);
            if (drum) { out.push(`<note><grace${g.slash ? ' slash="yes"' : ''}/>${unpitched(drum)}<instrument id="P${mine.pi + 1}-D${drum.p}"/><voice>${voice}</voice><type>${g.notes.length > 1 ? '16th' : 'eighth'}</type>${drum.head ? `<notehead>${SHAPE[drum.head]}</notehead>` : ''}<staff>${mine.k + 1}</staff></note>`); return; }
            const x = spell(p + up - 12 * octave, written(fifths));
            out.push(`<note><grace${g.slash ? ' slash="yes"' : ''}/><pitch><step>${x.step}</step>${x.alter ? `<alter>${x.alter}</alter>` : ''}<octave>${x.octave}</octave></pitch><voice>${voice}</voice><type>${g.notes.length > 1 ? '16th' : 'eighth'}</type><staff>${mine.k + 1}</staff></note>`);
          });
        }
        out.push(note(it, mine.k, voice, items[i - 1], items[i + 1], dirs.slurs, dirs.glides, mine.part.tab ? tab : null, octave, words, mine.inst.kit && { kit: mine.inst.kit, id: `P${mine.pi + 1}` }));
        if (it.last) out.push(...(dirs.close.get(it.ev!.id) ?? []));
      });
    });
    const jump = signs.find((x) => x.m === m && JUMPS[x.kind]);
    if (jump && lead) {
      const k = jump.kind, sound = k === 'fine' ? ' fine="yes"' : k === 'toCoda' ? ' tocoda="coda"' : k.startsWith('dc') ? ' dacapo="yes"' : ' dalsegno="segno"';
      out.push(dir(`<words font-weight="bold">${JUMPS[k]}</words>`, 0, 'above', `<sound${sound}/>`));
    }
    const style = has('repeatEnd') || has('final') || (m === s.measures - 1 && !has('double')) ? 'light-heavy' : has('double') ? 'light-light' : '';
    if (style || stop) out.push(`<barline location="right">${style ? `<bar-style>${style}</bar-style>` : ''}${stop ? `<ending number="${stop.n}" type="stop"/>` : ''}${has('repeatEnd') ? '<repeat direction="backward"/>' : ''}</barline>`);
    out.push('</measure>');
  }
  return out.join('\n');
}

function note(it: Item, k: number, voice: number, prev: Item | undefined, next: Item | undefined, slurs: Map<string, string[]>, glides: Map<string, string[]>, tab: Map<string, Place> | null, octave: number, words: Map<string, string>, drums?: { kit: Kit; id: string }): string {
  const staff = k + 1;
  if (it.kind === 'hidden' && !it.tuplet) return `<forward><duration>${it.ticks}</duration><voice>${voice}</voice><staff>${staff}</staff></forward>`;
  const type = it.wholeMeasure ? '' : `<type>${TYPE[it.type]}</type>${'<dot/>'.repeat(it.dots)}`;
  const mod = it.shake !== undefined ? '<time-modification><actual-notes>2</actual-notes><normal-notes>1</normal-notes></time-modification>' : it.ratio ? `<time-modification><actual-notes>${it.ratio[0]}</actual-notes><normal-notes>${it.ratio[1]}</normal-notes></time-modification>` : '';
  const tup = !it.tuplet ? '' :
    (prev?.tuplet !== it.tuplet ? '<tuplet type="start" bracket="yes"/>' : '') + (next?.tuplet !== it.tuplet ? '<tuplet type="stop"/>' : '');
  if (it.kind !== 'note')
    return `<note${it.kind === 'hidden' ? ' print-object="no"' : ''}><rest${it.wholeMeasure ? ' measure="yes"' : ''}/><duration>${it.ticks}</duration><voice>${voice}</voice>${type}${mod}<staff>${staff}</staff>${tup ? `<notations>${tup}</notations>` : ''}</note>`;
  const marks = it.first ? it.ev!.marks ?? [] : [];
  const orn = marks.filter((x) => ORN[x]).map((x) => `<${ORN[x]}/>`).join('') + (it.shake !== undefined ? `<tremolo type="${it.shake ? 'stop' : 'start'}">3</tremolo>` : marks.filter((x) => /^trem/.test(x)).map((x) => `<tremolo type="single">${x[4]}</tremolo>`).join('')), art = marks.filter((x) => ARTIC[x]).map((x) => `<${ARTIC[x]}/>`).join('');
  const hung = slurs.get(it.ev!.id) ?? [];
  const extra = hung.filter((x) => (x.includes('start') ? it.first : it.last)).join('') + tup + (orn ? `<ornaments>${orn}</ornaments>` : '') + (art ? `<articulations>${art}</articulations>` : '') + (marks.includes('fermata') ? '<fermata type="upright"/>' : '');
  const roll = marks.includes('roll') ? '<arpeggiate/>' : marks.includes('rollDown') ? '<arpeggiate direction="down"/>' : '', slid = glides.get(it.ev!.id) ?? [];
  const where = (p: number) => { const f = it.first ? tab?.get(noteKey(it.ev!.id, p)) : undefined, n = it.first && it.ev!.notes.find((x) => x.p === p)?.finger, t = (n ? `<fingering>${n}</fingering>` : '') + (f && f.string >= 0 ? `<string>${f.string + 1}</string><fret>${f.fret}</fret>` : ''); return t && `<technical>${t}</technical>`; };
  return it.heads.map((h, i) => {
    const color = h.color ? ` color="${h.color.toUpperCase()}"` : '';
    const ties = (h.tieFrom ? '<tie type="stop"/>' : '') + (h.tieTo ? '<tie type="start"/>' : '');
    const nots = (h.tieFrom ? '<tied type="stop"/>' : '') + (h.tieTo ? '<tied type="start"/>' : '') + (i === 0 ? extra : '') + (i === it.heads.length - 1 ? slid.filter((x) => (x.includes('start') ? it.last : it.first)).join('') : '') + where(h.p) + roll;
    // MusicXML records the sounding pitch; the octave line explains the written one. Transposing instruments are the exception.
    const drum = drums && pieceOf(drums.kit, h.p);
    return `<note${color}>${i ? '<chord/>' : ''}${drum ? unpitched(drum) : `<pitch><step>${h.step}</step>${h.alter ? `<alter>${h.alter}</alter>` : ''}<octave>${h.octave + h.shift - octave}</octave></pitch>`}<duration>${it.ticks}</duration>${ties}${drum ? `<instrument id="${drums!.id}-D${drum.p}"/>` : ''}<voice>${voice}</voice>${type}${h.accidental ? `<accidental>${ACC[h.accidental]}</accidental>` : ''}${mod}${drum ? `<stem>${voice % 4 === 2 ? 'down' : 'up'}</stem>` : ''}${color || drum?.head ? `<notehead${color}>${drum?.head ? SHAPE[drum.head] : 'normal'}</notehead>` : ''}<staff>${staff}</staff>${nots ? `<notations>${nots}</notations>` : ''}${i === 0 && it.first ? words.get(it.ev!.id) ?? '' : ''}</note>`;
  }).join('');
}
