// Every instrument Sharp knows: how it is written, how it sounds, and who is in its family.
import { DRUMSET, PERCUSSION, TAIKO, type Kit } from './drums';
export type Clef = 'treble' | 'bass' | 'alto' | 'percussion';
/** octave: how far the sound is from what is written. A guitar sounds one octave lower, so -1. */
export interface StaffDef { clef: Clef; octave: number; label: string }
export interface Instrument {
  id: string; name: string; short: string; family: string;
  gm: number; // General MIDI program, counted from 0
  range: [number, number];
  staves: StaffDef[];
  sound: string; // file in public/sounds; empty for the built-in piano
  strings?: number[]; // open strings from the top line of the tab down
  reads?: Reads;
  kit?: Kit; // drums: each pitch is a drum rather than a note
}
/**
 * How this instrument's player reads: so many semitones and fifths above what everyone hears, on top of any octaves.
 * A clarinet in B flat reads D where a piano has C. clef and octave: when they differ from the usual staff.
 */
export interface Reads { in: string; up: number; fifths: number; clef?: Clef; octave?: number }
const BB = { in: 'B♭', up: 2, fifths: 2 }, EB = { in: 'E♭', up: 9, fifths: 3 }, INF = { in: 'F', up: 7, fifths: 1 };
const READS: Record<string, Reads> = { clarinet: BB, trumpet: BB, 'soprano-sax': BB, 'tenor-sax': BB, 'alto-sax': EB, 'bari-sax': { ...EB, clef: 'treble', octave: -1 }, horn: INF, 'english-horn': INF };
const st = (clef: Clef, octave = 0, label = ''): StaffDef => ({ clef, octave, label });
const hands = (octave = 0) => [st('treble', octave, 'Right hand'), st('bass', octave, 'Left hand')];
const pair = (what: string) => [st('treble', 0, 'High ' + what), st('bass', 0, 'Low ' + what)];
const GUITAR = [64, 59, 55, 50, 45, 40];
/** Other ways to tune a six-string guitar, from the top line of the tab down. */
export const TUNINGS: Record<string, { name: string; strings: number[] }> = {
  dropD: { name: 'Drop D', strings: [64, 59, 55, 50, 45, 38] },
  flat: { name: 'Half step down', strings: [63, 58, 54, 49, 44, 39] },
  whole: { name: 'Whole step down', strings: [62, 57, 53, 48, 43, 38] },
  dropC: { name: 'Drop C', strings: [62, 57, 53, 48, 43, 36] },
  dadgad: { name: 'DADGAD', strings: [62, 57, 55, 50, 45, 38] },
  openG: { name: 'Open G', strings: [62, 59, 55, 50, 43, 38] },
};
const one = (id: string, name: string, short: string, family: string, gm: number, range: [number, number], staves: StaffDef[], sound: string, strings?: number[]): Instrument => ({ id, name, short, family, gm, range, staves, sound, strings, ...(READS[id] ? { reads: READS[id] } : {}) });

