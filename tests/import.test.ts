import { describe, expect, it } from 'vitest';
import { openFile, Sorry } from '../src/import/open';
import { fromPages } from '../src/import/page';
import { readPdf } from '../src/import/pdf';
import { solve, type Slot } from '../src/import/timing';
import type { Imported } from '../src/import/assemble';
import type { Score } from '../src/model';
import { notateMeasure } from '../src/notate';

// Draws made-up music as a tiny PDF, the way notation apps do: strokes for lines and
// stems, filled shapes for beams and ties, characters of a music font for the rest.
const SP = 5, FONT = [0xe050, 0xe062, 0xe084, 0xe0a4, 0xe0a3, 0xe0a2, 0xe262, 0xe261, 0xe1e7, 0xe883, 0xe4e3, 0xe260, 0xe52f, 0xe4a0, 0xe4e5, 0xe246, 0xf410, 0xe243, 0xe512, 0xe52c, 0xe52d];
const [G, F, FOUR, BLACK, HALF, WHOLE, SHARP, , DOT, THREE, REST, , FF, ACCENT, REST4, FLAG64, SHORT8, FLAG16DOWN, OCTAVE, MP, MF] = FONT;
class Sheet {
  ops: string[] = [];
  top = [700, 640]; // y of the top line of each staff, upwards as PDFs have it
  constructor(readonly bars: number[], readonly x0 = 50) {
    const x1 = bars[bars.length - 1];
    for (const t of this.top) for (let i = 0; i < 5; i++) this.line(x0, t - i * SP, x1, t - i * SP, 0.6);
    for (const x of [x0, ...bars]) this.line(x, this.top[0], x, this.top[1] - 4 * SP, 0.8);
    this.glyph(G, x0 + 4, 0, 3); this.glyph(F, x0 + 4, 1, 1);
    for (const s of [0, 1]) { this.glyph(FOUR, x0 + 22, s, 1); this.glyph(FOUR, x0 + 22, s, 3); }
  }
  y(staff: number, down: number) { return this.top[staff] - down * SP; }
  line(a: number, b: number, c: number, d: number, w: number) { this.ops.push(`${w} w ${a} ${b} m ${c} ${d} l S`); }
  /** down: staff spaces below the top line. */
  glyph(code: number, x: number, staff: number, down: number) { this.ops.push(`BT /F1 ${SP * 4} Tf 1 0 0 1 ${x} ${this.y(staff, down)} Tm <${(FONT.indexOf(code) + 1).toString(16).padStart(2, '0')}> Tj ET`); }
  note(x: number, staff: number, down: number, up = true, code = BLACK, stem = 3.5) {
    this.glyph(code, x, staff, down);
    const sx = up ? x + 1.18 * SP : x; if (code !== WHOLE) this.line(sx, this.y(staff, down), sx, this.y(staff, down) + (up ? 1 : -1) * stem * SP, 0.6);
    for (let k = 5; k <= down; k++) this.line(x - 2, this.y(staff, k), x + 8, this.y(staff, k), 0.8);
    for (let k = -1; k >= down; k--) this.line(x - 2, this.y(staff, k), x + 8, this.y(staff, k), 0.8);
  }
  beam(xa: number, xb: number, y: number) { this.ops.push(`${xa} ${y} m ${xb} ${y} l ${xb} ${y - SP / 2} l ${xa} ${y - SP / 2} l h f`); }
  tie(xa: number, xb: number, y: number) { const m = (xa + xb) / 2; this.ops.push(`${xa} ${y} m ${m} ${y - 5} ${m} ${y - 5} ${xb} ${y} c ${m} ${y - 6} ${m} ${y - 6} ${xa} ${y} c h f`); }
  pdf(extra = ''): Uint8Array {
    const s = this.ops.join('\n'), map = FONT.map((c, i) => `<${(i + 1).toString(16).padStart(2, '0')}> <${c.toString(16)}>`).join('\n');
    const cmap = `${FONT.length} beginbfchar\n${map}\nendbfchar`;
    return new TextEncoder().encode(`%PDF-1.4\n1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj\n2 0 obj <</Type/Pages/Kids[3 0 R]/Count 1>> endobj\n3 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>> endobj\n4 0 obj <</Length ${s.length}>> stream\n${s}\nendstream endobj\n5 0 obj <</Type/Font/Subtype/Type1/BaseFont/Music/FirstChar 1/LastChar ${FONT.length}/Widths[${FONT.map(() => 295).join(' ')}]/ToUnicode 6 0 R>> endobj\n6 0 obj <</Length ${cmap.length}>> stream\n${cmap}\nendstream endobj\ntrailer <</Root 1 0 R${extra}>>\n%%EOF`);
  }
}
const read = async (s: Sheet) => fromPages(await readPdf(s.pdf()), 'Made up');
const brief = (s: Score, v: number) => s.events.filter((e) => e.v === v).map((e) => `${e.start}:${e.notes.map((n) => n.p + (n.tie ? '~' : '')).join('+')}/${e.dur}`);

