// Built-in instruments, playback and metronome.
import { HATS, RING } from './drums';
import { instrument } from './instruments';
import { measureLen, measureStarts, beatLen, at, layout, partsOf, type Score } from './model';
import { perform } from './perform';

const NAMES: [string, number][] = [];
for (let o = 0; o <= 8; o++) for (const [n, d] of [['C', 0], ['Ds', 3], ['Fs', 6], ['A', 9]] as const) {
  const midi = (o + 1) * 12 + d;
  if (midi >= 21 && midi <= 108) NAMES.push([`${n}${o}`, midi]);
}
interface Sounding { gain: GainNode; srcs: AudioScheduledSourceNode[]; fade: number }
/** lowest and highest key, the key it was recorded at, recording, loop start and end (s), level, attack, hold, decay (s), sustain level, release (s), filter (Hz), left to right */
type Zone = [number, number, number, number, number, number, number, number, number, number, number, number, number, number];
interface Bank { gain: number; zones: Zone[]; buffers: AudioBuffer[] }
/** These sound the same however hard a key is struck. */
const EVEN = new Set(['organ', 'drawbar', 'rock-organ', 'reed-organ', 'harpsichord', 'accordion', 'bagpipe']);

const BOOST = 4, TRIM = 0.9;
/** The recordings are quiet, so they are turned up a long way, and big chords are held just under the limit. */
function mixer(ctx: BaseAudioContext): { into: GainNode; from: AudioNode } {
  const into = ctx.createGain(), comp = ctx.createDynamicsCompressor(), cap = ctx.createDynamicsCompressor(), trim = ctx.createGain();
  into.gain.value = BOOST;
  comp.threshold.value = -10; comp.ratio.value = 2.5; comp.knee.value = 10; comp.attack.value = 0.005; comp.release.value = 0.2;
  trim.gain.value = TRIM; // compressors here add their own gain back; this leaves room for the peaks
  cap.threshold.value = -3; cap.ratio.value = 20; cap.knee.value = 0; cap.attack.value = 0.001; cap.release.value = 0.08;
  into.connect(comp).connect(trim).connect(cap);
  return { into, from: cap };
}
/** How loud a key press is. AKM320-style small keys rarely send high numbers, so gentle playing is still easy to hear. */
const loudness = (vel: number) => Math.pow(vel / 127, 1.25) * 0.94 + 0.06;

export class Band {
  ctx!: AudioContext;
  private out!: GainNode;
  private master!: GainNode;
  private buffers = new Map<number, AudioBuffer>();
  private banks = new Map<string, Bank>();
  private files = new Map<string, Promise<ArrayBuffer>>();
  private loading = new Map<string, Promise<void>>();
  private wanted = new Set<string>();
  private live = new Map<number, Sounding>();
  private pedalled = new Set<number>();
  private pedalDown = false;
  private volume = 0.8;
  private loaded: Promise<void> = Promise.resolve();
  /** What the keyboard plays. */
  inst = 'piano';
  /** Called with the instrument when its sound cannot be fetched. */
  onMissing: (id: string) => void = () => {};

  /** Browsers only allow sound after a tap, so this is called from one. */
  start(): void {
    if (this.ctx) { if (this.ctx.state !== 'running') void this.ctx.resume(); return; }
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    const { into, from } = mixer(this.ctx); this.out = into;
    this.master = this.ctx.createGain(); this.master.gain.value = this.volume;
    from.connect(this.master).connect(this.ctx.destination);
    this.loaded = this.load();
    for (const id of this.wanted) void this.bank(id);
  }
  get ready() { return !!this.ctx && this.ctx.state === 'running'; }
  setVolume(v: number) { this.volume = v; if (this.master) this.master.gain.value = v; }

  private async load() {
    // Middle of the keyboard first, so playing sounds right soonest.
    const order = [...NAMES].sort((a, b) => Math.abs(a[1] - 60) - Math.abs(b[1] - 60));
    const one = async ([name, midi]: [string, number]) => {
      try {
        const r = await fetch(`${import.meta.env.BASE_URL}piano/${name}.ogg`);
        if (r.ok) this.buffers.set(midi, await this.ctx.decodeAudioData(await r.arrayBuffer()));
      } catch { /* the simple tone stands in for a missing sample */ }
    };
    for (let i = 0; i < order.length; i += 4) await Promise.all(order.slice(i, i + 4).map(one));
  }

