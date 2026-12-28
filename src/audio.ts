// Built-in piano, playback and metronome.
import { measureLen, measureStarts, beatLen, at, type Score } from './model';
import { perform } from './perform';

const NAMES: [string, number][] = [];
for (let o = 0; o <= 8; o++) for (const [n, d] of [['C', 0], ['Ds', 3], ['Fs', 6], ['A', 9]] as const) {
  const midi = (o + 1) * 12 + d;
  if (midi >= 21 && midi <= 108) NAMES.push([`${n}${o}`, midi]);
}
interface Sounding { gain: GainNode; src: AudioScheduledSourceNode }

export class Piano {
  ctx!: AudioContext;
  private out!: GainNode;
  private buffers = new Map<number, AudioBuffer>();
  private live = new Map<number, Sounding>();
  private pedalled = new Set<number>();
  private pedalDown = false;
  private volume = 0.8;

  /** Browsers only allow sound after a tap, so this is called from one. */
  start(): void {
    if (this.ctx) { if (this.ctx.state !== 'running') void this.ctx.resume(); return; }
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    this.out = this.ctx.createGain();
    this.out.gain.value = this.volume;
    this.out.connect(comp).connect(this.ctx.destination);
    void this.load();
  }
  get ready() { return !!this.ctx && this.ctx.state === 'running'; }
  setVolume(v: number) { this.volume = v; if (this.out) this.out.gain.value = v; }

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

  private voice(p: number, vel: number, when: number): Sounding {
    const gain = this.ctx.createGain();
    const level = Math.pow(vel / 127, 1.6) * 0.9 + 0.04;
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
      gain.gain.exponentialRampToValueAtTime(0.001, when + 2.5);
      src = o;
    }
    gain.connect(this.out);
    src.start(when);
    return { gain, src };
  }
  private release(s: Sounding, when: number) {
    s.gain.gain.cancelScheduledValues(when);
    s.gain.gain.setTargetAtTime(0, when, 0.09);
    try { s.src.stop(when + 0.7); } catch { /* already stopped */ }
  }

  noteOn(p: number, vel = 80) {
    if (!this.ctx) return;
    const old = this.live.get(p);
    if (old) this.release(old, this.ctx.currentTime);
    this.pedalled.delete(p);
    this.live.set(p, this.voice(p, vel, this.ctx.currentTime));
  }
  noteOff(p: number) {
    if (this.pedalDown) { this.pedalled.add(p); return; }
    const s = this.live.get(p);
    if (s) { this.release(s, this.ctx.currentTime); this.live.delete(p); }
  }
  pedal(down: boolean) {
    this.pedalDown = down;
    if (!down) { for (const p of this.pedalled) this.noteOff(p); this.pedalled.clear(); }
  }

  tick(when: number, strong: boolean) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.value = strong ? 1760 : 1175;
    g.gain.setValueAtTime(strong ? 0.35 : 0.2, when);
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
    const perf = perform(s), p0 = perf.performed(from);
    const t0 = this.ctx.currentTime + 0.12, s0 = perf.toSec(p0);
    // The pedal holds whatever is sounding until it comes up.
    const rings = (t: number, end: number) => perf.pedals.reduce((e, p) => (t < p.b && e > p.a && e < p.b ? p.b : e), end);
    const list = perf.strikes.filter((x) => x.t + x.d > p0).map((x) => ({
      a: Math.max(0, perf.toSec(x.t) - s0) / speed, b: (perf.toSec(rings(x.t, x.t + x.d)) - s0) / speed, p: x.p, vel: x.vel,
    })).sort((x, y) => x.a - y.a);
    const end = list.reduce((x, y) => Math.max(x, y.b), 0);
    const sounding = new Set<Sounding>();
    let i = 0, raf = 0, stopped = false;
    const pump = () => {
      while (i < list.length && t0 + list[i].a < this.ctx.currentTime + 0.25) {
        const { a, b, p, vel } = list[i++];
        const v = this.voice(p, vel, t0 + a);
        sounding.add(v);
        this.release(v, t0 + Math.max(a + 0.04, b - 0.02));
        v.src.onended = () => sounding.delete(v);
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
      for (const v of sounding) { v.gain.gain.cancelScheduledValues(now); v.gain.gain.setTargetAtTime(0, now, 0.03); try { v.src.stop(now + 0.2); } catch { /* done */ } }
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
