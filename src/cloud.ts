// Keeps this device and the account the same. The device is always complete by itself; this only passes changes along.
export interface Thing { data: unknown; title: string; at: number }
/** What syncing needs from the app. Ids that start with "list:" are playlists. */
export interface Host {
  ids(): string[];
  get(id: string): Thing | null;
  /** Take in what came from another device. False: it could not be used. 'later': it is being worked on right now. */
  put(id: string, data: unknown, now?: boolean): boolean | 'later';
  drop(id: string): boolean | 'later';
  /** Changed here and elsewhere: joined into one if that loses nothing, otherwise null. */
  join(id: string, theirs: unknown): unknown | null;
  /** Move this device's version to a new name, so both can stay. */
  fork(id: string): void;
  /** Done once everything given to it so far is safely on the device. */
  saved?(): Promise<unknown>;
}
export interface Remote { id: string; rev: number; data: string | null; title: string; at: number }
export interface Account { email: string; passkeys: { id: string; name: string; created: number }[]; devices: number; videos?: boolean; reports?: boolean }
/** A video from a search. */
export interface Found { id: string; title: string; channel: string; seconds: number }
export interface OldVersion { id: string; rev: number; title: string; at: number; kept: number }
interface State { email: string; seq: number; revs: Record<string, number>; dirty: Record<string, number>; synced?: number }
type Fetch = (path: string, body?: unknown) => Promise<unknown>;

/** The server said no, with a reason worth showing. */
export class Said extends Error { constructor(readonly status: number, message: string) { super(message); } }
export const call: Fetch = async (path, body) => {
  let r: Response;
  try { r = await fetch('/api/' + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Said(0, 'No connection right now.'); }
  const got = await r.json().catch(() => null) as { error?: string } | null;
  if (!r.ok || !got) throw new Said(r.status, got?.error ?? 'The server didn’t answer. Try again in a moment.');
  return got;
};

const pipe = async (b: Uint8Array | string, s: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(s)).arrayBuffer());
export async function pack(x: unknown): Promise<string> {
  const b = await pipe(JSON.stringify(x), new CompressionStream('gzip')); let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}
