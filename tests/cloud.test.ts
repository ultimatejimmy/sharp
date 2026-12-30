import { describe, expect, it } from 'vitest';
import { Cloud, type Host, pack, type Remote, Said, unpack } from '../src/cloud';

type Doc = { text: string; tags?: string[]; updated?: number };
/** The same rules as server/src/index.ts, without a database. */
class Server {
  seq = 0; items = new Map<string, Remote>(); down = false;
  api = async (path: string, body?: unknown): Promise<unknown> => {
    await null; if (this.down) throw new Said(0, 'No connection right now.');
    if (path === 'me') return { email: 'a@b.c' };
    if (!body) { const since = +path.split('=')[1], l = [...this.items.values()].filter((x) => x.rev > since).sort((a, b) => a.rev - b.rev).slice(0, 3); return { items: l.map((x) => ({ ...x })), more: l.length === 3 }; }
    return { items: (body as { items: { id: string; base: number; data: string | null; title: string; at: number }[] }).items.map((x) => { this.seq++; const now = this.items.get(x.id); if (now && now.rev !== x.base) return { id: x.id, now: { ...now } }; this.items.set(x.id, { ...x, rev: this.seq }); return { id: x.id, rev: this.seq }; }) };
  };
}
class Device implements Host {
  docs = new Map<string, Doc>(); mem = new Map<string, string>(); held = new Set<string>(); n = 0; cloud: Cloud;
  constructor(readonly name: string, readonly server: Server) {
    this.cloud = new Cloud(this, server.api, () => {}, { getItem: (k) => this.mem.get(k) ?? null, setItem: (k, v) => void this.mem.set(k, v), removeItem: (k) => void this.mem.delete(k) });
    this.cloud.soon = () => {};
  }
  ids() { return [...this.docs.keys()]; }
  get(id: string) { const d = this.docs.get(id); return d ? { data: d, title: d.text, at: 1 } : null; }
  put(id: string, d: unknown) { if (this.held.has(id)) return 'later' as const; this.docs.set(id, d as Doc); return true; }
  drop(id: string) { if (this.held.has(id)) return 'later' as const; this.docs.delete(id); return true; }
  join(id: string, t: unknown) { const a = this.docs.get(id)!, b = t as Doc; return a.text === b.text ? { ...b, tags: [...new Set([...(b.tags ?? []), ...(a.tags ?? [])])] } : null; }
  fork(id: string) { const to = `${id}+${this.name}${this.n++}`; this.docs.set(to, this.docs.get(id)!); this.cloud.touch(to); }
  set(id: string, text: string, tags?: string[]) { this.docs.set(id, { text, ...(tags ? { tags } : {}), updated: Math.random() }); this.cloud.touch(id); }
  del(id: string) { this.docs.delete(id); this.cloud.touch(id); }
  texts() { return Object.fromEntries([...this.docs].map(([k, v]) => [k, v.text]).sort()); }
}
const pair = async () => { const s = new Server(), a = new Device('a', s), b = new Device('b', s); await a.cloud.start(); await b.cloud.start(); return { s, a, b }; };