export const INSTRUMENTS: Instrument[] = [
  one('piano', 'Piano', 'Pno.', 'Keyboards', 0, [21, 108], hands(), ''),
  one('organ', 'Pipe organ', 'Org.', 'Keyboards', 19, [24, 96], [...hands(), st('bass', 0, 'Pedals')], 'organ.567f515c'),
  one('drawbar', 'Electric organ', 'E. Org.', 'Keyboards', 16, [24, 108], [...hands(), st('bass', 0, 'Pedals')], 'drawbar.6ea0c5f0'),
  one('rock-organ', 'Rock organ', 'R. Org.', 'Keyboards', 18, [24, 108], hands(), 'rock-organ.167d3e09'),
  one('reed-organ', 'Reed organ', 'R. Org.', 'Keyboards', 20, [24, 108], hands(), 'reed-organ.ede4e0f8'),
  one('e-piano', 'Electric piano', 'E. Pno.', 'Keyboards', 4, [21, 108], hands(), 'e-piano.2d4541f0'),
  one('harpsichord', 'Harpsichord', 'Hpsd.', 'Keyboards', 6, [29, 89], hands(), 'harpsichord.fb77b20a'),
  one('celesta', 'Celesta', 'Cel.', 'Keyboards', 8, [60, 108], hands(1), 'celesta.1f224bb5'),
  one('accordion', 'Accordion', 'Acc.', 'Keyboards', 21, [29, 96], hands(), 'accordion.961005ed'),
  one('nylon', 'Classical guitar', 'Guit.', 'Guitars', 24, [40, 83], [st('treble', -1)], 'nylon.b8081931', GUITAR),
  one('steel', 'Acoustic guitar', 'A. Guit.', 'Guitars', 25, [40, 86], [st('treble', -1)], 'steel.8f54fe20', GUITAR),
  one('electric', 'Electric guitar', 'E. Guit.', 'Guitars', 27, [40, 88], [st('treble', -1)], 'electric.fbf83188', GUITAR),
  one('jazz', 'Jazz guitar', 'J. Guit.', 'Guitars', 26, [40, 88], [st('treble', -1)], 'jazz.01a967eb', GUITAR),
  one('overdrive', 'Overdrive guitar', 'E. Guit.', 'Guitars', 29, [40, 88], [st('treble', -1)], 'overdrive.7c894b96', GUITAR),
  one('distortion', 'Distortion guitar', 'E. Guit.', 'Guitars', 30, [40, 88], [st('treble', -1)], 'distortion.2741540a', GUITAR),
  one('bass', 'Bass guitar', 'Bass', 'Guitars', 33, [28, 67], [st('bass', -1)], 'bass.69da0017', [43, 38, 33, 28]),
  one('acoustic-bass', 'Upright bass', 'Bass', 'Guitars', 32, [28, 67], [st('bass', -1)], 'acoustic-bass.cbaa2238', [43, 38, 33, 28]),
  one('ukulele', 'Ukulele', 'Uke.', 'Guitars', 24, [60, 84], [st('treble')], 'nylon.b8081931', [69, 64, 60, 67]),
  one('banjo', 'Banjo', 'Bjo.', 'Guitars', 105, [50, 86], [st('treble', -1)], 'banjo.b3b2eb8d', [62, 59, 55, 50]),
  one('violin', 'Violin', 'Vln.', 'Strings', 40, [55, 103], [st('treble')], 'violin.f5373c58'),
  one('viola', 'Viola', 'Vla.', 'Strings', 41, [48, 91], [st('alto')], 'viola.96441480'),
  one('cello', 'Cello', 'Vc.', 'Strings', 42, [36, 84], [st('bass')], 'cello.dd1066ae'),
  one('contrabass', 'Double bass', 'D.B.', 'Strings', 43, [28, 67], [st('bass', -1)], 'contrabass.d0173cf8'),
  one('strings', 'String section', 'Str.', 'Strings', 48, [28, 103], pair('strings'), 'strings.2f10b1c6'),
  one('pizzicato', 'Plucked strings', 'Pizz.', 'Strings', 45, [28, 100], pair('strings'), 'pizzicato.7cb32fbe'),
  one('harp', 'Harp', 'Hp.', 'Strings', 46, [24, 103], hands(), 'harp.c3dff528'),
  one('piccolo', 'Piccolo', 'Picc.', 'Woodwinds', 72, [74, 108], [st('treble', 1)], 'piccolo.23cfd117'),
  one('flute', 'Flute', 'Fl.', 'Woodwinds', 73, [60, 98], [st('treble')], 'flute.8c78d748'),
  one('recorder', 'Recorder', 'Rec.', 'Woodwinds', 74, [72, 98], [st('treble', 1)], 'recorder.52018bdc'),
  one('pan-flute', 'Pan flute', 'P. Fl.', 'Woodwinds', 75, [60, 96], [st('treble')], 'pan-flute.ab0bc506'),
  one('oboe', 'Oboe', 'Ob.', 'Woodwinds', 68, [58, 91], [st('treble')], 'oboe.b20d9ca5'),
  one('english-horn', 'English horn', 'E. Hn.', 'Woodwinds', 69, [52, 81], [st('treble')], 'english-horn.45281ea3'),
  one('clarinet', 'Clarinet', 'Cl.', 'Woodwinds', 71, [50, 94], [st('treble')], 'clarinet.d8161743'),
  one('bassoon', 'Bassoon', 'Bsn.', 'Woodwinds', 70, [34, 75], [st('bass')], 'bassoon.b52a1020'),
  one('soprano-sax', 'Soprano sax', 'S. Sax', 'Woodwinds', 64, [56, 88], [st('treble')], 'soprano-sax.87b7b2d1'),
  one('alto-sax', 'Alto sax', 'A. Sax', 'Woodwinds', 65, [49, 81], [st('treble')], 'alto-sax.a41733d8'),
  one('tenor-sax', 'Tenor sax', 'T. Sax', 'Woodwinds', 66, [44, 76], [st('treble', -1)], 'tenor-sax.1c788141'),
  one('bari-sax', 'Baritone sax', 'B. Sax', 'Woodwinds', 67, [36, 69], [st('bass')], 'bari-sax.6a7d47c6'),
  one('trumpet', 'Trumpet', 'Tpt.', 'Brass', 56, [52, 84], [st('treble')], 'trumpet.e661b5dd'),
  one('horn', 'French horn', 'Hn.', 'Brass', 60, [34, 77], [st('treble')], 'horn.8ffd12cf'),
  one('trombone', 'Trombone', 'Tbn.', 'Brass', 57, [40, 72], [st('bass')], 'trombone.5a396d87'),
  one('tuba', 'Tuba', 'Tba.', 'Brass', 58, [26, 58], [st('bass')], 'tuba.ba0bc3af'),
  one('brass', 'Brass section', 'Brass', 'Brass', 61, [34, 84], pair('brass'), 'brass.d3b5a2fc'),
  one('choir', 'Choir', 'Ch.', 'Voices', 52, [40, 84], pair('voices'), 'choir.32974d67'),
  one('oohs', 'Solo voice', 'Voice', 'Voices', 53, [48, 84], [st('treble')], 'oohs.6fdc64ee'),
  one('glockenspiel', 'Glockenspiel', 'Glock.', 'Tuned percussion', 9, [79, 108], [st('treble', 2)], 'glockenspiel.5734f835'),
  one('vibraphone', 'Vibraphone', 'Vib.', 'Tuned percussion', 11, [53, 89], [st('treble')], 'vibraphone.476c3f0f'),
  one('marimba', 'Marimba', 'Mar.', 'Tuned percussion', 12, [36, 96], hands(), 'marimba.a36bacf6'),
  one('xylophone', 'Xylophone', 'Xyl.', 'Tuned percussion', 13, [65, 108], [st('treble', 1)], 'xylophone.93c6a273'),
  one('bells', 'Tubular bells', 'T. Bells', 'Tuned percussion', 14, [60, 77], [st('treble')], 'bells.3ee47b90'),
  one('music-box', 'Music box', 'M. Box', 'Tuned percussion', 10, [60, 108], [st('treble', 1)], 'music-box.2c3c79ac'),
  { ...one('drums', 'Drum set', 'Drs.', 'Drums', 0, [27, 87], [st('percussion')], 'drums.27e4b484'), kit: DRUMSET },
  { ...one('percussion', 'Percussion', 'Perc.', 'Drums', 0, [27, 87], [st('percussion')], 'drums.27e4b484'), kit: PERCUSSION },
  { ...one('taiko', 'Taiko drums', 'Taiko', 'Drums', 116, [0, 127], [st('percussion')], 'taiko.a721ffe5'), kit: TAIKO },
  one('timpani', 'Timpani', 'Timp.', 'Tuned percussion', 47, [36, 60], [st('bass')], 'timpani.c6566e68'),
  one('kalimba', 'Kalimba', 'Kal.', 'Tuned percussion', 108, [60, 88], [st('treble')], 'kalimba.b5bdb91d'),
  one('sitar', 'Sitar', 'Sit.', 'More', 104, [48, 84], [st('treble')], 'sitar.88c55d9d'),
  one('bagpipe', 'Bagpipes', 'Bag.', 'More', 109, [55, 81], [st('treble')], 'bagpipe.a0d9ebb8'),
  one('harmonica', 'Harmonica', 'Harm.', 'More', 22, [60, 96], [st('treble')], 'harmonica.b67570d9'),
  one('synth-lead', 'Synth lead', 'Lead', 'More', 81, [36, 96], [st('treble')], 'synth-lead.ed92df1b'),
  one('synth-pad', 'Synth pad', 'Pad', 'More', 95, [24, 96], hands(), 'synth-pad.2a408bfa'),
  one('space', 'Space pad', 'Space', 'More', 91, [24, 96], hands(), 'space.b02b60ca'),
];
const BY = new Map(INSTRUMENTS.map((x) => [x.id, x]));
export const instrument = (id: string): Instrument => BY.get(id) ?? INSTRUMENTS[0];
export const FAMILIES = [...new Set(INSTRUMENTS.map((x) => x.family))];