  /** Fetch these instruments now, so they are ready to play and stay on the device. */
  want(ids: string[]) {
    for (const id of ids) {
      if (!instrument(id).sound || this.wanted.has(id)) continue;
      this.wanted.add(id);
      if (this.ctx) void this.bank(id); else this.file(id).catch(() => { this.wanted.delete(id); this.onMissing(id); });
    }
  }
  private file(id: string): Promise<ArrayBuffer> {
    const { sound } = instrument(id);
    let f = this.files.get(sound);
    if (!f) {
      f = fetch(`${import.meta.env.BASE_URL}sounds/${sound}.snd`).then((r) => { if (!r.ok) throw new Error('missing'); return r.arrayBuffer(); });
      this.files.set(sound, f);
      f.catch(() => this.files.delete(sound)); // try again next time
    }
    return f;
  }
  private bank(id: string): Promise<void> {
    const { sound } = instrument(id);
    if (!sound || this.banks.has(sound)) return Promise.resolve();
    let p = this.loading.get(sound);
    if (!p) {
      p = this.file(id).then(async (data) => {
        const n = new DataView(data).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, n))) as { gain: number; sizes: number[]; zones: Zone[] };
        let pos = 4 + n;
        const buffers = await Promise.all(head.sizes.map((size) => { const part = data.slice(pos, pos + size); pos += size; return this.ctx.decodeAudioData(part); }));
        this.banks.set(sound, { gain: head.gain, zones: head.zones, buffers });
        this.files.delete(sound); // the recordings are all that is needed now
      }).catch(() => { this.wanted.delete(id); this.onMissing(id); }).finally(() => this.loading.delete(sound));
      this.loading.set(sound, p);
    }
    return p;
  }

  private voice(inst: string, p: number, vel: number, when: number, part = 1): Sounding {
    const bank = this.banks.get(instrument(inst).sound), zones = bank?.zones.filter((z) => p >= z[0] && p <= z[1]) ?? [];
    if (EVEN.has(inst)) vel = 84;
    return zones.length ? this.sampled(bank!, zones, p, vel, when, part) : this.pianoNote(p, vel, when, part);
  }
  private sampled(bank: Bank, zones: Zone[], p: number, vel: number, when: number, part: number): Sounding {
    const gain = this.ctx.createGain(), srcs: AudioScheduledSourceNode[] = [];
    gain.gain.value = loudness(vel) * bank.gain * part;
    let fade = 0.03;
    for (const [, , root, n, loopA, loopB, level, attack, hold, decay, sustain, release, cut, pan] of zones) {
      const src = this.ctx.createBufferSource(), env = this.ctx.createGain(), g = env.gain;
      src.buffer = bank.buffers[n];
      src.playbackRate.value = Math.pow(2, (p - root) / 12);
      if (loopB > loopA) { src.loop = true; src.loopStart = loopA; src.loopEnd = loopB; }
      const floor = Math.max(sustain, 1e-4), top = when + Math.max(0.002, attack);
      g.setValueAtTime(0, when); g.linearRampToValueAtTime(level, top);
      // Decay is given as the time to fall by 100 dB.
      if (floor < 1 && decay > 0.01) { g.setValueAtTime(level, top + hold); g.exponentialRampToValueAtTime(level * floor, top + hold + decay * (-20 * Math.log10(floor)) / 100); }
      let end: AudioNode = env;
      src.connect(env);
      if (cut) { const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cut; f.Q.value = 0; end.connect(f); end = f; }
      if (pan) { const s = this.ctx.createStereoPanner(); s.pan.value = pan; end.connect(s); end = s; }
      end.connect(gain);
      src.start(when); srcs.push(src);
      fade = Math.max(fade, release / 9);
    }
    gain.connect(this.out);
    return { gain, srcs, fade };
  }
  private pianoNote(p: number, vel: number, when: number, part: number): Sounding {
    const gain = this.ctx.createGain();
    const level = loudness(vel) * part;
    let root = -1;
    for (const m of this.buffers.keys()) if (root < 0 || Math.abs(m - p) < Math.abs(root - p)) root = m;
    let src: AudioScheduledSourceNode;
    if (root >= 0 && Math.abs(root - p) <= 14) {
      const b = this.ctx.createBufferSource();
      b.buffer = this.buffers.get(root)!;
      b.playbackRate.value = Math.pow(2, (p - root) / 12);
      const tone = this.ctx.createBiquadFilter(); // softer playing is darker
      tone.type = 'lowpass';
      tone.frequency.value = 900 + Math.pow(vel / 127, 1.5) * 13000;
      b.connect(tone).connect(gain);
      gain.gain.value = level;
      src = b;
    } else {
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = 440 * Math.pow(2, (p - 69) / 12);
      o.connect(gain);
      gain.gain.setValueAtTime(level * 0.5, when);
      if (level) gain.gain.exponentialRampToValueAtTime(level * 0.001, when + 2.5);
      src = o;
    }
    gain.connect(this.out);
    src.start(when);
    return { gain, srcs: [src], fade: 0.09 };
  }
  private release(s: Sounding, when: number) {
    s.gain.gain.cancelScheduledValues(when);
    s.gain.gain.setTargetAtTime(0, when, s.fade);
    for (const x of s.srcs) try { x.stop(when + s.fade * 7.5); } catch { /* already stopped */ }
  }

  noteOn(p: number, vel = 80) {
    if (!this.ctx) return;
    const old = this.live.get(p);
    if (old) this.release(old, this.ctx.currentTime);
    this.pedalled.delete(p);
    if (instrument(this.inst).kit && HATS.has(p)) for (const h of HATS) { const s = this.live.get(h); if (s && h !== p) { this.release(s, this.ctx.currentTime); this.live.delete(h); } }
    this.live.set(p, this.voice(this.inst, p, vel, this.ctx.currentTime));
  }
  noteOff(p: number) {
    if (instrument(this.inst).kit) { const s = this.live.get(p); this.live.delete(p); if (s && this.ctx) this.hush(p, s); return; }
    if (this.pedalDown) { this.pedalled.add(p); return; }
    const s = this.live.get(p);
    if (s) { this.release(s, this.ctx.currentTime); this.live.delete(p); }
  }
  /** Letting go of a pad doesn't stop a drum. It rings out, unless the hi-hat is closed on it. */
  private hush(p: number, s: Sounding) {
    this.release(s, this.ctx.currentTime + RING);
    if (HATS.has(p)) { this.live.set(p, s); s.srcs[0].onended = () => { if (this.live.get(p) === s) this.live.delete(p); }; }
  }
  pedal(down: boolean) {
    this.pedalDown = down;
    if (!down) { for (const p of this.pedalled) this.noteOff(p); this.pedalled.clear(); }
  }

  tick(when: number, strong: boolean) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.value = strong ? 1760 : 1175;
    g.gain.setValueAtTime(strong ? 0.13 : 0.075, when);
    g.gain.exponentialRampToValueAtTime(0.0008, when + 0.05);
    o.connect(g).connect(this.out);
    o.start(when); o.stop(when + 0.06);
    return o;
  }

  /** When a moment on the audio clock is actually heard, in performance.now() ms. */
  heardAt(audioTime: number): number {
    const t = this.ctx.getOutputTimestamp?.();
    if (t?.performanceTime && t.contextTime) return t.performanceTime + (audioTime - t.contextTime) * 1000;
    return performance.now() + (audioTime - this.ctx.currentTime + (this.ctx.outputLatency || this.ctx.baseLatency || 0)) * 1000;
  }

  // ------------------------------------------------------------ playback ---
  private stopFn: (() => void) | null = null;
  stop() { this.stopFn?.(); this.stopFn = null; }

  play(s: Score, from: number, speed: number, onTick: (tick: number) => void, onEnd: () => void) {
    this.start(); this.stop();
    const need = partsOf(s).map((p) => p.inst).filter((id) => { const { sound } = instrument(id); return sound && !this.banks.has(sound); });
    if (!need.length) return this.run(s, from, speed, onTick, onEnd);
    // Give sounds that are still on their way a moment to arrive.
    let off = false;
    this.stopFn = () => { off = true; };
    void Promise.race([Promise.all(need.map((id) => this.bank(id))), new Promise((ok) => setTimeout(ok, 6000))]).then(() => { if (!off) this.run(s, from, speed, onTick, onEnd); });
  }
  /** Every note from here on, in seconds. */
  private plan(s: Score, from: number, speed: number) {
    const perf = perform(s), p0 = perf.performed(from), staves = layout(s), s0 = perf.toSec(p0);
    // The pedal holds whatever its instrument is sounding until it comes up.
    const rings = (pi: number, t: number, end: number) => perf.pedals.reduce((e, p) => (p.part === pi && t < p.b && e > p.a && e < p.b ? p.b : e), end);
    const list = perf.strikes.filter((x) => x.t + x.d > p0 && staves[x.staff].part.level !== 0).map((x) => ({
      a: Math.max(0, perf.toSec(x.t) - s0) / speed, b: (perf.toSec(rings(staves[x.staff].pi, x.t, x.t + x.d)) - s0) / speed, p: x.p, vel: x.vel, st: staves[x.staff],
    })).sort((x, y) => x.a - y.a), over = list.reduce((x, y) => Math.max(x, y.b), 0);
    // Drums ring on after their note is over. The hi-hat stops when it is struck again.
    const hat = new Map<number, (typeof list)[number]>();
    for (const x of list) if (x.st.inst.kit) {
      x.b = x.a + RING;
      if (x.st.inst.kit.ten && HATS.has(x.p)) { const o = hat.get(x.st.i); if (o && o.a < x.a) o.b = Math.min(o.b, x.a + 0.02); hat.set(x.st.i, x); }
    }
    return { perf, s0, list, end: over };
  }
  /** Play the whole piece into memory, much faster than it sounds. Null when there is nothing to hear. */
  async render(s: Score, tell: (done: number) => void, off: AbortSignal): Promise<AudioBuffer | null> {
    this.start(); // recordings are decoded here first
    await Promise.all([this.loaded, ...partsOf(s).map((p) => this.bank(p.inst))]); off.throwIfAborted();
    const { list, end } = this.plan(s, 0, 1), lead = 0.1, rate = 44100;
    if (!list.length) return null;
    const total = end + lead + (list.some((x) => x.b > end + 2) ? 4 : 2), ctx = new OfflineAudioContext(2, Math.ceil(total * rate), rate), { into, from } = mixer(ctx);
    from.connect(ctx.destination);
    // The same instruments, playing into the file instead of the speakers.
    const band = Object.create(this) as Band; band.ctx = ctx as unknown as AudioContext; band.out = into;
    let i = 0;
    const fill = (until: number) => {
      while (i < list.length && list[i].a + lead < until) {
        const { a, b, p, vel, st } = list[i++], v = band.voice(st.inst.id, p, vel, a + lead, st.part.level);
        band.release(v, lead + Math.max(a + 0.04, b - 0.02));
        v.srcs[0].onended = () => v.gain.disconnect();
      }
    };
    // Notes are handed over a second at a time: thousands waiting at once would make it crawl.
    return new Promise((ok, no) => {
      off.addEventListener('abort', () => no(off.reason));
      const step = (t: number) => {
        fill(t + 1.2); tell(t / total);
        if (t + 1 < total && i < list.length) void ctx.suspend(t + 1).then(() => { if (off.aborted) return; step(t + 1); void ctx.resume(); });
      };
      if ('suspend' in ctx) step(0); else fill(Infinity);
      (ctx as OfflineAudioContext).startRendering().then(ok, no);
    });
  }
  private run(s: Score, from: number, speed: number, onTick: (tick: number) => void, onEnd: () => void) {
    const { perf, s0, list, end } = this.plan(s, from, speed), t0 = this.ctx.currentTime + 0.12;
    const sounding = new Set<Sounding>();
    let i = 0, raf = 0, stopped = false;
    const pump = () => {
      while (i < list.length && t0 + list[i].a < this.ctx.currentTime + 0.25) {
        const { a, b, p, vel, st } = list[i++];
        const v = this.voice(st.inst.id, p, vel, t0 + a, st.part.level);
        sounding.add(v);
        this.release(v, t0 + Math.max(a + 0.04, b - 0.02));
        v.srcs[0].onended = () => sounding.delete(v);
      }
    };
    pump();
    const timer = setInterval(pump, 60);
    const frame = () => {
      if (stopped) return;
      const t = this.ctx.currentTime - t0 - (this.ctx.outputLatency || 0);
      if (t > end + 0.15) { this.stop(); onEnd(); return; }
      onTick(perf.written(perf.toTick(s0 + Math.max(0, t) * speed)));
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    this.stopFn = () => {
      stopped = true; clearInterval(timer); cancelAnimationFrame(raf);
      const now = this.ctx.currentTime;
      for (const v of sounding) { v.gain.gain.cancelScheduledValues(now); v.gain.gain.setTargetAtTime(0, now, 0.03); for (const x of v.srcs) try { x.stop(now + 0.2); } catch { /* done */ } }
    };
  }

  /** One measure of count-in, then clicks until stopped. Returns when beat one is heard (ms). */
  click(s: Score, from: number, onBeat: (n: number) => void): number {
    this.start(); this.stop();
    const st = measureStarts(s);
    let m = 0; while (m < s.measures - 1 && st[m + 1] <= from) m++;
    const time = at(s.times, m), bpm = at(s.tempos, m).bpm;
    const beat = beatLen(time), perBar = measureLen(time) / beat, sec = (beat / 480) * (60 / bpm);
    // Beat numbers are counted from the barline so accents fall correctly.
    const first = (from - st[m]) / beat;
    const t0 = this.ctx.currentTime + 0.15;
    let n = Math.ceil(first), shown = n;
    const when = (k: number) => t0 + (k - first) * sec;
    const made: OscillatorNode[] = [];
    const pump = () => {
      while (when(n) < this.ctx.currentTime + 0.25) { made.push(this.tick(when(n), n % perBar === 0)); n++; }
      while (when(shown) <= this.ctx.currentTime) { onBeat(shown - perBar - first); shown++; }
    };
    pump();
    const timer = setInterval(pump, 25);
    this.stopFn = () => { clearInterval(timer); for (const o of made) try { o.stop(); } catch { /* done */ } };
    return this.heardAt(when(first + perBar));
  }
}
