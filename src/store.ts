// Everything the app knows, and everything it can do.
import { Watcher, heardAt, matched, pin, type Video } from './video';
import { halfSteps, stayPut, toKey } from './transpose';
import { fromKey, nextPiece, pieceOf } from './drums';
import { type Running, tidyRunning } from './running';
import * as M from './model';
import type { Ev, Part, Score, Sel, Staff, VoiceId } from './model';
import { instrument } from './instruments';
import { moveChord, nameChord, notesAround, parseChord } from './chords';
import { readWords, writeWords } from './lyrics';
import { Band } from './audio';
import { adoptLists, fold, hasTag, type Playlist, type Sort, tidyLists, tidyTags, withTag } from './library';
import { connectMidi, midiAllowed, type MidiStatus } from './midi';
import { leftHand, type Struck } from './hands';
import { quantize, toEvents, type Guess, type Played } from './quantize';
import { allScores, parseBackup, removeScore, saveScore } from './storage';
import { Cloud, type Host, plain } from './cloud';

/** Accounts need the server, which the copy on GitHub does not have. */
export const ACCOUNTS = !location.hostname.endsWith('github.io');
const LIST = 'list:';

export type Mode = 'listen' | 'play' | 'step';
/** 3 = triplet, 2 = duplet, 5 = quintuplet */
export type Tup = 0 | 2 | 3 | 5;
const TUP: Record<Tup, number> = { 0: 1, 2: 3 / 2, 3: 2 / 3, 5: 4 / 5 };
interface Settings {
  volume: number; pause: number; finest: 240 | 120 | 60; triplets: boolean; splitHeld: boolean;
  zoom: number; piano: boolean; frets: boolean; last?: string; sort: Sort; running?: Running; dragAll: boolean; jump: number; watching: boolean; backedUp?: number; click: boolean; shift: boolean; mode: Mode; theme: 'auto' | 'light' | 'dark';
}
const DEFAULTS: Settings = { volume: 1, pause: 1.6, finest: 120, triplets: true, splitHeld: false, zoom: 1.15, piano: false, frets: true, dragAll: false, jump: 5, watching: false, click: false, shift: true, mode: 'step', theme: 'auto', sort: { by: 'changed', flip: false } };

interface Take { notes: Played[]; open: Map<number, Played>; t0: number | null }
export interface Review { base: Score; played: Played[]; guess: Guess; at: number; voice: VoiceId; hands: boolean; click: boolean; bpm: number; sure: number; length?: number; ids: Set<string> }

/** The panel's tabs. The first five are about measures, the others go on notes. */
export type Tab = 'key' | 'time' | 'tempo' | 'measure' | 'section' | 'marks' | 'technique' | 'dynamics' | 'directions' | 'lines' | 'repeats' | 'clefs' | 'chords' | 'lyrics';
export const ofMeasure = (t: Tab | null) => t === 'key' || t === 'time' || t === 'tempo' || t === 'measure' || t === 'section';
class Store implements Host {
  cloud = new Cloud(this, undefined, () => this.emit());
  scores: Score[] = [];
  loaded = false;
  score: Score | null = null;
  lists: Playlist[] = [];
  /** What the library is showing, so it is still there after a score has been open. */
  shelf: { tab: 'scores' | 'lists'; find: string; star: boolean; tags: string[]; list: string | null } = { tab: 'scores', find: '', star: false, tags: [], list: null };
  /** The playlist the open score was opened from. auto: go on to the next when this one ends. */
  queue: { list: string; auto: boolean } | null = null;
  sel: Sel = new Set();
  cursor = 0;
  voice: VoiceId = 0;
  hands = false; // sort what is played onto both staves of the instrument
  len = 480; dot = false; tup: Tup = 0;
  /** Which tab of the panel over the music is open. */
  panel: Tab | null = null;
  private lastSymbols: Tab = 'marks';
  /** How much of the bottom of the music is covered, in pixels. */
  cover = 0;
  graceFor: { id: string; slash: boolean } | null = null;
  multi = false;
  clip: { span: number; evs: Ev[]; lines: M.Line[] } | null = null;
  take: Take | null = null;
  recording = false; // the click is running
  beat = 0;
  review: Review | null = null;
  playing = false;
  playhead: number | null = null;
  speed = 1;
  midi: MidiStatus = 'off';
  midiName = '';
  down = new Set<number>();
  /** A chord being put together one tap at a time on the on-screen piano. Null when keys play as usual. */
  chord: { p: number; str?: number }[] | null = null;
  /** What to tell the person about the file they just opened. No title means it did not open. */
  brought: { title: string; measures: number; notes: string[] } | null = null;
  toast = '';
  /** A button in the message, for as long as the score is the one it is about. */
  offer: { label: string; to: Score; go: () => void } | null = null;
  set: Settings;
  readonly piano = new Band();
  readonly watch = new Watcher();
  /** The video is paused and out of the way. */
  folded = false;
  /** Where the video that is about to open should start. */
  startAt: number | undefined;
  /** A video sent here from another app. */
  shared: { id: string; t: number; title: string } | null = null;

  private undoStack: Score[] = [];
  private redoStack: Score[] = [];
  private listeners = new Set<() => void>();
  private pauseTimer = 0;
  private toastTimer = 0;
  private saveTimer = 0;
  private stepChord: { start: number; dur: number; ids: Map<VoiceId, string> } | null = null;
  // What we have learned about how fast this person plays into this score.
  private learned: { bpm: number; sure: number } | null = null;

