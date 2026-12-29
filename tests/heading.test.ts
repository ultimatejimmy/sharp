import { describe, expect, it } from 'vitest';
import * as M from '../src/model';
import { toMusicXML } from '../src/export/musicxml';
import { fromMusicXML } from '../src/import/musicxml';
import { parseBackup } from '../src/storage';

const head: M.Head = { subtitle: 'From the movie', arranger: 'A. Player', lyricist: 'W. Riter', notes: 'Slowly & softly.\nUse the <pedal>.', copyright: '© 2026 A. Player' };
describe('the top of the page', () => {
  it('survives MusicXML and backups', () => {
    const s = M.newScore({ title: 'Tune', composer: 'C. Major', head });
    const b = fromMusicXML(toMusicXML(s), 'x').score; expect([b.title, b.composer, b.head]).toEqual(['Tune', 'C. Major', head]);
    expect(parseBackup(JSON.stringify(s))[0].head).toEqual(head);
    expect(parseBackup(JSON.stringify({ ...s, head: { subtitle: 5, arranger: ' ' } }))[0].head).toBeUndefined();
    expect(M.newScore({ head: {} }).head).toBeUndefined();
  });
  it('puts names where they belong', () => {
    expect(M.whoIsWho(['C. Major', 'Arranged by A. Player'])).toEqual({ composer: 'C. Major', arranger: 'A. Player', lyricist: undefined });
    expect(M.whoIsWho(['C. Major, arr. A. Player', 'Words by W. Riter'])).toEqual({ composer: 'C. Major', arranger: 'A. Player', lyricist: 'W. Riter' });
    expect(M.whoIsWho(['Arrigo Boito'])).toMatchObject({ composer: 'Arrigo Boito', arranger: undefined });
    expect(M.bylines({ composer: 'C', head: { arranger: 'arr. Me', lyricist: 'You' } })).toEqual({ left: ['Words by You'], right: ['C', 'arr. Me'] });
    expect(M.bylines({ composer: '', head: { arranger: 'Me' } }).right).toEqual(['Arranged by Me']);
  });
});
