import { PPQ, at, layerOf, measureLen, measureStarts, staffOf, type Score } from '../model';
import { notateMeasure, type Item } from '../notate';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const TYPE: Record<number, string> = { 1920: 'whole', 960: 'half', 480: 'quarter', 240: 'eighth', 120: '16th', 60: '32nd' };
const ACC: Record<string, string> = { '#': 'sharp', b: 'flat', n: 'natural', '##': 'double-sharp', bb: 'flat-flat' };

export function toMusicXML(s: Score): string {
  const st = measureStarts(s);
  const out: string[] = [];
  for (let m = 0; m < s.measures; m++) {
    const time = at(s.times, m), len = measureLen(time);
    out.push(`<measure number="${m + 1}">`);
    const newKey = s.keys.some((x) => x.m === m), newTime = s.times.some((x) => x.m === m);
    if (m === 0 || newKey || newTime) {
      out.push('<attributes>');
      if (m === 0) out.push(`<divisions>${PPQ}</divisions>`);
      if (newKey) out.push(`<key><fifths>${at(s.keys, m).fifths}</fifths></key>`);
      if (newTime) out.push(`<time><beats>${time.num}</beats><beat-type>${time.den}</beat-type></time>`);
      if (m === 0) out.push('<staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>');
      out.push('</attributes>');
    }
    const tempo = s.tempos.find((x) => x.m === m);
    if (tempo) out.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempo.bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${tempo.bpm}"/></direction>`);

    let first = true;
    notateMeasure(s, m, st[m]).voices.forEach((items, v) => {
      if (!items.length) return;
      if (!first) out.push(`<backup><duration>${len}</duration></backup>`);
      first = false;
      items.forEach((it, i) => out.push(note(it, v, items[i - 1], items[i + 1])));
    });
    out.push('</measure>');
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>${esc(s.title)}</work-title></work><identification>${s.composer ? `<creator type="composer">${esc(s.composer)}</creator>` : ''}<encoding><software>Sharp</software></encoding></identification><part-list><score-part id="P1"><part-name>Piano</part-name><score-instrument id="P1-I1"><instrument-name>Piano</instrument-name></score-instrument><midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>1</midi-program></midi-instrument></score-part></part-list><part id="P1">
${out.join('\n')}
</part></score-partwise>
`;
}

function note(it: Item, v: number, prev?: Item, next?: Item): string {
  const staff = staffOf(v) + 1, voice = staffOf(v) * 4 + layerOf(v) + 1;
  if (it.kind === 'hidden' && !it.tuplet) return `<forward><duration>${it.ticks}</duration><voice>${voice}</voice><staff>${staff}</staff></forward>`;
  const type = it.wholeMeasure ? '' : `<type>${TYPE[it.type]}</type>${'<dot/>'.repeat(it.dots)}`;
  const mod = it.tuplet ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '';
  const tup = !it.tuplet ? '' :
    (prev?.tuplet !== it.tuplet ? '<tuplet type="start" bracket="yes"/>' : '') + (next?.tuplet !== it.tuplet ? '<tuplet type="stop"/>' : '');
  if (it.kind !== 'note')
    return `<note${it.kind === 'hidden' ? ' print-object="no"' : ''}><rest${it.wholeMeasure ? ' measure="yes"' : ''}/><duration>${it.ticks}</duration><voice>${voice}</voice>${type}${mod}<staff>${staff}</staff>${tup ? `<notations>${tup}</notations>` : ''}</note>`;
  return it.heads.map((h, i) => {
    const color = h.color ? ` color="${h.color.toUpperCase()}"` : '';
    const ties = (h.tieFrom ? '<tie type="stop"/>' : '') + (h.tieTo ? '<tie type="start"/>' : '');
    const nots = (h.tieFrom ? '<tied type="stop"/>' : '') + (h.tieTo ? '<tied type="start"/>' : '') + (i === 0 ? tup : '');
    return `<note${color}>${i ? '<chord/>' : ''}<pitch><step>${h.step}</step>${h.alter ? `<alter>${h.alter}</alter>` : ''}<octave>${h.octave}</octave></pitch><duration>${it.ticks}</duration>${ties}<voice>${voice}</voice>${type}${h.accidental ? `<accidental>${ACC[h.accidental]}</accidental>` : ''}${mod}${color ? `<notehead${color}>normal</notehead>` : ''}<staff>${staff}</staff>${nots ? `<notations>${nots}</notations>` : ''}</note>`;
  }).join('');
}