export async function unpack(s: string): Promise<unknown> { return JSON.parse(new TextDecoder().decode(await pipe(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), new DecompressionStream('gzip')))); }
/** The same whatever order things were written in, and not minding when they were saved. */
export const plain = (x: unknown): string => JSON.stringify(x, (k, v) => (k === 'updated' ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

const KEY = 'sharp-sync';
export class Cloud {
  me: Account | null = null;
  /** Can problems be reported from here? The server says so to everyone, but only takes them from people who are signed in. */
  reports = false;
  /** What went wrong the last time, if it did. */
  trouble = '';
  busy = false;
  private again = false; private timer = 0; private stamp = Date.now();
  constructor(private host: Host, private api: Fetch = call, private changed: () => void = () => {}, private store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage) {}

  // Read fresh every time: another tab may have been syncing too.
  private read(): State | null { try { const s = JSON.parse(this.store.getItem(KEY) ?? 'null'); return s && typeof s.email === 'string' ? s : null; } catch { return null; } }
  private edit(f: (s: State) => void) { const s = this.read(); if (s) { f(s); try { this.store.setItem(KEY, JSON.stringify(s)); } catch { /* full: it is found again later */ } } }
  get waiting() { return Object.keys(this.read()?.dirty ?? {}).length; }
  get synced() { return this.read()?.synced ?? 0; }
  /** The account has a copy of this, so older versions of it can be brought back. */
  knows(id: string) { return !!this.me && !!this.read()?.revs[id]; }
  get lastEmail() { return this.read()?.email ?? ''; }

  /** Something was changed or deleted here. */
  touch(...ids: string[]) {
    if (!this.read()) return;
    this.edit((s) => { for (const id of ids) s.dirty[id] = ++this.stamp; });
    if (this.me) this.soon(4000);
  }
  soon(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.sync(), ms) as unknown as number; }

  async start() { try { await this.welcome(await this.api('me') as Account); } catch (e) { this.trouble = (e as Error).message; this.changed(); } }
  /** Signed in, or found to be. A different account than last time starts from nothing, so everything here is added to it. */
  async welcome(a: Account | { email: null; reports?: boolean }) {
    if (a.reports !== undefined) this.reports = a.reports;
    this.me = a.email ? { ...a, passkeys: (a as Account).passkeys ?? [], devices: (a as Account).devices ?? 1 } : null; this.trouble = '';
    if (this.me && this.read()?.email !== this.me.email) {
      const s: State = { email: this.me.email, seq: 0, revs: {}, dirty: Object.fromEntries(this.host.ids().map((id) => [id, ++this.stamp])) };
      this.store.setItem(KEY, JSON.stringify(s));
    }
    this.changed(); if (this.me) await this.sync();
  }
  /** An answer that was overtaken by something newer, like a passkey being removed, is dropped. */
  async refresh() { const had = this.me; if (had) { const a = await this.api('me') as Account; if (this.me !== had) return; this.me = a.email ? a : null; this.reports = !!a.reports; this.changed(); } }
  async leave(forget: boolean) { clearTimeout(this.timer); await this.api('leave', {}); this.me = null; if (forget) this.store.removeItem(KEY); this.changed(); }
  forget() { this.me = null; clearTimeout(this.timer); this.store.removeItem(KEY); this.changed(); }

  async sync(): Promise<void> {
    if (!this.me) return;
    if (this.busy) { this.again = true; return; }
    clearTimeout(this.timer); this.busy = true; this.again = false; this.changed();
    try {
      const go = async () => { await this.pull(); await this.push(); };
      const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
      if (locks) await locks.request('sharp-sync', go); else await go();
      this.edit((s) => { s.synced = Date.now(); }); this.trouble = '';
    } catch (e) {
      this.trouble = e instanceof Said ? e.message : 'Syncing stopped. It will try again.';
      if (e instanceof Said && e.status === 401) this.me = null; else { if (!(e instanceof Said)) console.warn(e); this.soon(60000); }
    }
    this.busy = false; this.changed();
    if (this.again) this.soon(500);
  }

  private async pull() {
    // Storage that lost some of its scores gets them back.
    const here = new Set(this.host.ids());
    this.edit((s) => { const lost = Object.keys(s.revs).filter((id) => !here.has(id) && !s.dirty[id]); if (lost.length) { s.seq = 0; for (const id of lost) delete s.revs[id]; } });
    let at = this.read()!.seq, hold = Infinity;
    for (let more = true; more;) {
      const r = await this.api('sync?since=' + at) as { items: Remote[]; more: boolean }; more = r.more;
      for (const x of r.items) { if (!(await this.take(x))) hold = Math.min(hold, x.rev - 1); at = x.rev; }
      const to = Math.min(at, hold); this.edit((s) => { s.seq = Math.max(s.seq, to); });
    }
  }
  /** This device and the account agree on x. Noted only once what came in is really saved: if the app closed in between, it would believe it had something it lost. */
  private async settle(x: Remote, dirty: boolean) {
    const was = this.read()!.dirty[x.id]; await this.host.saved?.();
    this.edit((s) => { if (x.data === null) delete s.revs[x.id]; else s.revs[x.id] = x.rev; if (!dirty && s.dirty[x.id] === was) delete s.dirty[x.id]; }); // changed again while saving: still to be sent
  }
  /** One thing as it is in the account now. False: ask again later. */
  private async take(x: Remote): Promise<boolean> {
    if (this.read()!.revs[x.id] === x.rev) return true;
    let theirs: unknown = null;
    if (x.data !== null) try { theirs = await unpack(x.data); } catch { return true; }
    const s = this.read()!; // no waiting until it is settled, so nothing changes in between
    const mine = this.host.get(x.id);
    if (!s.dirty[x.id]) {
      const done = theirs === null ? !mine || this.host.drop(x.id) : this.host.put(x.id, theirs);
      if (done === 'later') return false;
      if (done) await this.settle(x, false);
      return true;
    }
    if (theirs === null) { // deleted there: what was changed here is worth more
      this.edit((q) => { if (mine) q.revs[x.id] = x.rev; else { delete q.revs[x.id]; delete q.dirty[x.id]; } }); return true;
    }
    if (!mine) { if (this.host.put(x.id, theirs)) await this.settle(x, false); return true; } // deleted here, changed there: likewise
    if (plain(mine.data) === plain(theirs)) { await this.settle(x, false); return true; }
    const both = this.host.join(x.id, theirs);
    if (both !== null) { this.host.put(x.id, both, true); await this.settle(x, true); return true; }
    this.host.fork(x.id); this.host.put(x.id, theirs, true); await this.settle(x, false);
    return true;
  }
  private async push() {
    for (let round = 0; round < 4; round++) {
      const s = this.read()!, ids = Object.keys(s.dirty); if (!ids.length) return;
      const full: string[] = [];
      for (let i = 0; i < ids.length;) {
        const batch: { id: string; base: number; data: string | null; title: string; at: number }[] = [], sent: Record<string, number> = {}; let size = 0;
        while (i < ids.length && batch.length < 8 && size < 1_500_000) {
          const id = ids[i++], now = this.read()!; if (!now.dirty[id]) continue;
          const t = this.host.get(id); sent[id] = now.dirty[id];
          if (!t && !now.revs[id]) { this.edit((q) => { delete q.dirty[id]; }); continue; } // came and went before anyone knew
          const data = t && await pack(t.data); size += data?.length ?? 0;
          batch.push({ id, base: now.revs[id] ?? 0, data, title: t?.title ?? '', at: t?.at ?? Date.now() });
        }
        if (!batch.length) continue;
        const r = await this.api('sync', { items: batch }) as { items: { id: string; rev?: number; now?: Remote; no?: string }[] };
        for (const x of r.items) {
          if (x.no) { full.push(x.id); continue; }
          if (x.now) { await this.take(x.now); continue; }
          this.edit((q) => {
            if (batch.find((b) => b.id === x.id)!.data === null) delete q.revs[x.id]; else q.revs[x.id] = x.rev!;
            if (q.dirty[x.id] === sent[x.id]) delete q.dirty[x.id];
            if (x.rev === q.seq + 1) q.seq = x.rev;
          });
        }
      }
      if (full.length) throw new Said(507, `${full.length === 1 ? 'One score is' : `${full.length} scores are`} too big for the account, so ${full.length === 1 ? 'it stays' : 'they stay'} on this device only.`);
    }
  }

  // ------------------------------------------------------- older versions ---
  async versions(id?: string): Promise<OldVersion[]> { return ((await this.api(id === undefined ? 'past' : 'past?id=' + encodeURIComponent(id))) as { versions: OldVersion[] }).versions; }
  async version(v: OldVersion): Promise<unknown> { return unpack(((await this.api(`version?id=${encodeURIComponent(v.id)}&rev=${v.rev}`)) as { data: string }).data); }
}