/** The best match for a name or a General MIDI program found in someone else's file. */
export function guessInstrument(name: string, gm?: number): Instrument | null {
  const low = name.toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const rules: [RegExp, string][] = [
    [/taiko/, 'taiko'], [/drum ?(set|kit)|(?<!steel )\bdrums?\b|^batt?er/, 'drums'],
    [/pipe organ|church organ|^organ\b|\borgue|orgel/, 'organ'], [/(electric|drawbar|hammond) organ/, 'drawbar'], [/rock organ/, 'rock-organ'], [/reed organ|harmonium/, 'reed-organ'],
    [/(electric|bass) bass|bass guitar|(finger|pick|slap|fretless)\w* bass|e bass/, 'bass'], [/distort/, 'distortion'], [/overdriv/, 'overdrive'], [/jazz guitar/, 'jazz'], [/electric guitar|clean guitar/, 'electric'], [/(steel|acoustic)\w*( string)? guitar/, 'steel'], [/guitar|guitarra|gitarre/, 'nylon'],
    [/ukulele/, 'ukulele'], [/electric piano|rhodes/, 'e-piano'], [/harpsichord/, 'harpsichord'], [/piano|klavier|keyboard/, 'piano'], [/pizz/, 'pizzicato'], [/strings/, 'strings'],
    [/contrabass|double bass|upright bass/, 'contrabass'], [/violoncello/, 'cello'], [/baritone sax/, 'bari-sax'], [/saxophone|\bsax\b$/, 'alto-sax'], [/cor anglais/, 'english-horn'], [/\bhorn/, 'horn'], [/choir|chorus|aahs/, 'choir'], [/voice|vocal|soprano$|^alto$|^tenor$|oohs/, 'oohs'], [/chimes|tubular/, 'bells'],
  ];
  const plain = [...INSTRUMENTS].sort((a, b) => b.name.length - a.name.length).find((x) => low.includes(x.name.toLowerCase()));
  if (plain && plain.id !== 'piano') return plain;
  const saxes = low.match(/(soprano|alto|tenor) sax/); if (saxes) return instrument(saxes[1] + '-sax');
  for (const [r, id] of rules) if (r.test(low)) return instrument(id);
  if (gm === undefined) return null;
  const exact = INSTRUMENTS.find((x) => x.gm === gm && !x.kit?.ten); if (exact) return exact;
  // Otherwise something from the same General MIDI family of eight.
  const near = ['piano', 'vibraphone', 'organ', 'nylon', 'bass', 'violin', 'strings', 'trumpet', 'alto-sax', 'flute', 'synth-lead', 'synth-pad', 'synth-pad', 'sitar', null, null][gm >> 3];
  return near ? instrument(near) : null;
}
