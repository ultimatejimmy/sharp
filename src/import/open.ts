// Works out what kind of file was chosen by looking inside it; names and types
// are unreliable, especially on Android.
import { parseBackup } from '../storage';
import { type Playlist, tidyLists } from '../library';
import type { Score } from '../model';
import { fromMidi } from './midi';
import type { Imported } from './assemble';
import { fromMusicXML } from './musicxml';
import { NotVector, fromPages } from './page';
import { Locked, readPdf } from './pdf';
import { one, parseXml } from './xml';
import { unzip } from './zip';

/** Something the person can act on. */
export class Sorry extends Error { name = 'Sorry'; }
export type Opened = { backup: Score[]; lists: Playlist[] } | Imported;

function decode(b: Uint8Array): string {
  const enc = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : b[1] === 0 && b[0] === 0x3c ? 'utf-16le' : b[0] === 0 && b[1] === 0x3c ? 'utf-16be' : 'utf-8';
  const latin = enc === 'utf-8' && /encoding=["'](iso-8859-1|windows-1252)/i.test(new TextDecoder('latin1').decode(b.subarray(0, 200)));
  return new TextDecoder(latin ? 'windows-1252' : enc).decode(b);
}
const HOW = 'In flat.io, open the score, choose Export and pick PDF.';

export async function openFile(b: Uint8Array, filename: string): Promise<Opened> {
  const name = filename.replace(/\.[^.]+$/, ''), sig = String.fromCharCode(...b.subarray(0, 12));
  if (!b.length) throw new Sorry('That file is empty.');
  if (new TextDecoder('latin1').decode(b.subarray(0, 1024)).includes('%PDF-')) {
    try { return fromPages(await readPdf(b), name); } catch (e) {
      if (e instanceof NotVector) throw new Sorry("Sharp couldn't find any music in that PDF. It works with PDFs exported from flat.io, MuseScore and similar apps, but not with scans or photos.");
      if (e instanceof Locked) throw new Sorry('That PDF is locked with a password. Export it again without one.');
      console.warn(e); throw new Sorry(`Sharp couldn't read that PDF. ${HOW}`);
    }
  }
  if (sig.startsWith('ID3') || sig.startsWith('OggS') || sig.startsWith('fLaC') || sig.slice(4, 8) === 'ftyp' || (sig.startsWith('RIFF') && sig.endsWith('WAVE')) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && b[1] !== 0xfe))
    throw new Sorry(`That's a sound recording, so Sharp can't read notes from it. ${HOW}`);
  if (sig.startsWith('MThd')) return attempt(() => fromMidi(b, name));
  if (sig.startsWith('PK')) {
    try {
      const files = await unzip(b), box = files.get('META-INF/container.xml');
      const path = box && one(parseXml(decode(await box())), 'rootfiles', 'rootfile')?.attr['full-path'];
      const get = (path && files.get(path)) || [...files].find(([n]) => /\.(musicxml|xml)$/i.test(n) && !n.startsWith('META-INF'))?.[1];
      if (!get) throw new Sorry(`There's no score inside that file. ${HOW}`);
      return attempt(async () => fromMusicXML(decode(await get()), name));
    } catch (e) { if (e instanceof Sorry) throw e; throw new Sorry('That file is damaged. Try exporting it again.'); }
  }
  const text = decode(b).replace(/^\uFEFF/, '').trimStart();
  if (text[0] === '<') return attempt(() => fromMusicXML(text, name));
  if (text[0] === '{' || text[0] === '[') { try { return { backup: parseBackup(text), lists: tidyLists(JSON.parse(text).playlists) }; } catch { throw new Sorry('That file is not a Sharp backup.'); } }
  throw new Sorry(`Sharp can open PDF, MusicXML and MIDI files, and its own backups. ${HOW}`);
}
async function attempt(f: () => Imported | Promise<Imported>): Promise<Imported> {
  try { return await f(); } catch (e) { if (!(e instanceof Sorry)) console.warn(e); throw new Sorry(`Sharp couldn't read that file. Try exporting it again. ${HOW}`); }
}