  constructor() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('sharp-settings') ?? '{}'); } catch { /* start fresh */ }
    this.set = { ...DEFAULTS, ...saved };
    try { this.lists = tidyLists(JSON.parse(localStorage.getItem('sharp-playlists') ?? '[]')); } catch { /* start fresh */ }
    // Changing any setting used to save the old, quieter usual volume too.
    try { if (this.set.volume === 0.8 && !localStorage.getItem('sharp-louder')) this.set.volume = 1; localStorage.setItem('sharp-louder', '1'); } catch { /* private mode */ }
    this.piano.setVolume(this.set.volume);
    this.watch.onPlay = () => { if (this.playing) this.halt(); if (this.folded) { this.folded = false; this.emit(); } };
    this.piano.onMissing = (id) => this.say(`Couldn’t load the ${instrument(id).name.toLowerCase()} sound, so the piano fills in. Connect to the internet once and it stays on this device.`);
  }
  subscribe(f: () => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  /** How notes go in. The last choice is remembered on this device. */
  get mode() { return this.set.mode; }
  emit() { this.piano.inst = this.score ? this.staff.inst.id : 'piano'; for (const f of this.listeners) f(); }
  say(text: string, offer: Store['offer'] = null) {
    this.toast = text; this.offer = offer; clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => { this.toast = ''; this.offer = null; this.emit(); }, offer ? 9000 : 3800);
    this.emit();
  }
  change(p: Partial<Settings>) {
    this.set = { ...this.set, ...p };
    try { localStorage.setItem('sharp-settings', JSON.stringify(this.set)); } catch { /* private mode */ }
    if (p.volume !== undefined) this.piano.setVolume(p.volume);
    if (p.theme) this.applyTheme();
    this.emit();
  }
  /** Size of the music on screen; 1 is print size. */
  setZoom(z: number) { this.change({ zoom: Math.min(2.2, Math.max(0.6, Math.round(z * 100) / 100)) }); }
  applyTheme() {
    if (this.set.theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = this.set.theme;
    // The bar around the app follows the choice too.
    for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')) m.content = (this.set.theme === 'auto' ? m.media.includes('dark') : this.set.theme === 'dark') ? '#131413' : '#f1f2ee';
  }

  // --------------------------------------------------------------- library ---
  async init() {
    this.applyTheme();
    try { this.scores = (await allScores()).sort((a, b) => b.updated - a.updated); }
    catch { this.say('This browser is blocking storage, so scores cannot be saved here.'); }
    this.loaded = true;
    this.emit();
    if (await midiAllowed()) void this.connect();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { this.save(); if (this.cloud.waiting) void this.cloud.sync(); } else void this.look(); });
    window.addEventListener('pagehide', () => this.save());
    if (!ACCOUNTS) return;
    window.addEventListener('online', () => void this.look());
    setInterval(() => { if (document.visibilityState === 'visible') void this.cloud.sync(); }, 180_000);
    await this.cloud.start();
  }
  /** Back in front of someone: another tab or device may have changed things. */
  private async look() {
    if (!this.score) try {
      const list = (await allScores()).sort((a, b) => b.updated - a.updated);
      if (!this.score) { this.scores = list; this.lists = tidyLists(JSON.parse(localStorage.getItem('sharp-playlists') ?? '[]')); this.emit(); }
    } catch { /* keep what is here */ }
    if (ACCOUNTS) await (this.cloud.me ? Promise.all([this.cloud.sync(), this.cloud.refresh().catch(() => {})]) : this.cloud.start());
  }

  // --------------------------------------------------------------- syncing ---
  ids() { return [...this.scores.map((s) => s.id), ...this.lists.map((l) => LIST + l.id)]; }
  get(id: string) {
    const l = this.lists.find((x) => LIST + x.id === id), s = this.scores.find((x) => x.id === id);
    return l ? { data: l, title: l.name, at: Date.now() } : s ? { data: s, title: s.title, at: s.updated } : null;
  }
  put(id: string, data: unknown, now = false): boolean | 'later' {
    if (id.startsWith(LIST)) {
      const [l] = tidyLists([data]); if (!l || LIST + l.id !== id) return false;
      this.setLists(this.lists.some((x) => x.id === l.id) ? this.lists.map((x) => (x.id === l.id ? l : x)) : [...this.lists, l]); return true;
    }
    let s: Score; try { [s] = parseBackup(JSON.stringify(data)); } catch { return false; }
    if (s.id !== id) return false;
    const old = this.scores.find((x) => x.id === id), here = this.score?.id === id;
    if (here && !now && (this.saveTimer || this.take || this.playing || this.recording)) return 'later';
    this.scores = old ? this.scores.map((x) => (x === old ? s : x)) : [s, ...this.scores]; this.keep(s);
    if (here) {
      const same = plain({ ...old, tags: 0, star: 0, video: 0 }) === plain({ ...s, tags: 0, star: 0, video: 0 }); this.score = s;
      if (!same) { this.undoStack = []; this.redoStack = []; this.sel = new Set(); this.review = null; this.stepChord = null; this.graceFor = null; this.cursor = Math.min(this.cursor, M.measureStarts(s)[s.measures]); this.voice = 0; this.say('Updated with the changes from your other device.'); }
    }
    this.emit(); return true;
  }
  drop(id: string): boolean | 'later' {
    if (id.startsWith(LIST)) { this.setLists(this.lists.filter((l) => LIST + l.id !== id)); return true; }
    if (this.score?.id === id) return 'later';
    this.scores = this.scores.filter((s) => s.id !== id); this.store(removeScore(id)).catch(() => { /* it comes back next time */ }); this.emit(); return true;
  }
  join(id: string, theirs: unknown): unknown | null {
    const mine = this.get(id)!.data as Score & Playlist, t = theirs as Score & Playlist;
    if (id.startsWith(LIST)) return { ...t, name: mine.name, scores: [...new Set([...(t.scores ?? []), ...mine.scores])] };
    if (plain({ ...mine, tags: 0, star: 0, video: 0 }) !== plain({ ...t, tags: 0, star: 0, video: 0 })) return null;
    const n = { ...mine, tags: tidyTags([...(t.tags ?? []), ...(mine.tags ?? [])]), star: mine.star || t.star, video: mine.video ?? t.video }; if (!n.tags) delete n.tags; if (!n.star) delete n.star; if (!n.video) delete n.video;
    return n;
  }
  fork(id: string) {
    const to = M.uid(), old = this.scores.find((s) => s.id === id)!, name = (s: Score): Score => ({ ...s, id: to, title: old.title + ' (other version)' }), copy = name(old);
    this.scores = this.scores.map((s) => (s === old ? copy : s)); this.write(copy);
    if (this.score?.id === id) { // go on working on the same notes
      this.score = copy; this.undoStack = this.undoStack.map(name); this.redoStack = this.redoStack.map(name);
      if (this.review) this.review = { ...this.review, base: name(this.review.base) };
    }
    this.say(`“${old.title}” was changed on two devices, so both versions are kept.`);
  }
  /** Bring back a deleted score, or an older version next to the current one. */
  revive(data: unknown, when?: string) {
    let [s] = parseBackup(JSON.stringify(data));
    if (when || this.scores.some((x) => x.id === s.id)) s = { ...s, id: M.uid(), title: `${s.title} (${when ?? 'restored'})` };
    s = { ...s, updated: Date.now() }; this.scores = [s, ...this.scores]; this.write(s); this.say(`“${s.title}” is back in your scores.`);
  }
  /** Take everything off this device after signing out. */
  async wipe() { const all = this.scores; this.scores = []; this.setLists([]); this.emit(); await Promise.all(all.map((s) => removeScore(s.id))); }

  open(s: Score, queue: Store['queue'] = null) {
    this.queue = queue;
    if (this.set.last !== s.id) this.change({ last: s.id });
    if (!s.video && this.set.watching) this.change({ watching: false });
    this.score = s; this.undoStack = []; this.redoStack = []; this.sel = new Set();
    this.cursor = 0; this.voice = 0; this.hands &&= this.staff.n > 1; this.review = null; this.panel = null;
    this.piano.want(M.partsOf(s).map((p) => p.inst)); this.learned = null; this.take = null;
    // Pick up where the music stops.
    if (s.events.length) {
      const end = Math.max(...s.events.filter((e) => e.v === 0).map(M.endOf), 0);
      this.cursor = Math.min(end, M.measureStarts(s)[s.measures]);
    }
    this.emit();
  }
  create(p: { title: string; composer: string; head?: M.Head; num: number; den: number; fifths: number; bpm: number; parts?: Part[] }) {
    const s = M.newScore({ ...p, running: tidyRunning(this.set.running) });
    this.scores = [s, ...this.scores];
    this.open(s); this.write(s);
    void navigator.storage?.persist?.();
  }
  close() {
    this.halt(); this.finishTake(); this.save();
    this.score = null; this.review = null; this.queue = null;
    if (this.cloud.me) this.cloud.soon(800);
    this.emit();
  }

  // --------------------------------------------------- tags and playlists ---
  /** Labels a score without counting as a change to its music. */
  label(s: Score, p: Pick<Score, 'tags' | 'star'>) {
    const n = { ...s, ...p }; if (!n.tags) delete n.tags; if (!n.star) delete n.star;
    this.scores = this.scores.map((x) => (x.id === s.id ? n : x)); this.write(n); this.emit();
  }
  /** Rename a tag everywhere, or take it away. Renaming to one that exists joins them. */
  retag(tag: string, name: string | null) {
    for (const s of this.scores.filter((x) => hasTag(x, tag))) { const bare = { ...s, tags: withTag(s, tag, false) }; this.label(s, { star: s.star, tags: name ? withTag(bare, name, true) : bare.tags }); }
    this.shelf.tags = this.shelf.tags.flatMap((t) => (fold(t) !== fold(tag) ? [t] : name ? [name] : [])); this.emit();
  }
  private keepLists(next: Playlist[]) {
    const was = new Map(this.lists.map((l) => [l.id, JSON.stringify(l)])), now = new Set(next.map((l) => l.id));
    this.setLists(next);
    this.cloud.touch(...next.filter((l) => was.get(l.id) !== JSON.stringify(l)).map((l) => LIST + l.id), ...[...was.keys()].filter((id) => !now.has(id)).map((id) => LIST + id));
  }
  private setLists(next: Playlist[]) {
    this.lists = next;
    try { localStorage.setItem('sharp-playlists', JSON.stringify(next)); } catch { this.say('This browser is blocking storage, so playlists cannot be saved here.'); }
    this.emit();
  }
  addList(name: string, scores: string[] = []): string { const id = M.uid(); this.keepLists([...this.lists, ...tidyLists([{ id, name, scores }])]); return id; }
  editList(id: string, p: Partial<Playlist>) { this.keepLists(tidyLists(this.lists.map((l) => (l.id === id ? { ...l, ...p } : l)))); }
  dropList(id: string) { this.keepLists(this.lists.filter((l) => l.id !== id)); }
  inList(id: string): Score[] { return (this.lists.find((l) => l.id === id)?.scores ?? []).flatMap((x) => this.scores.find((s) => s.id === x) ?? []); }
  /** Open a score as part of a playlist, at its beginning. */
  openFrom(list: string, s: Score, auto: boolean, play = auto) {
    if (this.score) { this.halt(); this.finishTake(); this.save(); }
    this.open(s, { list, auto }); this.cursor = 0; this.emit();
    if (play) this.togglePlay();
  }
  /** The score before or after this one in its playlist. music: skip any without notes. */
  beside(by: 1 | -1, music = false): Score | undefined {
    if (!this.queue || !this.score) return undefined;
    const all = this.inList(this.queue.list), at = all.findIndex((s) => s.id === this.score!.id);
    if (at < 0) return undefined;
    return (by > 0 ? all.slice(at + 1) : all.slice(0, at).reverse()).find((s) => !music || s.events.length);
  }
  private ended() {
    this.halt();
    const now = this.score, next = this.queue?.auto ? this.beside(1, true) : undefined;
    // A breath between pieces, unless something else was started in the meantime.
    if (next) setTimeout(() => { if (this.score === now && !this.playing && !this.take && this.queue?.auto) this.openFrom(this.queue.list, next, true); }, 1200);
  }
  duplicate(s: Score) {
    const c = { ...s, id: M.uid(), title: s.title + ' (copy)', created: Date.now(), updated: Date.now() };
    this.scores = [c, ...this.scores]; this.write(c); this.emit();
  }
  remove(s: Score) {
    this.scores = this.scores.filter((x) => x.id !== s.id);
    if (this.lists.some((l) => l.scores.includes(s.id))) this.keepLists(this.lists.map((l) => ({ ...l, scores: l.scores.filter((x) => x !== s.id) })));
    removeScore(s.id).catch(() => this.say('Could not delete that score.')); this.cloud.touch(s.id);
    this.emit();
  }
  /** Bring in a file of any kind Sharp can read. */
  async bring(f: File) {
    this.say('Reading the file…');
    try {
      const { openFile } = await import('./import/open'), r = await openFile(new Uint8Array(await f.arrayBuffer()), f.name);
      if ('backup' in r) return this.restore(r.backup, r.lists);
      this.scores = [r.score, ...this.scores];
      this.open(r.score); this.cursor = 0; this.write(r.score);
      this.brought = { title: r.score.title, measures: r.score.measures, notes: r.notes };
      this.toast = ''; this.emit();
      void navigator.storage?.persist?.();
    } catch (e) { this.brought = { title: '', measures: 0, notes: [e instanceof Error && e.name === 'Sorry' ? e.message : 'Sharp couldn’t open that file. Check your connection and try again.'] }; this.toast = ''; this.emit(); }
  }
  restore(list: Score[], lists: Playlist[] = []) {
    // Never overwrite: a score that already exists comes in as a copy.
    let copies = 0; const ids = new Map<string, string>();
    for (const s of list) {
      const clash = this.scores.some((x) => x.id === s.id);
      if (clash) copies++;
      const n = clash ? { ...s, id: M.uid(), title: s.title + ' (restored)' } : s;
      ids.set(s.id, n.id); this.scores = [n, ...this.scores]; this.write(n);
    }
    if (lists.length) this.keepLists(adoptLists(this.lists, lists, ids));
    this.say(`Brought in ${list.length} score${list.length === 1 ? '' : 's'}${copies ? `, ${copies} as a copy` : ''}.`);
  }
  private write(s: Score) { this.keep(s); this.cloud.touch(s.id); }
  private storing = new Set<Promise<unknown>>();
  private store<T>(p: Promise<T>): Promise<T> { const q: Promise<unknown> = p.then(() => {}, () => {}).then(() => { this.storing.delete(q); }); this.storing.add(q); return p; }
  saved() { return Promise.all(this.storing); }
  private keep(s: Score) { this.store(saveScore(s)).catch(() => this.say('Could not save. The device may be out of space.')); }
  save() {
    if (!this.saveTimer || !this.score) return;
    clearTimeout(this.saveTimer); this.saveTimer = 0;
    this.write(this.score);
  }

  // --------------------------------------------------------------- editing ---
  private show(s: Score) {
    s = { ...s, updated: Date.now() };
    this.score = s;
    this.scores = this.scores.map((x) => (x.id === s.id ? s : x));
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.save(), 400);
    this.emit();
  }
  commit(s: Score, sel?: Sel) {
    if (!this.score) return;
    if (this.playing) this.halt();
    this.places.set(this.score, this.cursor);
    this.undoStack.push(this.score); if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = []; this.typing = ''; this.held = '';
    this.settle();
    if (sel) this.sel = sel;
    this.show(s);
  }
  /** Header text changes are saved but do not fill up undo. */
  heading(p: Partial<M.Head>) {
    if (!this.score) return;
    const { head: _, ...s } = this.score, head = M.tidyHead({ ...this.score.head, ...p });
    this.show(head ? { ...s, head } : s);
  }
  /** Header and footer of the printed pages. Like the heading, not something undo takes back. */
  running(r: Running) {
    if (!this.score) return;
    const { running: _, ...s } = this.score, running = tidyRunning(r);
    this.show(running ? { ...s, running } : s);
  }
  /** The video belongs to the score, but undo leaves it alone and it doesn't count as a change to the music. */
  setVideo(v: Video, from?: number) {
    if (!this.score) return;
    const was = this.score.video?.id; this.score = { ...this.score, video: v }; this.scores = this.scores.map((x) => (x.id === this.score!.id ? this.score! : x));
    if (was === v.id) { this.watch.mark(v); if (from !== undefined) this.watch.seek(from); } else this.startAt = from;
    clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => this.save(), 400); this.emit();
  }
  watchVideo(on: boolean) { this.folded = false; this.change({ watching: on }); }
  setSpeed(x: number) { this.speed = x; if (this.playing) this.halt(); this.emit(); }
  /** Open a score, or a new one, with the video that was shared. */
  useShared(s: Score | null) {
    const x = this.shared; if (!x) return; this.shared = null;
    if (s) this.open(s); else this.create({ title: x.title || 'Untitled', composer: '', num: 4, den: 4, fifths: 0, bpm: 100 });
    this.setVideo({ ...(this.score!.video?.id === x.id ? this.score!.video : {}), id: x.id }, x.t || undefined); this.watchVideo(true);
  }
  retitle(p: { title?: string; composer?: string }) { if (this.score) this.show({ ...this.score, ...p }); }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  /** Where the marker was at each step, so undo puts it back too. */
  private places = new WeakMap<Score, number>();
  private travel(from: Score[], to: Score[]) {
    if (!this.score || !from.length) return;
    this.halt();
    const s = from.pop()!;
    to.push(this.score);
    this.places.set(this.score, this.cursor);
    this.cursor = this.review?.at ?? this.places.get(s) ?? this.cursor;
    this.review = null; this.stepChord = null; this.typing = '';
    const ids = new Map(s.events.map((e) => [e.id, e]));
    this.sel = new Set([...this.sel].filter((k) => { const i = k.lastIndexOf(':'); return ids.get(k.slice(0, i))?.notes.some((n) => n.p === +k.slice(i + 1)); }));
    const { head: _, running: _2, video: was, ...rest } = s, { title, composer, head, running } = this.score;
    // Pins go by measure, so they have to fit the measures that come back.
    let { video } = this.score; if (video && s.measures !== this.score.measures) { const { pins: _4, ...bare } = video; video = was?.id === video.id && was.pins ? { ...bare, pins: was.pins } : bare; }
    this.show({ ...rest, title, composer, ...(head ? { head } : {}), ...(running ? { running } : {}), ...(video ? { video } : {}) });
    this.steady();
    this.cursor = Math.min(this.cursor, M.measureStarts(s)[s.measures]);
    this.emit();
  }
  undo() { this.travel(this.undoStack, this.redoStack); }
  redo() { this.travel(this.redoStack, this.undoStack); }

  /** The window for reporting a problem, which can open on top of any other. */
  reporting = false;
  report(on: boolean) { this.reporting = on; this.emit(); }
  /** The line (8va, pedal, slur…) picked up in the music, to drag or delete. */
  held = ''; private toldLines = false;
  get heldLine() { return this.held ? this.score?.lines?.find((l) => l.id === this.held) : undefined; }
  /** A dynamic or a direction picked up in the music, and the note it hangs on. */
  get heldTag(): { kind: M.Tag; ev: Ev } | undefined {
    const [kind, id] = this.held.split(':') as [M.Tag, string?], ev = id ? this.score?.events.find((e) => e.id === id) : undefined;
    return ev?.[kind] ? { kind, ev } : undefined;
  }
  get holding() { return !!this.heldLine || !!this.heldTag; }
  /** Put the dynamic or direction on another note. It stays picked up. */
  dropTag(to: string) { const t = this.heldTag; if (!t || t.ev.id === to) return this.emit(); this.touch(M.moveTag(this.score!, t.kind, t.ev.id, to)); this.held = `${t.kind}:${to}`; this.emit(); }
  private toldTags = false;
  holdLine(id: string) {
    this.select(new Set()); this.held = id; this.emit();
    if (this.heldTag) { if (!this.toldTags) { this.toldTags = true; this.say('Drag it to another note. Backspace removes it.'); } return; }
    if (!this.toldLines) { this.toldLines = true; this.say('Drag it to another spot, or drag a ring to make it longer or shorter. Backspace removes it.'); }
  }
  /** Put the line somewhere else, as one step to undo. It stays picked up. */
  dropLine(s: Score) { const { held } = this; if (s !== this.score) this.reline(s, true); this.held = held; this.emit(); }

  select(sel: Sel) { this.sel = sel; this.held = ''; this.graceFor = null; if (sel.size) this.settle(); this.emit(); }
  get selIds() { return M.selEvents(this.sel); }
  moveCursor(t: number) {
    if (!this.score) return;
    this.settle(); this.stepChord = null; this.graceFor = null; this.held = '';
    this.cursor = Math.max(0, Math.min(t, M.measureStarts(this.score)[this.score.measures]));
    if (this.playing) this.togglePlay(true);
    this.emit();
  }
  /** Undo and changes of instrument can take away the staff being written on. */
  private steady() {
    const all = M.layout(this.score!);
    if (this.voice >= all.length * 2) this.voice = 0;
    if (this.staff.n < 2) this.hands = false;
    this.piano.want(M.partsOf(this.score!).map((p) => p.inst));
  }

  // ----------------------------------------------------------- instruments ---
  /** The staff being written on, and so the instrument being heard. */
  get staff(): Staff { return M.staffInfo(this.score!, M.staffOf(this.voice)); }
  /** The drums being written for, if any. */
  get kit() { return this.score ? this.staff.inst.kit : undefined; }
  /** Which staves the next notes go to: one, or the two hands of this instrument. */
  get reach(): [number, number] { const { i, first } = this.staff; return this.hands ? [first, first + 1] : [i, i]; }
  private inReach(v: VoiceId) { const [a, b] = this.reach; return this.hands ? M.staffOf(v) >= a && M.staffOf(v) <= b : v === this.voice; }
  private reshape(s: Score, pi: number) {
    this.commit(s, new Set());
    this.choosePart(Math.min(pi, M.partsOf(s).length - 1)); this.steady(); this.emit();
  }
  choosePart(pi: number) {
    const first = M.layout(this.score!).find((x) => x.pi === pi)!;
    if (this.staff.pi !== pi) this.setVoice(first.i * 2);
  }
  addPart(id: string) {
    const s = this.score; if (!s) return;
    const part = M.freshPart(id);
    if (M.layout(s).length + instrument(id).staves.length > M.MAX_STAVES) return this.say('That is as many instruments as one score can hold.');
    this.reshape(M.addPart(s, part), M.partsOf(s).length);
  }
  removePart(pi: number) {
    const s = this.score; if (!s || M.partsOf(s).length < 2) return;
    const name = M.partName(s, pi);
    this.reshape(M.removePart(s, pi), pi);
    this.say(`${name} removed. Undo brings it back.`);
  }
  movePart(pi: number, by: number) {
    const s = this.score; if (!s || pi + by < 0 || pi + by >= M.partsOf(s).length) return;
    const { pi: mine, k } = this.staff, layer = M.layerOf(this.voice), order = M.partsOf(s).map((_, i) => i);
    order.splice(pi, 1); order.splice(pi + by, 0, pi);
    this.commit(M.movePart(s, pi, pi + by), new Set());
    this.voice = (M.layout(this.score!).find((x) => x.pi === order.indexOf(mine))!.first + k) * 2 + layer; this.emit();
  }
  swapPart(pi: number, id: string) {
    const s = this.score; if (!s) return;
    const { inst: was, staves: _, name: _n, tab: _t, tuning: _u, transposed: _w, ...rest } = M.partsOf(s)[pi]; if (was === id) return;
    const part: Part = { ...rest, ...M.freshPart(id) }, next = M.changePart(s, pi, part);
    this.reshape(next, pi);
    if (M.partsOf(next)[pi].staves) this.say('There are notes on more staves than this instrument needs, so they were all kept. Move them together and you can remove the extra staff.');
  }
  setStaves(pi: number, n: number) {
    const s = this.score; if (!s) return;
    const next = M.changePart(s, pi, { ...M.partsOf(s)[pi], staves: n });
    if (M.layout(next).filter((x) => x.pi === pi).length !== n) return this.say('That staff still has notes. Move or delete them first.');
    this.reshape(next, pi);
  }
  /** Name, volume and tab. Volume can be dragged, so it does not fill up undo. */
  tunePart(pi: number, p: Partial<Part>) {
    const s = this.score; if (!s) return;
    const parts = M.partsOf(s).map((x, i) => {
      if (i !== pi) return x;
      const n = { ...x, ...p }; for (const k of Object.keys(n) as (keyof Part)[]) if (n[k] === undefined || n[k] === '') delete n[k];
      if (n.level === 1) delete n.level;
      return n;
    });
    const next: Score = { ...s, parts: M.plainParts(parts) };
    if (!next.parts) delete next.parts;
    // The usual clef can change with the way it's written.
    if ('transposed' in p && next.clefs) next.clefs = M.tidyClefs(next.clefs, next);
    if ('level' in p) this.show(next); else this.commit(next);
  }
  /** Play this note on another string. */
  setString(key: string, str: number) {
    const s = this.score; if (!s) return;
    this.touch(M.mapNotes(s, new Set([key]), (n) => ({ ...n, str })).score);
  }

  setVoice(v: VoiceId) { this.voice = v; this.hands = false; this.settle(); this.stepChord = null; this.emit(); }

  /** The length the buttons currently describe. */
  get dur() { return this.lengthOf(this); }
  private lengthOf(x: { len: number; dot: boolean; tup: Tup }) { return x.tup ? Math.round(x.len * TUP[x.tup]) : x.dot ? x.len * 1.5 : x.len; }
  private describe(d: number, duplet: boolean): { len: number; dot: boolean; tup: Tup } | null {
    for (const len of [1920, 960, 480, 240, 120, 60, 30]) {
      if (duplet) { if (d === len * 1.5) return { len, dot: false, tup: 2 }; continue; }
      if (d === len) return { len, dot: false, tup: 0 };
      if (d === len * 1.5) return { len, dot: true, tup: 0 };
      if (d === (len * 2) / 3) return { len, dot: false, tup: 3 };
      if (d === (len * 4) / 5) return { len, dot: false, tup: 5 };
    }
    return null;
  }
  /** Length shared by the selection, for lighting up the right button. */
  get shown() {
    if (!this.sel.size || !this.score) return { len: this.len, dot: this.dot, tup: this.tup };
    const ids = this.selIds, evs = this.score.events.filter((e) => ids.has(e.id));
    return evs.length && evs.every((e) => e.dur === evs[0].dur && !e.duplet === !evs[0].duplet) ? this.describe(evs[0].dur, !!evs[0].duplet) : null;
  }
  setLength(p: { len?: number; dot?: boolean; tup?: Tup }) {
    const n = { ...(this.shown ?? { len: this.len, dot: false, tup: 0 as Tup }), ...p };
    if (p.dot) n.tup = 0;
    if (p.tup) n.dot = false;
    if (p.len && this.sel.size) { n.dot = false; n.tup = 0; }
    if (p.tup === 2 && this.score && !M.isCompound(this.here().time)) return this.say('Duplets are for time signatures like 6/8. Here, two normal notes already fill the space.');
    if (p.tup === 2 && ![240, 120].includes(n.len)) n.len = 240;
    if (p.tup === 5 && ![240, 120, 60].includes(n.len)) n.len = 120;
    if (n.len === 30) { n.dot = false; n.tup = 0; }
    if (n.tup === 3 && n.len === 1920) n.tup = 0;
    // A tuplet kind that no longer fits the chosen note falls away.
    if ((n.tup === 2 && ![240, 120].includes(n.len)) || (n.tup === 5 && ![240, 120, 60].includes(n.len))) n.tup = 0;
    if (!this.sel.size || !this.score) { Object.assign(this, n); this.emit(); return; }
    const r = M.setDuration(this.score, this.selIds, this.lengthOf(n), this.set.shift, n.tup === 2);
    if (!r) return this.say('No room. Turn on “Move later notes” to push them along.');
    this.commit(r);
  }
  scale(f: number) {
    if (!this.score) return;
    const r = M.scaleTime(this.score, this.selIds, f, this.set.shift);
    if (!r) return this.say(f < 1 ? 'Those notes are already as short as they can be, or not next to each other.' : 'No room, or the notes are not next to each other.');
    this.commit(r);
  }
  transpose(d: number) {
    if (!this.score || !this.sel.size) return;
    const s = this.score, to = (n: M.Note, e: Ev) => { const kit = M.kitOf(s, e.v); return kit ? nextPiece(kit, n.p, d) : n.p + d; };
    if (this.targets.some((e) => e.notes.some((n) => this.sel.has(M.noteKey(e.id, n.p)) && (M.kitOf(s, e.v) ? to(n, e) === pieceOf(M.kitOf(s, e.v)!, n.p).p : n.p + d < 21 || n.p + d > 108)))) return;
    this.remake(to);
  }
  /** Turn the selected notes into others, and let a single one be heard. */
  private remake(to: (n: M.Note, e: Ev) => number) {
    const r = M.mapNotes(this.score!, this.sel, ({ flip: _, str: _s, ...n }, e) => ({ ...n, p: to(n, e) }));
    this.commit(r.score, r.sel);
    if (r.sel.size === 1) this.blip(+[...r.sel][0].split(':').at(-1)!);
  }
  /** Make the selected drum hits another drum. */
  setDrum(p: number) { if (this.score && this.sel.size) this.remake((n, e) => (M.kitOf(this.score!, e.v) ? p : n.p)); }
  private blip(p: number) { this.piano.start(); this.piano.noteOn(p, 70); setTimeout(() => this.piano.noteOff(p), 350); }
  color(c?: string) {
    if (!this.score) return;
    const r = M.mapNotes(this.score, this.sel, ({ color: _, ...n }) => (c ? { ...n, color: c } : n));
    this.commit(r.score, r.sel);
  }
  respell() {
    if (!this.score) return;
    const r = M.mapNotes(this.score, this.sel, (n) => ({ ...n, flip: !n.flip }));
    this.commit(r.score, r.sel);
  }
  erase() {
    if (!this.score || !this.sel.size) return;
    const ids = this.selIds, at = Math.min(...this.score.events.filter((e) => ids.has(e.id)).map((e) => e.start));
    this.commit(M.mapNotes(this.score, this.sel, () => null).score, new Set());
    this.cursor = at; this.emit();
  }
  /** Like a text editor: delete the selection, or else whatever is just before the marker. */
  backspace() {
    if (!this.score) return;
    if (this.playing) this.halt();
    if (this.take) this.finishTake();
    const last = this.chord?.at(-1); if (last) return this.gather(last.p, last.str);
    const held = this.heldLine; if (held) return this.reline({ ...this.score, lines: this.score.lines!.filter((l) => l !== held) });
    const tag = this.heldTag; if (tag) return this.touch(M.patchEvent(this.score, tag.ev.id, { [tag.kind]: undefined }));
    if (this.graceFor) { // take back the last grace note
      const g = this.score.events.find((e) => e.id === this.graceFor!.id)?.grace;
      if (g?.notes.length) this.commit(M.patchEvent(this.score, this.graceFor.id, { grace: g.notes.length > 1 ? { ...g, notes: g.notes.slice(0, -1) } : undefined }));
      return;
    }
    if (this.sel.size) return this.erase();
    this.stepChord = null;
    const mine = this.score.events.filter((e) => this.inReach(e.v) && e.start < this.cursor);
    if (!mine.length) return this.say('Nothing before the marker to delete.');
    const end = Math.max(...mine.map(M.endOf)), start = Math.max(...mine.map((e) => e.start));
    if (end < this.cursor) return this.moveCursor(end); // step back over a gap first
    const gone = new Set(mine.filter((e) => e.start === start).map((e) => e.id));
    this.commit({ ...this.score, events: this.score.events.filter((e) => !gone.has(e.id)) }, new Set());
    this.cursor = start; this.emit();
  }
  toStaff(staff: number) {
    if (!this.score) return;
    const r = M.moveToStaff(this.score, this.sel, staff);
    if (!r) return this.say('Both voices there already have notes in the way.');
    this.commit(r.score, r.sel);
    if (staff !== this.staff.i) { this.voice = staff * 2; this.hands &&= this.staff.n > 1; this.emit(); }
  }
  /** Sort the selected notes onto the instrument's two staves by which hand would play them. */
  splitHands() {
    if (!this.score) return;
    const at = new Map<number, { notes: (Struck & { key: string })[] }>();
    for (const e of this.score.events) for (const n of e.notes) {
      const key = M.noteKey(e.id, n.p);
      if (!this.sel.has(key)) continue;
      if (!at.has(e.start)) at.set(e.start, { notes: [] });
      at.get(e.start)!.notes.push({ key, p: n.p, on: e.start / 960, off: M.endOf(e) / 960 });
    }
    const moments = [...at.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const left = leftHand(moments);
    const keys = (l: boolean) => new Set(moments.flatMap((m) => m.notes).filter((n) => left.has(n) === l).map((n) => n.key));
    const { first } = M.staffInfo(this.score, M.staffOf(this.targets[0]?.v ?? this.voice));
    const down = M.moveToStaff(this.score, keys(true), first + 1);
    const up = down && M.moveToStaff(down.score, keys(false), first);
    if (!down || !up) return this.say('Both voices there already have notes in the way.');
    if (up.score === this.score) return this.say('Those notes are already sorted between the hands.');
    this.commit(up.score, new Set([...down.sel, ...up.sel]));
  }
  toVoice(v: VoiceId) {
    if (!this.score) return;
    const r = M.moveToVoice(this.score, this.sel, v);
    if (!r) return this.say('Other notes are already in the way there.');
    this.commit(r.score, r.sel); this.voice = v; this.emit();
  }
  copy(cut = false) {
    if (!this.score) return;
    if (!this.sel.size) return this.say('Tap a note first. Press and hold another to select everything between them.');
    const evs = this.score.events.map((e) => ({ ...e, notes: e.notes.filter((n) => this.sel.has(M.noteKey(e.id, n.p))) })).filter((e) => e.notes.length);
    const first = Math.min(...evs.map((e) => e.start)), last = Math.max(...evs.map(M.endOf));
    const ids = new Set(evs.map((e) => e.id));
    this.clip = { span: last - first, evs: evs.map((e) => ({ ...e, start: e.start - first })), lines: (this.score.lines ?? []).filter((l) => ids.has(l.a) && ids.has(l.b)) };
    if (cut) this.erase(); else this.say('Copied. Tap where it should go, then Paste.');
    this.emit();
  }
  paste() {
    if (!this.score) return;
    if (!this.clip) return this.say('Nothing copied yet. Select some notes and tap Copy.');
    const ids = new Map(this.clip.evs.map((e) => [e.id, M.uid()]));
    const to = this.landing(); if (!to) return this.say('Those notes need more voices than this staff has. Paste them one voice at a time.');
    const evs = this.clip.evs.map((e) => ({ ...e, v: to.get(e.v)!, id: ids.get(e.id)!, start: e.start + this.cursor }));
    const next = M.placeEvents(this.score, evs);
    const lines = this.clip.lines.map((l) => ({ ...l, id: M.uid(), a: ids.get(l.a)!, b: ids.get(l.b)! }));
    this.commit(lines.length ? { ...next, lines: [...(next.lines ?? []), ...lines] } : next, new Set());
    this.cursor += this.clip.span; this.emit();
  }
  /** Write the selected notes once more, straight after themselves. */
  repeat() {
    if (!this.score || !this.sel.size) return;
    const old = this.clip, ids = this.selIds, from = Math.min(...this.score.events.filter((e) => ids.has(e.id)).map((e) => e.start));
    this.copy(); this.toast = ''; if (!this.clip) return;
    const hands = this.hands; this.hands = this.staff.n > 1; // each hand stays on its own staff
    this.cursor = from + this.clip.span;
    const was = new Set(this.score.events.map((e) => e.id)), plain = this.score; let wide = plain;
    while (M.measureStarts(wide)[wide.measures] < this.cursor + this.clip.span) wide = { ...wide, measures: wide.measures + 1 };
    this.score = wide; this.paste();
    if (this.undoStack[this.undoStack.length - 1] === wide) { this.undoStack[this.undoStack.length - 1] = plain; this.places.set(plain, from); } else this.score = plain;
    this.clip = old; this.hands = hands;
    this.select(new Set(this.score.events.filter((e) => !was.has(e.id)).flatMap((e) => e.notes.map((n) => M.noteKey(e.id, n.p)))));
  }
  /** Where each copied voice goes: onto the staff with the marker, or back where it came from if that is the same instrument. */
  private landing(): Map<VoiceId, VoiceId> | null {
    const all = M.layout(this.score!), from = [...new Set(this.clip!.evs.map((e) => e.v))].sort((a, b) => a - b), here = this.staff;
    const staves = [...new Set(from.map(M.staffOf))], one = staves.length === 1, same = from.every((v) => all[M.staffOf(v)]?.pi === here.pi);
    if (same && (!one || this.hands)) return new Map(from.map((v) => [v, v]));
    const base = one ? staves[0] : all[staves[0]]?.pi === all[staves[staves.length - 1]]?.pi ? all[staves[0]]?.first ?? staves[0] : staves[0];
    const top = one ? here.i : here.first, room = one ? 1 : here.n;
    // Two hands onto a violin: each line of music becomes one of its voices.
    if (staves[staves.length - 1] - base >= room) return from.length > 2 ? null : new Map(from.map((v, i) => [v, here.i * 2 + i]));
    return new Map(from.map((v) => [v, (top + M.staffOf(v) - base) * 2 + M.layerOf(v)]));
  }
  selectAll() { if (this.score) this.select(new Set(this.score.events.flatMap((e) => e.notes.map((n) => M.noteKey(e.id, n.p))))); }
  selectMeasure(m: number, staff: number) {
    if (!this.score) return;
    const st = M.measureStarts(this.score);
    this.select(new Set(this.score.events.filter((e) => M.staffOf(e.v) === staff && e.start >= st[m] && e.start < st[m + 1]).flatMap((e) => e.notes.map((n) => M.noteKey(e.id, n.p)))));
  }
  /** Everything between the current selection and here, on the same staff. */
  selectTo(id: string, p: number) {
    const s = this.score; if (!s) return;
    const target = s.events.find((e) => e.id === id)!, ids = this.selIds;
    const cur = s.events.filter((e) => ids.has(e.id));
    if (!cur.length) return this.select(new Set([M.noteKey(id, p)]));
    const a = Math.min(target.start, ...cur.map((e) => e.start)), b = Math.max(target.start, ...cur.map((e) => e.start));
    const staffs = new Set([M.staffOf(target.v), ...cur.map((e) => M.staffOf(e.v))]);
    this.select(new Set(s.events.filter((e) => e.start >= a && e.start <= b && staffs.has(M.staffOf(e.v))).flatMap((e) => e.notes.map((n) => M.noteKey(e.id, n.p)))));
  }

  // --------------------------------------------------------------- symbols ---
  openTab(tab: Tab | null) {
    if (tab && !ofMeasure(tab)) this.lastSymbols = tab;
    this.panel = tab; this.graceFor = null; this.typing = '';
    // The marker waits behind the last note, where there is nothing to name yet.
    if (tab === 'chords' && this.score && !this.sel.size && this.cursor >= Math.max(1, ...this.score.events.map(M.endOf))) this.cursor = 0;
    this.emit();
  }
  openSymbols() { this.openTab(this.panel && !ofMeasure(this.panel) ? null : this.lastSymbols); }
  /** What a symbol goes on: the selection, or else the note just before the marker. */
  get targets(): Ev[] {
    const s = this.score; if (!s) return [];
    const tag = this.heldTag; if (tag) return [tag.ev];
    if (this.sel.size) { const ids = this.selIds; return s.events.filter((e) => ids.has(e.id)); }
    const mine = s.events.filter((e) => this.inReach(e.v) && e.start < this.cursor);
    const last = Math.max(...mine.map((e) => e.start));
    return mine.filter((e) => e.start === last);
  }
  private need(): Ev[] | null {
    const t = this.targets;
    if (!t.length) { this.say('Tap the note it belongs to first.'); return null; }
    return t;
  }
  /** Change the score but keep the selection and marker where they are. */
  private touch(s: Score) { const { cursor } = this; this.commit(s); this.cursor = cursor; this.emit(); }
  /** Change something on the note a symbol goes on. One that was picked up in the music stays picked up. */
  private patch(p: Partial<Ev>) { const t = this.need(); if (!t) return; const { held } = this; this.touch(M.patchEvent(this.score!, t[0].id, p)); if (held.includes(':')) { this.held = held; this.emit(); } }
  /** Words over the music, like "gently". */
  direct(text: string) { this.patch({ text: text.trim().slice(0, M.WORDS) || undefined }); }
  /** The note the next finger goes on: the lowest of the first notes selected. */
  get fingerSpot(): { ev: Ev; n: M.Note } | null {
    const t = this.targets.filter((e) => !M.kitOf(this.score!, e.v)); if (!t.length) return null;
    const first = t.reduce((a, b) => (b.start < a.start || (b.start === a.start && b.v < a.v) ? b : a));
    return { ev: first, n: first.notes.find((n) => this.sel.has(M.noteKey(first.id, n.p))) ?? first.notes[0] };
  }
  /** Write a finger and go on to the next note, so that a run is one tap for each. The same finger again takes it away. */
  finger(f: number) {
    const at = this.fingerSpot; if (!at) { this.need(); return; }
    const off = at.n.finger === f, { score } = M.mapNotes(this.score!, new Set([M.noteKey(at.ev.id, at.n.p)]), ({ finger: _, ...n }) => (off ? n : { ...n, finger: f }));
    this.touch(score);
    const lane = this.score!.events.filter((e) => e.v === at.ev.v), up = at.ev.notes.find((n) => n.p > at.n.p), next = up ? at.ev : lane.find((e) => e.start > at.ev.start);
    this.select(new Set([off || !next ? M.noteKey(at.ev.id, at.n.p) : M.noteKey(next.id, (up ?? next.notes[0]).p)]));
  }
  shake() {
    const t = this.need(); if (!t) return;
    const r = M.toggleShake(this.score!, new Set(t.map((e) => e.id)));
    if (!r) return this.say('Select one chord, or two notes of the same length that follow each other in one measure.');
    this.touch(r); if (this.sel.size) this.select(new Set(r.events.filter((e) => t.some((x) => x.v === e.v && e.start >= x.start && e.start < M.endOf(x))).flatMap((e) => e.notes.map((n) => M.noteKey(e.id, n.p)))));
  }
  /** A change that may bring or take an 8va. The notes stay put on the page and sound in another octave, as musicians expect; the message offers it the other way around. */
  private reline(s: Score, quiet = false) {
    const r = stayPut(this.score!, s), { sel } = this; this.touch(r?.score ?? s);
    if (!r) return this.say('A piano has no keys that high or low, so those notes still sound the same and moved on the page instead.');
    if (!r.by.size) return;
    const shifted = (k: string) => { const i = k.lastIndexOf(':'), id = k.slice(0, i); return M.noteKey(id, +k.slice(i + 1) + (r.by.get(id) ?? 0)); };
    this.sel = new Set([...sel].map(shifted)); if (quiet) return this.emit();
    const far = new Set(r.by.values()), d = [...far][0], n = Math.abs(d) / 12;
    const where = far.size > 1 ? 'in another octave' : `${n === 1 ? 'an octave' : n === 2 ? 'two octaves' : `${n} octaves`} ${d > 0 ? 'higher' : 'lower'}`;
    this.say(`Those notes sound ${where} now.`, { label: 'Keep the sound, move the notes', to: this.score!, go: () => { this.touch(s); this.sel = sel; this.say('They sound the same as before, and moved on the page.'); } });
  }
  gliss() {
    const t = this.need(); if (!t) return; const a = t[0], b = this.score!.events.find((e) => e.v === a.v && e.start > a.start);
    if (M.kitOf(this.score!, a.v)) return this.say('Drums have no notes to slide between.');
    if (!b) return this.say('A glissando slides into the next note, so write that one first.');
    this.touch(M.toggleLine(this.score!, a, b, 'gliss'));
  }
  mark(k: M.Mark) { const t = this.need(); if (t) this.touch(M.toggleMark(this.score!, new Set(t.map((e) => e.id)), k)); }
  dynamic(d: M.Dyn) { this.patch({ dyn: this.targets[0]?.dyn === d ? undefined : d }); }
  aTempo() { const t = this.need(); if (t) this.touch(M.patchEvent(this.score!, t[0].id, { aTempo: t[0].aTempo ? undefined : true })); }
  line(kind: M.LineKind) {
    const t = this.need(); if (!t) return;
    if (['8va', '15ma', '8vb', '15mb'].includes(kind) && t.every((e) => M.kitOf(this.score!, e.v))) return this.say('Drums aren\'t written in octaves, so there is nothing to move.');
    const a = t[0]; let b = t.reduce((x, e) => (M.endOf(e) > M.endOf(x) ? e : x));
    if (kind === 'slur') {
      const own = t.filter((e) => e.v === a.v);
      b = own[own.length - 1];
      if (a === b) { // one note: slur on to the next
        const next = this.score!.events.find((e) => e.v === a.v && e.start > a.start);
        if (!next) return this.say('A slur needs two notes. Select from the first to the last.');
        b = next;
      }
    } else if (M.staffOf(b.v) !== M.staffOf(a.v)) b = t.filter((e) => M.staffOf(e.v) === M.staffOf(a.v)).reduce((x, e) => (M.endOf(e) > M.endOf(x) ? e : x));
    this.reline(M.toggleLine(this.score!, a, b, kind));
  }
  tie() {
    const s = this.score; if (!s) return;
    const t = this.need(); if (!t) return;
    const keys = this.sel.size ? this.sel : new Set(t.flatMap((e) => e.notes.map((n) => M.noteKey(e.id, n.p))));
    const r = M.toggleTie(s, keys, this.sel.size || this.mode !== 'step' ? undefined : { dur: this.dur, duplet: this.tup === 2 });
    if (!r) return this.say('A tie joins two of the same note. For different notes, use a slur.');
    const grew = r.events.length > s.events.length && !this.sel.size;
    this.touch(r);
    if (grew) { this.cursor = Math.max(...this.targets.map(M.endOf), ...r.events.filter((e) => !s.events.some((x) => x.id === e.id)).map(M.endOf)); this.emit(); }
  }
  /** First and last measure that a barline, repeat or ending would go on. */
  get signSpan(): [number, number] {
    const ms = this.sel.size ? this.targets.flatMap((e) => [this.here(e.start).m, this.here(M.endOf(e) - 1).m]) : [this.here().m];
    return [Math.min(...ms), Math.max(...ms)];
  }
  sign(kind: M.SignKind, n = 1) {
    const s = this.score; if (!s) return;
    const [a, b] = this.signSpan;
    this.touch(M.toggleSign(s, kind, kind === 'ending' || /^(repeatStart|segno|coda)$/.test(kind) ? a : b, b, n));
  }
  /** Where a new clef would go: over several notes, or from one note (or the marker) onward. No hands means nothing to go by. */
  get clefSpan(): { staffs: number[]; from: number; to: number | null } {
    const t = this.sel.size ? this.targets : [];
    if (!t.length) return { staffs: this.hands ? [] : [M.staffOf(this.voice)], from: this.cursor, to: null };
    const from = Math.min(...t.map((e) => e.start)), many = t.some((e) => e.start !== from);
    return { staffs: [...new Set(t.map((e) => M.staffOf(e.v)))], from, to: many ? Math.max(...t.map(M.endOf)) : null };
  }
  clef(c: M.Clef) {
    const s = this.score; if (!s) return;
    const { staffs, from, to } = this.clefSpan;
    if (!staffs.length) return this.say('Tap a note first, so Sharp knows which staff to change.');
    if (staffs.every((k) => M.kitOf(s, k * 2))) return this.say('Drums have a clef of their own, which always stays the same.');
    this.touch(staffs.reduce((x, k) => M.setClef(x, k, from, to, c), s));
  }
  hasClef(c: M.Clef) { const { staffs, from } = this.clefSpan; return !!this.score && staffs.length > 0 && staffs.every((k) => M.clefAt(this.score!, k, from) === c); }
  hasSign(kind: M.SignKind, n?: number) { const [a, b] = this.signSpan; return !!this.score?.signs?.some((x) => x.kind === kind && (x.to === undefined ? x.m >= a && x.m <= b : a <= x.to && b >= x.m && x.n === n)); }
  clearSymbols() { const t = this.need(); if (t) this.reline(M.clearSymbols(this.score!, new Set(t.map((e) => e.id)))); }

  // --------------------------------------------------- chords and lyrics ---
  /** The moment a chord symbol goes on: the first selected note, or the marker. */
  get chordSpot(): number {
    const s = this.score!, t = this.sel.size ? Math.min(...this.targets.map((e) => e.start)) : this.cursor;
    return Math.min(t, M.measureStarts(s)[s.measures] - 1);
  }
  /** How far chord symbols are shown from concert pitch: the top staff may be for a player who reads in another key. */
  private get chordShift() { return M.keyShift(M.layout(this.score!)[0], this.here(this.chordSpot).fifths); }
  get chordHere(): string { const c = this.score!.chords?.find((x) => x.t === this.chordSpot); return c ? moveChord(c.name, this.chordShift) : ''; }
  /** Names for what is played here, best guess first. */
  get chordIdeas(): string[] {
    const s = this.score!, t = this.chordSpot, h = this.here(t), beat = M.beatLen(h.time), len = M.measureLen(h.time), next = s.chords?.find((c) => c.t > t)?.t ?? Infinity;
    const reach = [beat, len / 2, len].map((x) => Math.min(t + x, h.start + len, next));
    return nameChord(notesAround(s.events.filter((e) => !M.kitOf(s, e.v)), t, reach), h.fifths).map((x) => moveChord(x, this.chordShift));
  }
  /** Returns false when it isn't a chord. Nothing at all takes the symbol away. */
  putChord(typed: string): boolean {
    const s = this.score; if (!s) return false;
    const name = typed.trim() ? parseChord(typed) : null; if (typed.trim() && !name) return false;
    if ((name ?? '') !== this.chordHere) this.touch(M.setChord(s, this.chordSpot, name && moveChord(name, -this.chordShift)));
    return true;
  }
  /** To the next or previous beat. */
  chordStep(by: 1 | -1) {
    const s = this.score!, t = this.chordSpot, st = M.measureStarts(s), h = this.here(t), beat = M.beatLen(h.time), k = (t - h.start) / beat;
    let to = by > 0 ? Math.min(h.start + (Math.floor(k) + 1) * beat, st[h.m + 1]) : h.start + (Math.ceil(k) - 1) * beat;
    if (to < h.start) { const p = this.here(Math.max(0, h.start - 1)), b = M.beatLen(p.time); to = h.m ? p.start + (Math.ceil(M.measureLen(p.time) / b) - 1) * b : 0; }
    if (to >= st[s.measures]) return;
    this.sel = new Set(); this.moveCursor(to);
  }

  verse = 0;
  /** Which words are being typed, so that a whole line of them is one step for undo. */
  private typing = '';
  /** The notes the words go under: from the first selected one on, or the whole voice. */
  get lyricSpot(): { v: VoiceId; from: number } { const t = this.sel.size ? this.targets : []; return t.length ? { v: t[0].v, from: t[0].start } : { v: this.voice, from: 0 }; }
  get lyrics(): string { const { v, from } = this.lyricSpot; return readWords(this.score!, v, from, this.verse); }
  /** Returns how many syllables found no note. */
  setLyrics(text: string): number {
    const { v, from } = this.lyricSpot, key = `${v} ${from} ${this.verse}`, { score, over } = writeWords(this.score!, v, from, this.verse, text);
    if (score.events.some((e, i) => e !== this.score!.events[i])) { if (this.typing === key) this.show(score); else { this.touch(score); this.typing = key; } }
    return over;
  }
  doneTyping() { this.typing = ''; }
  setVerse(n: number) { this.verse = n; this.typing = ''; this.emit(); }
  startGrace(slash: boolean) {
    const t = this.need(); if (!t) return;
    const e = t[0];
    if (this.graceFor?.id === e.id && this.graceFor.slash === slash) { this.graceFor = null; this.emit(); return; }
    this.graceFor = { id: e.id, slash };
    if (e.grace && e.grace.slash !== slash) this.touch(M.patchEvent(this.score!, e.id, { grace: { ...e.grace, slash } }));
    if (this.midi !== 'on' && !this.set.piano) this.change({ piano: true }); // something to play it on
    this.emit();
  }
  private addGrace(p: number) {
    const { id, slash } = this.graceFor!, e = this.score!.events.find((x) => x.id === id);
    if (!e) { this.graceFor = null; return; }
    if ((e.grace?.notes.length ?? 0) >= 8) return;
    this.touch(M.patchEvent(this.score!, id, { grace: { slash, notes: [...(e.grace?.notes ?? []), p] } }));
  }

  // --------------------------------------------------------------- playing in ---
  /** What each key held down on the keyboard is playing: a drum, or just itself. */
  private keys = new Map<number, number>();
  async connect() {
    this.piano.start();
    await connectMidi({
      on: (p, v, t) => { const q = this.kit ? fromKey(this.kit, p) : p; this.keys.set(p, q); this.noteOn(q, v, t); },
      off: (p, t) => { this.noteOff(this.keys.get(p) ?? p, t); this.keys.delete(p); },
      pedal: (d) => this.piano.pedal(d),
      status: (s, name) => {
        const was = this.midi; this.midi = s; this.midiName = name;
        if (was === 'on' && s === 'none') this.say('Keyboard unplugged.');
        this.emit();
      },
    });
  }
  setMode(m: Mode) { this.build(m === 'step' && !!this.chord); this.graceFor = null; this.stopClick(); this.finishTake(); this.stepChord = null; this.sel = new Set(); this.change({ mode: m }); }

  /** Start or stop collecting a chord key by key, for screens that can't feel every finger. */
  build(on: boolean) {
    for (const n of this.chord ?? []) this.release(n.p);
    if (on && this.mode !== 'step') this.setMode('step'); // a chord put together this way has no rhythm of its own
    this.chord = on ? [] : null; this.emit();
  }
  /** Add a key to the chord, or take it out again. */
  gather(p: number, str?: number) {
    const has = this.chord!.find((n) => n.p === p && n.str === str), gone = this.chord!.filter((n) => n === has || n.p === p || (str !== undefined && n.str === str)); // a string plays one note at a time
    this.chord = this.chord!.filter((n) => !gone.includes(n));
    for (const n of gone) this.release(n.p);
    if (!has) { if (this.playing) this.halt(); this.settle(); this.sel = new Set(); this.panel = null; this.chord.push(str === undefined ? { p } : { p, str }); this.down.add(p); this.piano.start(); this.piano.noteOn(p, 84); }
    this.emit();
  }
  writeChord() {
    const l = this.chord ?? []; if (!l.length || !this.score) return;
    for (const n of l) this.release(n.p);
    this.chord = [];
    for (const n of l) this.stepOn(n.p, n.str);
    const c = this.stepChord!; this.cursor = c.start + c.dur; this.stepChord = null;
    for (const n of l) this.blip(n.p);
    this.emit();
  }
  private release(p: number) { this.piano.noteOff(p); this.down.delete(p); }
  /** str: the string it was played on, from the on-screen fretboard. */
  noteOn(p: number, vel: number, time: number, str?: number) {
    this.piano.noteOn(p, vel);
    this.down.add(p);
    if (!this.score) { this.emit(); return; }
    if (this.playing) this.halt();
    if (this.graceFor) this.addGrace(p);
    else if (this.mode === 'step') this.stepOn(p, str);
    else if (this.mode === 'play' && (!this.set.click || this.recording)) {
      clearTimeout(this.pauseTimer);
      if (this.recording && this.take!.t0! - time > 300) { this.emit(); return; } // still counting in
      if (!this.take) { this.settle(); this.sel = new Set(); this.take = { notes: [], open: new Map(), t0: null }; }
      const n: Played = { p, on: time / 1000, off: time / 1000 + 0.1, ...(str === undefined ? {} : { str }) };
      this.take.notes.push(n); this.take.open.set(p, n);
    }
    this.emit();
  }
  noteOff(p: number, time: number) {
    this.piano.noteOff(p);
    this.down.delete(p);
    const t = this.take;
    if (t) {
      const n = t.open.get(p);
      if (n) { n.off = Math.max(n.on + 0.02, time / 1000); t.open.delete(p); }
      if (!t.open.size && t.notes.length) {
        clearTimeout(this.pauseTimer);
        this.pauseTimer = window.setTimeout(() => this.finishTake(), (this.recording ? 2 * this.barSeconds() : this.set.pause) * 1000);
      }
    }
    if (!this.down.size && this.stepChord) { this.cursor = this.stepChord.start + this.stepChord.dur; this.stepChord = null; }
    this.emit();
  }
  /** Halfway between where the two hands last were. */
  private between(right: VoiceId): number {
    const last = [right, right + 2].map((v) => this.score!.events.filter((e) => e.v === v && e.start < this.cursor && e.start > this.cursor - 7680).slice(-3).flatMap((e) => e.notes.map((n) => n.p)));
    const [r, l] = last.map((x) => x.reduce((a, b) => a + b, 0) / x.length);
    return last.every((x) => x.length) && r - l > 4 ? (r + l) / 2 : 60;
  }
  private stepOn(p: number, str?: number) {
    if (this.kit) return this.stepHit(p);
    const s = this.score!, right = this.reach[0] * 2, note: M.Note = str === undefined ? { p } : { p, str };
    const v: VoiceId = !this.hands ? this.voice : p >= this.between(right) ? right : right + 2;
    const c = this.stepChord, id = c?.ids.get(v);
    if (id) return this.show(M.addToChord(s, id, [note])); // same chord, same undo step
    const e: Ev = { id: M.uid(), v, start: c?.start ?? this.cursor, dur: c?.dur ?? this.dur, notes: [note], ...(this.tup === 2 ? { duplet: true } : {}) };
    const next = M.placeEvents(s, [e]);
    if (c) { c.ids.set(v, e.id); this.show(next); return; }
    this.commit(next, new Set());
    this.stepChord = { start: e.start, dur: e.dur, ids: new Map([[v, e.id]]) };
  }
  /** A drum joins whatever is played at that moment, and takes nothing away. */
  private stepHit(p: number) {
    const s = this.score!, c = this.stepChord, id = c?.ids.get(this.voice);
    if (id) return this.show(M.addToChord(s, id, [{ p }]));
    const r = M.layHits(s, this.voice, [{ start: this.cursor, dur: this.dur, notes: [{ p }] }]);
    this.stepChord = { start: this.cursor, dur: this.dur, ids: new Map([[this.voice, [...r.ids][0]]]) };
    this.commit(r.score, new Set());
  }
  skip() { this.moveTo(this.cursor + this.dur); }
  private moveTo(t: number) {
    const s = this.score!;
    if (t > M.measureStarts(s)[s.measures]) this.commit({ ...s, measures: s.measures + 1 });
    this.cursor = t; this.stepChord = null; this.emit();
  }

  private barSeconds() {
    const { time, bpm } = this.here();
    return (M.measureLen(time) / 480) * (60 / bpm);
  }
  here(t = this.cursor) {
    const s = this.score!, st = M.measureStarts(s), m = Math.min(M.measureAt(st, t), s.measures - 1);
    return { m, start: st[m], time: M.at(s.times, m), bpm: M.at(s.tempos, m).bpm, fifths: M.at(s.keys, m).fifths };
  }
  startClick() {
    if (!this.score) return;
    this.halt(); this.settle(); this.sel = new Set();
    this.recording = true; this.beat = -99;
    const t0 = this.piano.click(this.score, this.cursor, (n) => { this.beat = n; this.emit(); });
    this.take = { notes: [], open: new Map(), t0 };
    this.emit();
  }
  private stopClick() { if (this.recording) { this.piano.stop(); this.recording = false; } }

  /** The phrase is over: write it down. */
  finishTake() {
    clearTimeout(this.pauseTimer);
    this.stopClick();
    const t = this.take; this.take = null;
    if (!t || !t.notes.length || !this.score) { this.emit(); return; }
    const now = performance.now() / 1000;
    for (const n of t.open.values()) n.off = Math.max(n.off, now);
    const click = t.t0 !== null;
    const zero = click ? t.t0! / 1000 : t.notes[0].on;
    const played = t.notes.map((n) => ({ ...n, on: n.on - zero, off: n.off - zero }));
    if (this.kit) { // how long a drum's key was held says nothing
      const on = [...new Set(played.map((n) => n.on))].sort((a, b) => a - b), last = on.at(-1)!;
      for (const n of played) n.off = on.find((x) => x > n.on + 0.05) ?? n.on + Math.min(1, Math.max(0.1, last - (on.findLast((x) => x < last - 0.05) ?? last - 0.4)));
    }
    const { bpm } = this.here();
    const learned = click ? null : this.learned;
    const base = this.score;
    const r: Review = { base, played, guess: null!, at: this.cursor, voice: this.hands ? this.reach[0] * 2 : this.voice, hands: this.hands, click, bpm: learned?.bpm ?? bpm, sure: learned?.sure ?? 0.5, ids: new Set() };
    this.commit(this.guess(r), new Set());
    this.review = r; this.cursor = r.at + r.guess.length; this.emit();
  }
  private guess(r: Review): Score {
    const st = M.measureStarts(r.base), m = Math.min(M.measureAt(st, r.at), r.base.measures - 1), time = M.at(r.base.times, m);
    r.guess = quantize(r.played, {
      num: time.num, den: time.den, startPos: r.at - st[m], bpm: r.bpm, sure: r.sure,
      finest: this.set.finest, triplets: this.set.triplets, click: r.click, length: r.length, hands: r.hands,
    });
    if (M.kitOf(r.base, r.voice)) { // hits join the beat that is already there, so it can be built up a drum at a time
      const slots = new Map<number, M.Note[]>();
      for (const x of r.guess.slots) slots.set(r.at + x.start, [...(slots.get(r.at + x.start) ?? []), ...x.notes.map((n) => ({ p: n.p }))]);
      const l = M.layHits(r.base, r.voice, [...slots].map(([start, notes]) => ({ start, notes })));
      r.ids = l.ids;
      // Go on where the beat would have: as long after the last hit as that came after the one before, but not into the next measure.
      const last = Math.max(...slots.keys()), ends = M.measureStarts(l.score), bar = ends[M.measureAt(ends, last) + 1];
      r.guess.length = Math.max(...l.score.events.filter((e) => l.ids.has(e.id)).map(M.endOf), Math.min(r.at + r.guess.length, bar)) - r.at;
      return l.score;
    }
    const evs = toEvents(r.guess, r.at, { voice: r.voice, splitHeld: this.set.splitHeld, splitHands: r.hands, beat: M.beatLen(time), pos: r.at - st[m] });
    r.ids = new Set(evs.map((e) => e.id));
    return M.placeEvents(r.base, evs);
  }
  /** Think again about the last phrase with a hint from the player. */
  again(hint: { factor?: number; bars?: number; hand?: number | 'both'; set?: Partial<Settings> }) {
    const r = this.review; if (!r) return;
    if (hint.set) this.change(hint.set);
    if (hint.hand !== undefined) { // and send the next phrase to the same place
      r.hands = this.hands = hint.hand === 'both';
      const info = M.staffInfo(r.base, M.staffOf(r.voice));
      r.voice = this.voice = hint.hand === 'both' ? info.first * 2 : hint.hand * 2 + M.layerOf(r.voice);
    }
    if (hint.factor) { r.bpm = r.guess.bpm * hint.factor; r.sure = 0.1; r.length = undefined; r.click = false; }
    if (hint.bars) {
      const { time } = this.here(r.at);
      r.length = hint.bars * M.measureLen(time);
      const last = Math.max(...r.played.map((n) => n.off)), first = Math.min(...r.played.map((n) => n.on));
      r.bpm = (r.length / 480) * (60 / (last - first)); r.sure = 0.16; r.click = false;
    }
    const s = this.guess(r);
    this.cursor = r.at + r.guess.length;
    this.show(s);
  }
  accept() { this.settle(); this.emit(); }
  /** Moving on means the guess was right: remember the speed for next time. */
  private settle() {
    if (this.review && !this.review.click && this.review.played.length > 2) this.learned = { bpm: this.review.guess.bpm, sure: 0.25 };
    this.review = null;
  }

  // --------------------------------------------------------------- playback ---
  togglePlay(restart = false) {
    if (!this.score) return;
    if (this.playing && !restart) return this.halt();
    this.finishTake();
    const end = Math.max(0, ...this.score.events.map(M.endOf));
    let from = this.cursor;
    if (this.sel.size) { const ids = this.selIds; from = Math.min(...this.score.events.filter((e) => ids.has(e.id)).map((e) => e.start)); }
    else if (this.review) from = this.review.at;
    if (from >= end) from = 0;
    if (!end) return this.say('Nothing to play yet.');
    this.playing = true; this.watch.pause();
    this.piano.play(this.score, from, this.speed, (t) => { this.playhead = t; for (const f of this.frames) f(); }, () => this.ended());
    this.emit();
  }
  frames = new Set<() => void>();
  halt() {
    if (this.recording) { this.finishTake(); return; }
    if (this.playing) { this.playing = false; this.playhead = null; this.piano.stop(); this.emit(); }
  }

  // --------------------------------------------------------------- measures ---
  measure(op: 'insert' | 'delete' | 'append', m: number, count = 1) {
    const s = this.score; if (!s) return;
    if (op === 'append') return this.commit({ ...s, measures: s.measures + count });
    const n = op === 'insert' ? M.insertMeasure(s, m) : M.deleteMeasure(s, m);
    this.commit(n, new Set());
    this.cursor = M.measureStarts(n)[Math.min(m, n.measures - 1)]; this.emit();
  }
  tempo(m: number, bpm: number) { if (this.score) { this.commit(M.setTempo(this.score, m, bpm)); this.learned = null; } }
  key(m: number, f: number) { if (this.score) this.commit(M.setKey(this.score, m, f)); }
  /** Move the whole piece so that this measure ends up in key f. */
  moveKey(m: number, f: number, up: boolean) {
    const s = this.score; if (!s) return;
    const from = M.at(s.keys, m).fifths, next = toKey(s, from, f, up), by = Math.abs(halfSteps(from, f, up)); if (next === s) return;
    if (!next) return this.say(`Some notes would go off the end of the keyboard. Try moving ${up ? 'down' : 'up'} instead.`);
    this.sel = new Set(); this.touch(next); this.say(by ? `The whole piece moved ${up ? 'up' : 'down'} ${by} half step${by === 1 ? '' : 's'}.` : 'Same notes, written in the other key.');
  }
  section(m: number, name: string) { if (this.score && (M.sections(this.score).find((x) => x.m === m)?.name ?? '') !== name.trim()) this.touch(M.setSection(this.score, m, name)); }
  /** Put the marker at the start of a measure. */
  goTo(m: number) { this.sel = new Set(); this.moveCursor(M.measureStarts(this.score!)[m]); }

  // ------------------------------------------------- matching the video ---
  /** Where the marker or the selection is. */
  get spot(): number { return this.sel.size ? Math.min(...this.targets.map((e) => e.start)) : this.cursor; }
  private get pins() { const s = this.score!; return (s.video?.pins ?? []).filter((p) => p.m < s.measures); }
  private get inSeconds() { const s = this.score!, st = M.measureStarts(s); return (m: number) => M.tickToSec(s, st[m]); }
  /** Remember that this measure starts at this moment of the video. */
  lineUp(m: number, t: number) { const v = this.score?.video; if (v) this.setVideo(pin(v, m, Math.max(0, t))); }
  /** The moment in the video that belongs to a spot in the score, once they are lined up. */
  inVideo(tick: number): number | null { return matched(this.pins, M.tickToSec(this.score!, tick), this.inSeconds); }
  /** Where the video is in the score, while it plays. */
  get follow(): number | null {
    const s = this.score; if (!s || !this.watch.playing || this.watch.video?.id !== s.video?.id) return null;
    const sec = heardAt(this.pins, this.watch.time, this.inSeconds), end = M.measureStarts(s)[s.measures];
    return sec === null || sec < 0 || sec >= M.tickToSec(s, end) ? null : M.secToTick(s, sec);
  }
  /** The page keeps up with the video. Only when it was started from a spot in the score: otherwise someone may be writing elsewhere. */
  trail = false;
  /** Hear the same spot in the video or in the score. Again stops it. */
  hear(video: boolean) {
    if (!video) return this.togglePlay();
    if (this.watch.playing && this.trail) return this.watch.pause();
    const t = this.inVideo(this.spot); if (t !== null) this.playVideo(t);
  }
  playVideo(t: number) { if (this.playing) this.halt(); this.trail = true; this.watch.seek(t); this.watch.play(); }
  time(m: number, num: number, den: number) {
    if (!this.score) return;
    const s = M.setTime(this.score, m, num, den);
    // On a beat this measure no longer has, the marker would slip into the next one, and so would the next change.
    if (this.cursor >= M.measureStarts(s)[m + 1]) this.cursor = M.measureStarts(s)[m];
    this.commit(s);
  }
  toggleRests() { if (this.score) this.commit({ ...this.score, showAllRests: !this.score.showAllRests }); }
}
export const store = new Store();