describe('syncing', () => {
  it('packs and unpacks', async () => { const x = { a: ['é', 1, null], long: 'xyz'.repeat(9000) }, p = await pack(x); expect(p.length).toBeLessThan(400); expect(await unpack(p)).toEqual(x); });
  it('passes on new, changed and deleted scores', async () => {
    const { a, b } = await pair(); for (let i = 0; i < 9; i++) a.set('s' + i, 'one'); await a.cloud.sync(); await b.cloud.sync(); expect(b.texts()).toEqual(a.texts());
    b.set('s1', 'two'); b.del('s2'); await b.cloud.sync(); await a.cloud.sync(); expect(a.docs.get('s1')!.text).toBe('two'); expect(a.docs.has('s2')).toBe(false); expect(a.cloud.waiting + b.cloud.waiting).toBe(0);
  });
  it('adds what is already on a device when it first signs in', async () => {
    const { s, a } = await pair(); a.set('x', 'mine'); await a.cloud.sync();
    const c = new Device('c', s); c.docs.set('y', { text: 'theirs' }); c.docs.set('x', { text: 'mine' }); await c.cloud.start(); await a.cloud.sync();
    expect(a.texts()).toEqual({ x: 'mine', y: 'theirs' }); expect(c.texts()).toEqual(a.texts());
  });
  it('keeps both when a score was changed on two devices', async () => {
    const { a, b } = await pair(); a.set('x', '0'); await a.cloud.sync(); await b.cloud.sync(); a.set('x', 'A'); b.set('x', 'B'); await a.cloud.sync(); await b.cloud.sync(); await a.cloud.sync();
    expect(a.texts()).toEqual({ x: 'A', 'x+b0': 'B' }); expect(b.texts()).toEqual(a.texts());
  });
  it('loses nothing when the app closes before what came in is saved', async () => {
    const { s, a, b } = await pair(); a.set('x', '0'); a.set('y', '0'); await a.cloud.sync(); await b.cloud.sync(); a.set('x', 'A'); a.set('y', 'new'); b.set('x', 'B'); await a.cloud.sync();
    const disk = new Map(b.docs); (b as Host).saved = () => new Promise(() => {}); void b.cloud.sync(); await new Promise((r) => setTimeout(r, 50)); expect(b.docs.size).toBe(3); // both are in memory, nothing on the disk yet
    const again = new Device('c', s); again.docs = disk; again.mem = new Map(b.mem); await again.cloud.start(); await a.cloud.sync();
    expect(Object.values(again.texts()).sort()).toEqual(['A', 'B', 'new']); expect(a.texts()).toEqual(again.texts());
  });
  it('an answer that comes late does not undo what happened since', async () => {
    const s = new Server(), slow: ((x: unknown) => void)[] = [], c = new Cloud(new Device('d', s), async (p, b) => (p === 'me' ? new Promise((ok) => slow.push(ok)) : s.api(p, b)), () => {}, { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    const key = { id: 'k', name: 'Android', created: 1 }, before = { email: 'a@b.c', passkeys: [key], devices: 1 }; await c.welcome(before);
    const late = c.refresh(); c.me = { ...before, passkeys: [] }; slow[0](before); await late; expect(c.me.passkeys).toEqual([]);
    const next = c.refresh(); slow[1]({ ...before, devices: 2 }); await next; expect(c.me.devices).toBe(2);
  });
  it('sends a change made while something was being saved', async () => {
    const { a, b } = await pair(); a.set('x', '0'); await a.cloud.sync(); await b.cloud.sync(); a.set('x', 'A'); await a.cloud.sync();
    let once = true; (b as Host).saved = async () => { if (once) { once = false; b.set('x', 'A and more'); } }; await b.cloud.sync(); await b.cloud.sync(); await a.cloud.sync(); expect(a.texts()).toEqual({ x: 'A and more' }); expect(b.texts()).toEqual(a.texts());
  });
  it('joins changes that only touch tags', async () => {
    const { a, b } = await pair(); a.set('x', '0'); await a.cloud.sync(); await b.cloud.sync(); a.set('x', '0', ['p']); b.set('x', '0', ['q']); await a.cloud.sync(); await b.cloud.sync(); await a.cloud.sync();
    expect(a.docs.get('x')!.tags!.sort()).toEqual(['p', 'q']); expect(a.ids()).toEqual(['x']); expect(b.docs.get('x')!.tags!.sort()).toEqual(['p', 'q']);
  });
  it('never lets a delete win over a change', async () => {
    const { a, b } = await pair(); a.set('x', '0'); a.set('y', '0'); await a.cloud.sync(); await b.cloud.sync(); a.del('x'); b.set('x', 'B'); a.set('y', 'A'); b.del('y'); await a.cloud.sync(); await b.cloud.sync(); await a.cloud.sync();
    expect(a.texts()).toEqual({ x: 'B', y: 'A' }); expect(b.texts()).toEqual(a.texts());
  });
  it('gets scores back that the browser lost, instead of deleting them everywhere', async () => { const { a, b } = await pair(); a.set('x', '0'); a.set('y', '0'); await a.cloud.sync(); a.docs.clear(); await a.cloud.sync(); await b.cloud.sync(); expect(a.texts()).toEqual({ x: '0', y: '0' }); expect(b.texts()).toEqual(a.texts()); });
  it('leaves a score alone while it is being played, and brings the change afterwards', async () => { const { a, b } = await pair(); a.set('x', '0'); await a.cloud.sync(); await b.cloud.sync(); b.held.add('x'); a.set('x', '1'); a.set('z', 'z'); await a.cloud.sync(); await b.cloud.sync(); expect(b.texts()).toEqual({ x: '0', z: 'z' }); b.held.clear(); await b.cloud.sync(); expect(b.texts()).toEqual({ x: '1', z: 'z' }); });
  it('loses nothing and ends up the same, whatever happens in whatever order', async () => {
    let seed = 7; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    for (let run = 0; run < 60; run++) {
      const s = new Server(), all = ['a', 'b', 'c'].map((n) => new Device(n, s)); for (const d of all) await d.cloud.start(); let k = 0;
      const last = new Map<string, string>();
      for (let i = 0; i < 40; i++) {
        const d = all[rnd(3)], id = 's' + rnd(5), what = rnd(10); s.down = rnd(6) === 0;
        if (what < 4) { const t = `${d.name}${k++}`; d.set(id, t); last.set(`${d.name}:${id}`, t); } else if (what === 4 && d.docs.has(id)) { d.del(id); last.delete(`${d.name}:${id}`); }
        else if (what === 5) { const w = d.cloud.sync(), t = `${d.name}${k++}`; await null; d.set(id, t); last.set(`${d.name}:${id}`, t); await w; } else await d.cloud.sync();
      }
      s.down = false; for (let i = 0; i < 4; i++) for (const d of all) await d.cloud.sync();
      expect(all[1].texts()).toEqual(all[0].texts()); expect(all[2].texts()).toEqual(all[0].texts()); expect(all.map((d) => d.cloud.waiting)).toEqual([0, 0, 0]); expect(all.map((d) => d.cloud.trouble)).toEqual(['', '', '']);
    }
  });
});