describe('reading a PDF', () => {
  it('finds hands, pitches, lengths, accidentals and ties', async () => {
    const s = new Sheet([250, 400]);
    s.note(90, 0, 3.5); s.glyph(SHARP, 114, 0, 3); s.note(120, 0, 3); s.note(150, 0, 1, false, HALF); // F4 G#4 D5 half
    s.note(265, 0, 3); s.note(300, 0, 0, false, HALF); s.glyph(DOT, 309, 0, -0.5); // G natural again, F5 dotted half
    s.note(90, 1, 0, false, WHOLE); s.tie(100, 262, s.y(1, 0.9)); s.note(265, 1, 0, false, WHOLE);
    const { score, notes } = await read(s);
    expect(score.measures).toBe(2);
    expect(brief(score, 0)).toEqual(['0:65/480', '480:68/480', '960:74/960', '1920:67/480', '2400:77/1440']);
    expect(brief(score, 2)).toEqual(['0:57/3840']); // tied across the bar line, so it is one long note
    expect(notes.join()).toMatch(/no tempo/);
    expect(notes.join()).not.toMatch(/check/i);
  });
  it('reads beams, triplets, chords, rests and marks', async () => {
    const s = new Sheet([300]);
    for (const x of [90, 105, 120]) s.note(x, 0, 2, true, BLACK, 4);
    s.beam(90 + 5.9, 120 + 5.9, s.y(0, -2)); s.glyph(THREE, 107, 0, -3);
    s.glyph(BLACK, 150, 0, 2); s.note(150, 0, 0, false, BLACK, 5.5); s.glyph(ACCENT, 150, 0, -1.2); s.glyph(REST4, 190, 0, 2); s.note(230, 0, 1, false);
    s.glyph(REST, 180, 1, 1); s.glyph(FF, 90, 0, 6.5);
    const { score, notes } = await read(s);
    expect(notes).toEqual([expect.stringMatching(/no tempo/)]);
    expect(brief(score, 0)).toEqual(['0:71/160', '160:71/160', '320:71/160', '480:71+77/480', '1440:74/480']);
    expect(score.events[3].marks).toEqual(['accent']);
    expect(score.events[0].dyn).toBe('ff');
    expect(notes.join()).not.toMatch(/check/i);
  });
  it('knows the key signature from the sharp of a first note right beside it', async () => {
    const s = new Sheet([200, 330]);
    for (const k of [0, 1]) s.glyph(SHARP, 65, k, k); // G major, before the time signature
    s.note(90, 0, 2, false, WHOLE); s.note(90, 1, 2, false, WHOLE); s.note(215, 0, 2, false, WHOLE); s.note(215, 1, 2, false, WHOLE);
    // A second line, where F sharp comes straight after the signature.
    s.top = [500, 440]; for (const t of s.top) for (let i = 0; i < 5; i++) s.line(50, t - i * SP, 330, t - i * SP, 0.6);
    for (const x of [50, 330]) s.line(x, 500, x, 420, 0.8);
    s.glyph(G, 54, 0, 3); s.glyph(F, 54, 1, 1); s.glyph(SHARP, 70, 0, 0); s.glyph(SHARP, 70, 1, 1);
    s.note(78, 0, 0, false, HALF); s.note(200, 0, 0, false, HALF); s.note(78, 1, 1, false, WHOLE);
    const { score } = await read(s);
    expect(score.keys).toEqual([{ m: 0, fifths: 1 }]);
    expect(brief(score, 0).slice(-2)).toEqual(['3840:78/960', '4800:78/960']); expect(brief(score, 2).at(-1)).toBe('3840:54/1920');
  });
  it('reads short flags, 64ths and double dots, and keeps each as one note', async () => {
    const s = new Sheet([300, 500]);
    s.note(90, 0, 2.5, true, BLACK, 6); s.glyph(FLAG64, 90 + 5.9, 0, 2.5 - 6 + 1.9); // a 64th
    s.note(110, 0, 2, false, HALF); s.glyph(DOT, 118, 0, 1.5); s.glyph(DOT, 122, 0, 1.5);
    s.note(200, 0, 2, false); s.glyph(FLAG16DOWN, 200, 0, 5.5); s.glyph(DOT, 210, 0, 1.5); s.glyph(DOT, 214, 0, 1.5);
    s.note(320, 0, 2.5, true); s.glyph(DOT, 328, 0, 2.5); s.note(370, 0, 2.5, true); s.glyph(DOT, 378, 0, 2.5); s.note(440, 0, 2.5, true); s.glyph(SHORT8, 440 + 5.9, 0, -1); s.note(470, 0, 2.5, true); s.glyph(SHORT8, 470 + 5.9, 0, -1);
    s.glyph(REST, 180, 1, 1); s.glyph(REST, 400, 1, 1);
    const { score, notes } = await read(s);
    expect(notes.join()).not.toMatch(/check/i);
    expect(brief(score, 0)).toEqual(['0:69/30', '30:71/1680', '1710:71/210', '1920:69/720', '2640:69/720', '3360:69/240', '3600:69/240']);
    const shown = [0, 1].map((m) => notateMeasure(score, m, m * 1920).voices[0].map((i) => [i.type, i.dots]));
    expect(shown).toEqual([[[30, 0], [960, 2], [120, 2]], [[480, 1], [480, 1], [240, 0], [240, 0]]]);
  });
  it('puts marks between the hands where they belong', async () => {
    const s = new Sheet([300, 500]);
    // The right hand rests first: "mp" is for the left hand, and "mf" stays with the note it stands under.
    s.glyph(REST, 180, 0, 1); s.glyph(MP, 88, 0, 6.5); for (const x of [90, 190]) s.note(x, 1, 1, false, HALF);
    s.glyph(MF, 318, 0, 6.5); s.note(320, 0, 2, true, HALF); s.note(410, 0, 2, true, HALF);
    // 8va over the left hand, right under the staff of the right hand.
    s.glyph(OCTAVE, 320, 0, 6.6); s.line(334, s.y(0, 6.4), 420, s.y(0, 6.4), 0.6); s.note(320, 1, 1, false, HALF); s.note(410, 1, 1, false, HALF);
    const { score } = await read(s);
    expect(score.events.filter((e) => e.dyn).map((e) => [e.v, e.start, e.dyn])).toEqual([[2, 0, 'mp'], [0, 1920, 'mf']]);
    expect(brief(score, 0)).toEqual(['1920:71/960', '2880:71/960']);
    expect(brief(score, 2)).toEqual(['0:53/960', '960:53/960', '1920:65/960', '2880:65/960']);
  });
  it('keeps two voices on one staff apart', async () => {
    const s = new Sheet([300]);
    for (const [i, x] of [90, 140, 190, 240].entries()) s.note(x, 0, [1, 0.5, 0, 0.5][i], true);
    s.note(90, 0, 4, false, HALF); s.note(190, 0, 3.5, false, HALF); s.glyph(REST, 180, 1, 1);
    const { score, notes } = await read(s);
    expect(brief(score, 0)).toEqual(['0:74/480', '480:76/480', '960:77/480', '1440:76/480']);
    expect(brief(score, 1)).toEqual(['0:64/960', '960:65/960']);
    expect(notes.join()).not.toMatch(/check/i);
  });
  it('follows clef changes', async () => {
    const s = new Sheet([250, 400]);
    s.note(90, 1, 2, false, HALF); s.glyph(G, 135, 1, 3); s.note(160, 1, 2, false, HALF); // D3, then B4 in treble
    s.glyph(F, 235, 1, 1); s.note(265, 1, 2, false, WHOLE); s.glyph(REST, 170, 0, 1); s.glyph(REST, 320, 0, 1);
    const { score, notes } = await read(s);
    expect(brief(score, 2)).toEqual(['0:50/960', '960:71/960', '1920:50/1920']);
    expect(score.clefs).toEqual([{ t: 960, staff: 1, clef: 'treble' }, { t: 1920, staff: 1, clef: 'bass' }]);
    expect(notes).toEqual([expect.stringMatching(/no tempo/)]);
  });
  it('says so when a measure does not add up, and keeps the next one in place', async () => {
    const s = new Sheet([250, 400]);
    s.note(90, 0, 2); s.note(130, 0, 2); s.note(170, 0, 2); // one beat short
    s.note(90, 1, 2, false, WHOLE); s.note(265, 0, 2, true, WHOLE); s.note(265, 1, 2, false, WHOLE);
    const { score, notes } = await read(s);
    expect(notes.join()).toMatch(/check measure 1\./);
    expect(brief(score, 0).at(-1)).toBe('1920:71/1920');
  });
  it('explains files it cannot use', async () => {
    const text = (t: string) => new TextEncoder().encode(t);
    const blank = new Sheet([250]); blank.ops = [];
    await expect(openFile(blank.pdf(), 'a.pdf')).rejects.toThrow(/scans or photos/);
    await expect(openFile(new Sheet([250]).pdf('/Encrypt 9 0 R'), 'a.pdf')).rejects.toThrow(/password/);
    await expect(openFile(text('ID3...........'), 'a.mp3')).rejects.toThrow(/sound recording.*PDF/);
    await expect(openFile(text('hello'), 'a.txt')).rejects.toBeInstanceOf(Sorry);
    await expect(openFile(new Uint8Array(0), 'a.pdf')).rejects.toThrow(/empty/);
    await expect(openFile(text('%PDF-1.4 garbage'), 'a.pdf')).rejects.toBeInstanceOf(Sorry);
  });
});

