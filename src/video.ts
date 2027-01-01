// A YouTube video beside the score, to listen to and write down.
//
// YouTube's own player does the playing and has to stay in sight while it does.
// Everything here is about working it with big buttons: pause, a little back,
// slower, and the same few seconds over and over.

/** A measure of the score, and the second in the video where the same music starts. */
export interface Pin { m: number; t: number }
/** a, b: the part to repeat, in seconds. loop: whether it does. pins: where the video and the score match, by measure. */
export interface Video { id: string; a?: number; b?: number; loop?: boolean; pins?: Pin[] }

const ID = /^[\w-]{11}$/;
/** The video a link or a shared message points at, and the second it starts at. */
export function videoFrom(text: string): { id: string; t: number } | null {
  if (ID.test(text.trim()) && /[\d_-]|[a-z][A-Z]/.test(text)) return { id: text.trim(), t: 0 };
  for (const [raw] of text.matchAll(/(?<![\w.-])(?:https?:\/\/)?(?:[\w-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be)\/[^\s"<>]+/gi)) {
    let u: URL; try { u = new URL(/^https?:/i.test(raw) ? raw : 'https://' + raw); } catch { continue; }
    const path = u.pathname.split('/').filter(Boolean), id = /youtu\.be$/i.test(u.hostname) ? path[0] : u.searchParams.get('v') ?? (/^(shorts|embed|live|v)$/.test(path[0]) ? path[1] : undefined);
    if (!id || !ID.test(id)) continue;
    const s = u.searchParams.get('t') ?? u.searchParams.get('start') ?? '', p = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(s);
    return { id, t: p ? +(p[1] ?? 0) * 3600 + +(p[2] ?? 0) * 60 + +(p[3] ?? 0) : 0 };
  }
  return null;
}
export function tidyVideo(x: unknown): Video | undefined {
  const v = x as Video, sec = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 360000;
  if (!v || typeof v.id !== 'string' || !ID.test(v.id)) return undefined;
  const both = sec(v.a) && sec(v.b) && v.b > v.a, pins = Array.isArray(v.pins) ? v.pins.filter((p) => Number.isInteger(p?.m) && p.m >= 0 && sec(p.t)).slice(0, 200).map(({ m, t }) => ({ m, t })).sort((x, y) => x.m - y.m) : [];
  return { id: v.id, ...(sec(v.a) ? { a: v.a } : {}), ...(sec(v.b) && (both || !sec(v.a)) ? { b: v.b } : {}), ...(v.loop === true && both ? { loop: true } : {}), ...(pins.length ? { pins } : {}) };
}
/** Mark where the repeated part starts or ends. A mark on the wrong side of the other replaces it. With both there, it repeats. */
export function mark(v: Video, which: 'a' | 'b', t: number): Video {
  t = Math.round(t * 10) / 10;
  const n: Video = { ...v, [which]: t }, other = which === 'a' ? 'b' : 'a';
  if (n.a !== undefined && n.b !== undefined && n.b - n.a < 0.3) delete n[other];
  if (n.a !== undefined && n.b !== undefined) n.loop = true; else delete n.loop;
  return n;
}
/** Say that measure m starts at second t. One that no longer agrees with the order of the others replaces them. */
export function pin(v: Video, m: number, t: number): Video {
  t = Math.round(t * 10) / 10;
  return { ...v, pins: [...(v.pins ?? []).filter((p) => (p.m < m && p.t < t) || (p.m > m && p.t > t)), { m, t }].sort((a, b) => a.m - b.m) };
}
/** How fast the video goes past its pins, in its seconds for each second of the score. Two pins far enough apart tell; before that the score's own tempo has to do. */
const pace = (pins: Pin[], at: (m: number) => number) => { const a = pins[0], b = pins[pins.length - 1], span = at(b.m) - at(a.m); return span >= 8 ? (b.t - a.t) / span : 1; };
/** Where in the video a moment of the score is. at: that moment and each measure, in seconds of the score's own time. */
export function matched(pins: Pin[], now: number, at: (m: number) => number): number | null {
  if (!pins.length) return null;
  const i = pins.findLastIndex((p) => at(p.m) <= now + 1e-6), a = pins[Math.max(0, i)], b = i >= 0 ? pins[i + 1] : undefined;
  if (!b || at(b.m) <= at(a.m)) return Math.max(0, a.t + (now - at(a.m)) * pace(pins, at));
  return a.t + ((now - at(a.m)) * (b.t - a.t)) / (at(b.m) - at(a.m));
}
/** The other way around: the second of the score that belongs to a moment in the video. Less than 0 before the music starts. */
export function heardAt(pins: Pin[], t: number, at: (m: number) => number): number | null {
  if (!pins.length) return null;
  const i = pins.findLastIndex((p) => p.t <= t + 1e-6), a = pins[Math.max(0, i)], b = i >= 0 ? pins[i + 1] : undefined;
  return at(a.m) + (t - a.t) * (b && b.t > a.t ? (at(b.m) - at(a.m)) / (b.t - a.t) : 1 / pace(pins, at));
}
/** Pins follow their measures when some are added or taken out. */
export const movePins = (v: Video | undefined, to: (m: number) => number | null): Video | undefined => { if (!v?.pins) return v; const { pins, ...r } = v, kept = pins.flatMap((p) => { const m = to(p.m); return m === null ? [] : [{ ...p, m }]; }); return kept.length ? { ...r, pins: kept } : r; };
export const clock = (t: number) => { const s = Math.max(0, Math.floor(t)), h = Math.floor(s / 3600), two = (n: number) => String(n).padStart(2, '0'); return (h ? h + ':' + two(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + two(s % 60); };

/** The parts of YouTube's player used here. */
interface YTPlayer {
  playVideo(): void; pauseVideo(): void; seekTo(t: number, ahead: boolean): void; cueVideoById(v: { videoId: string; startSeconds: number }): void;
  getCurrentTime(): number; getDuration(): number; setPlaybackRate(r: number): void; destroy(): void;
}
interface YTApi { Player: new (el: HTMLElement, o: object) => YTPlayer }
type YTWindow = Window & { YT?: YTApi; onYouTubeIframeAPIReady?: () => void };

let api: Promise<YTApi> | null = null;
/** YouTube's script, fetched the first time a video is opened and never before. */
const load = () => (api ??= new Promise<YTApi>((ok, no) => {
  const w = window as YTWindow; if (w.YT?.Player) return ok(w.YT);
  const s = document.createElement('script'), stop = (why: Error) => { api = null; s.remove(); no(why); }, late = setTimeout(() => stop(new Error('slow')), 15000);
  w.onYouTubeIframeAPIReady = () => { clearTimeout(late); ok(w.YT!); };
  s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => { clearTimeout(late); stop(new Error('offline')); };
  document.head.append(s);
}));

export type Trouble = 'offline' | 'gone' | 'blocked' | 'other';
export class Watcher {
  playing = false;
  time = 0;
  length = 0;
  speed = 1;
  trouble: Trouble | null = null;
  video: Video | null = null;
  /** Someone pressed play, here or on the video itself. */
  onPlay = () => {};
  private yt: YTPlayer | null = null;
  private ready = false;
  private state = -1;
  private timer = 0;
  private turn = 0; // which video the answers that are still to come belong to
  private wants = false; // play was pressed before the player was there
  /** Where the last jump went: YouTube takes a moment to say it got there, and taps come faster. */
  private aim: { t: number; at: number } | null = null;
  private places = new Map<string, number>();
  private listeners = new Set<() => void>();
  subscribe(f: () => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  private emit() { for (const f of this.listeners) f(); }

  /** Put the player for this video in a box on the page. */
  async show(box: HTMLElement, v: Video, from?: number) {
    this.hide(); const turn = this.turn;
    this.video = v; this.trouble = null; this.time = from ?? this.places.get(v.id) ?? v.a ?? 0; this.length = 0;
    const f = document.createElement('iframe'), q = new URLSearchParams({ enablejsapi: '1', playsinline: '1', rel: '0', fs: '0', start: String(Math.floor(this.time)), origin: location.origin });
    f.src = `https://www.youtube-nocookie.com/embed/${v.id}?${q}`; f.title = 'YouTube video'; f.allow = 'autoplay; encrypted-media';
    f.referrerPolicy = 'strict-origin-when-cross-origin'; // the site sends none, and YouTube won't play for a page it can't name
    box.replaceChildren(f); this.emit();
    try {
      const YT = await load(); if (turn !== this.turn) return;
      const mine = (g: (e: { data: number }) => void) => (e: { data: number }) => { if (turn === this.turn) g(e); };
      this.yt = new YT.Player(f, { host: 'https://www.youtube-nocookie.com', events: {
        onReady: mine(() => { this.ready = true; if (this.speed !== 1) this.yt!.setPlaybackRate(this.speed); if (this.wants) this.play(); this.look(); }),
        onStateChange: mine((e) => this.changed(e.data)),
        onError: mine((e) => { this.trouble = e.data === 100 ? 'gone' : e.data === 101 || e.data === 150 ? 'blocked' : 'other'; this.playing = this.wants = false; this.stopTimer(); this.emit(); }),
      } });
    } catch { if (turn === this.turn) { this.trouble = 'offline'; this.emit(); } }
  }
  /** Take the player away. Where it was is kept until the app is closed. */
  hide() {
    this.turn++; this.stopTimer();
    if (this.video && (this.ready || this.time)) this.places.set(this.video.id, this.time);
    try { this.yt?.destroy(); } catch { /* it never got going */ }
    this.yt = null; this.ready = this.playing = this.wants = false; this.state = -1; this.aim = null; this.video = null;
  }
  private changed(state: number) {
    const was = this.playing; this.state = state;
    this.playing = state === 1 || (state === 3 && was); // 1 playing, 2 paused, 3 waiting for more, 0 over
    if (this.playing) { this.trouble = null; this.wants = false; if (!was) { this.onPlay(); this.timer ||= window.setInterval(() => this.look(), 100); } }
    else this.stopTimer();
    this.look();
  }
  private stopTimer() { clearInterval(this.timer); this.timer = 0; }
  private look() {
    if (!this.yt || !this.ready) return;
    const now = performance.now(), told = this.yt.getCurrentTime() || 0;
    if (this.aim && (now - this.aim.at > 1500 || (told >= this.aim.t - 0.1 && told < this.aim.t + 2))) this.aim = null;
    // Before it has played, YouTube says 0 wherever it will start.
    if (!this.aim && (this.playing || this.state === 2 || this.state === 0)) this.time = told;
    this.length = this.yt.getDuration() || this.length;
    const v = this.video!;
    if (this.playing && !this.aim && v.loop && v.a !== undefined && v.b !== undefined && this.time >= v.b) this.seek(v.a);
    this.emit();
  }
  play() {
    if (!this.yt || !this.ready) { this.wants = true; return; }
    const v = this.video!; if (v.loop && v.a !== undefined && v.b !== undefined && this.time >= v.b - 0.05) this.seek(v.a);
    this.yt.playVideo();
  }
  pause() { this.wants = false; if (this.yt && this.ready && this.playing) this.yt.pauseVideo(); }
  toggle() { if (this.playing) this.pause(); else this.play(); }
  /** Go to a moment, and go on playing or stay paused as it was. */
  seek(t: number) {
    t = Math.max(0, this.length ? Math.min(t, this.length - 0.5) : t);
    this.time = t; this.aim = { t, at: performance.now() };
    if (this.yt && this.ready) { if ([1, 2, 3].includes(this.state)) this.yt.seekTo(t, true); else this.yt.cueVideoById({ videoId: this.video!.id, startSeconds: t }); }
    this.emit();
  }
  /** A little back (or ahead). Several taps add up. */
  jump(by: number) { this.seek((this.aim ? this.aim.t : this.time) + by); }
  setSpeed(x: number) { this.speed = x; if (this.yt && this.ready) this.yt.setPlaybackRate(x); this.emit(); }
  /** New marks for the same video. */
  mark(v: Video) { const was = this.video?.loop; this.video = v; if (v.loop && !was && this.playing && this.time >= v.b!) this.seek(v.a!); this.emit(); }
}
