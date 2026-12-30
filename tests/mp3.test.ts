import { describe, expect, it } from 'vitest';
import { measure, tags } from '../src/export/mp3';

describe('audio files', () => {
  it('name the piece and the people, in any alphabet', () => {
    const t = tags({ title: 'Été', composer: 'A. Person', head: { arranger: '  ' } }), text = new TextDecoder('utf-16le');
    expect(String.fromCharCode(...t.slice(0, 3))).toBe('ID3');
    expect(t.length - 10).toBe((t[6] << 21) | (t[7] << 14) | (t[8] << 7) | t[9]);
    expect(String.fromCharCode(...t.slice(10, 14))).toBe('TIT2');
    expect(t[17]).toBe(3 + 6); expect(text.decode(t.slice(23, 29))).toBe('Été');
    expect(String.fromCharCode(...t).match(/TPE1|TCOM/g)).toEqual(['TPE1', 'TCOM']); // no arranger, so the composer stands in
  });
  it('are as loud as they can be, and end when the sound does', () => {
    const c = new Float32Array(1000); c[100] = -0.25; c[300] = 0.1;
    expect(measure([c, c], 100)).toEqual({ gain: 0.89 / 0.25, length: 340 });
    expect(measure([new Float32Array(5), new Float32Array(5)], 100).gain).toBe(1);
  });
});
