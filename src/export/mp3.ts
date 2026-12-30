// The piece as a sound file. MP3 opens nearly everywhere and stays small.
import { createEncoder } from 'wasm-media-encoders';
import wasm from 'wasm-media-encoders/wasm/mp3?url';
import type { Score } from '../model';

const KBPS = 192;

/** Title and names, the way music players read them (ID3v2.3). */
export function tags(s: Pick<Score, 'title' | 'composer' | 'head'>): Uint8Array<ArrayBuffer> {
  const frame = (id: string, text?: string) => {
    if (!text?.trim()) return [];
    const body = [1, 0xff, 0xfe, ...[...Array(text.trim().length).keys()].flatMap((i) => { const c = text.trim().charCodeAt(i); return [c & 255, c >> 8]; })], n = body.length;
    return [...[...id].map((c) => c.charCodeAt(0)), n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255, 0, 0, ...body];
  };
  const all = [...frame('TIT2', s.title), ...frame('TPE1', s.head?.arranger?.trim() || s.composer), ...frame('TCOM', s.composer)], n = all.length;
  return new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127, ...all]);
}

/** How loud it may get, and where the last sound dies away. */
export function measure(channels: Float32Array[], rate: number): { gain: number; length: number } {
  let peak = 0, last = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) { const x = Math.abs(c[i]); if (x > peak) peak = x; if (x > 0.0005 && i > last) last = i; }
  return { gain: peak ? Math.min(8, 0.89 / peak) : 1, length: Math.min(channels[0].length, last + Math.round(rate * 0.4)) };
}

export async function toMp3(sound: AudioBuffer, s: Score, tell: (done: number) => void, off: AbortSignal): Promise<Blob> {
  const got = await fetch(wasm); if (!got.ok) throw new Error('missing');
  const lame = await createEncoder('audio/mpeg', await got.arrayBuffer()), rate = sound.sampleRate;
  lame.configure({ sampleRate: rate, channels: 2, bitrate: KBPS });
  const channels = [sound.getChannelData(0), sound.getChannelData(1)], { gain, length } = measure(channels, rate), out: Uint8Array<ArrayBuffer>[] = [tags(s)];
  for (let i = 0; i < length; i += rate * 5) {
    // What comes back is a window on the encoder's own memory, so it is copied out each time.
    out.push(new Uint8Array(lame.encode(channels.map((c) => c.slice(i, Math.min(length, i + rate * 5)).map((x) => x * gain)))));
    tell(i / length); await new Promise((ok) => setTimeout(ok)); off.throwIfAborted();
  }
  out.push(new Uint8Array(lame.finalize()));
  return new Blob(out, { type: 'audio/mpeg' });
}
