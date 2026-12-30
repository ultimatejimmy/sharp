import { describe, expect, it } from 'vitest';
import { clock, mark, tidyVideo, videoFrom } from '../src/video';

describe('YouTube links', () => {
  it('finds the video in every kind of link, alone or in a message', () => {
    const id = 'aB3_xY-9kLm';
    for (const x of [`https://www.youtube.com/watch?v=${id}`, `https://m.youtube.com/watch?app=desktop&v=${id}&list=PL1`, `https://youtu.be/${id}?si=abc`, `youtu.be/${id}`, `https://music.youtube.com/watch?v=${id}`, `https://www.youtube.com/shorts/${id}`, `https://youtube.com/live/${id}?feature=share`, `https://www.youtube-nocookie.com/embed/${id}`, `Watch "Theme" on YouTube https://youtu.be/${id}`, id])
      expect(videoFrom(x), x).toEqual({ id, t: 0 });
    expect(['t=90', 't=1m30s', 't=90s', 'start=90'].map((q) => videoFrom(`https://www.youtube.com/watch?v=${id}&${q}`)!.t)).toEqual([90, 90, 90, 90]);
  });
  it('turns down everything else', () => {
    for (const x of ['', 'hello world', 'soundtracks', 'https://music.amazon.com/albums/B0ABCDEFGH1', 'https://www.youtube.com/', 'https://www.youtube.com/@someone', 'https://notyoutube.com/watch?v=aB3_xY-9kLm', 'https://evil.example/?u=youtube.com/watch', 'https://youtu.be/short']) expect(videoFrom(x), x).toBeNull();
  });
});
describe('the part that repeats', () => {
  it('starts once both ends are set, and a mark on the wrong side starts over', () => {
    const a = mark({ id: 'x' }, 'a', 10.04); expect(a).toEqual({ id: 'x', a: 10 });
    const ab = mark(a, 'b', 14); expect(ab).toEqual({ id: 'x', a: 10, b: 14, loop: true });
    expect(mark(ab, 'a', 20)).toEqual({ id: 'x', a: 20 }); expect(mark(ab, 'b', 5)).toEqual({ id: 'x', b: 5 });
  });
  it('is checked when it comes from a file', () => {
    const id = 'aB3_xY-9kLm';
    expect(tidyVideo({ id, a: 1, b: 2, loop: true, evil: 1 })).toEqual({ id, a: 1, b: 2, loop: true }); expect(tidyVideo({ id, a: 3, b: 2, loop: true })).toEqual({ id, a: 3 });
    for (const x of [null, 'x', {}, { id: '"><script>' }]) expect(tidyVideo(x)).toBeUndefined();
  });
  it('reads as a clock', () => { expect([0, 9.9, 75, 3671].map(clock)).toEqual(['0:00', '0:09', '1:15', '1:01:11']); });
});