describe('working out when notes start', () => {
  const at = (x: number, dur: number, up: boolean | null = true, y = 0): Slot => ({ x, y, dur, rest: false, up, dots: 0, t: 0, voice: 0 });
  it('uses one hand to place the other', () => {
    const r = [at(0, 480), at(40, 480), at(80, 480), at(120, 480)], l = [at(0, 960, false), at(80, 960, false)];
    expect(solve([r, l], 1920, 5, false)).toMatchObject({ len: 1920, sure: true, lost: 0 });
    expect([...r, ...l].map((s) => s.t)).toEqual([0, 480, 960, 1440, 0, 960]);
  });
  it('sees a short first measure as a pickup', () => {
    expect(solve([[at(0, 480)], []], 1920, 5, true)).toMatchObject({ len: 480, sure: true });
    expect(solve([[at(0, 480)], []], 1920, 5, false).sure).toBe(false);
  });
});

describe('other files', () => {
  it('opens MIDI', async () => {
    const trk = [0, 0x90, 60, 80, 0x83, 0x60, 0x80, 60, 0, 0, 0x90, 64, 80, 0x83, 0x60, 0x80, 64, 0, 0, 0xff, 0x2f, 0];
    const mid = new Uint8Array([...'MThd'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0], [...'MTrk'].map((c) => c.charCodeAt(0)), [0, 0, 0, trk.length], trk));
    const { score } = (await openFile(mid, 'tune.mid')) as Imported;
    expect(score.title).toBe('tune');
    expect(score.events.map((e) => [e.start, e.dur, e.notes[0].p])).toEqual([[0, 480, 60], [480, 480, 64]]);
  });
});
