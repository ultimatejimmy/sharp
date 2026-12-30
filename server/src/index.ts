// Accounts, syncing and older versions for Sharp Composer. The app itself is served as plain files.
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON } from '@simplewebauthn/server';

interface Env { DB: D1Database; ASSETS: Fetcher; MAIL_FROM: string; BREVO_API_KEY?: string; INVITED?: string; DEV_MODE?: string; YOUTUBE_API_KEY?: string; YOUTUBE_API?: string; GITHUB_TOKEN?: string; REPORTS_REPO?: string; GITHUB_API?: string }
interface User { id: string; email: string }

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const KEEP = 30 * DAY, SESSION = 180 * DAY, CODE = 15 * MINUTE;
const MOST = { items: 3000, bytes: 100_000_000, item: 1_500_000, body: 5_000_000 };
const COOKIE = '__Host-sharp';

const TABLES = [
  'CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, seq INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user TEXT NOT NULL, seen INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS session_user ON sessions(user)',
  'CREATE TABLE IF NOT EXISTS tickets(hash TEXT PRIMARY KEY, kind TEXT NOT NULL, about TEXT NOT NULL, secret TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, ends INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS passkeys(id TEXT PRIMARY KEY, user TEXT NOT NULL, key BLOB NOT NULL, counter INTEGER NOT NULL, transports TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS passkey_user ON passkeys(user)',
  'CREATE TABLE IF NOT EXISTS items(user TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, data TEXT, title TEXT NOT NULL, at INTEGER NOT NULL, bytes INTEGER NOT NULL, saved INTEGER NOT NULL, PRIMARY KEY(user, id))',
  'CREATE INDEX IF NOT EXISTS item_rev ON items(user, rev)',
  'CREATE TABLE IF NOT EXISTS versions(user TEXT NOT NULL, id TEXT NOT NULL, rev INTEGER NOT NULL, data TEXT NOT NULL, title TEXT NOT NULL, at INTEGER NOT NULL, kept INTEGER NOT NULL, PRIMARY KEY(user, id, rev))',
  'CREATE INDEX IF NOT EXISTS version_kept ON versions(kept)',
  'CREATE TABLE IF NOT EXISTS searches(key TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY, n INTEGER NOT NULL, ends INTEGER NOT NULL)',
];
let ready: Promise<unknown> | null = null;
const tables = (env: Env) => (ready ??= env.DB.batch(TABLES.map((t) => env.DB.prepare(t))).catch((e) => { ready = null; throw e; }));

/** Something to tell the person. */
class Refusal extends Error { constructor(readonly status: number, readonly say: string) { super(say); } }
const json = (x: unknown, headers: Record<string, string> = {}, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
const hash = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const secret = () => hex(crypto.getRandomValues(new Uint8Array(32)));
/** Six digits, every one equally likely. */
function digits(): string { const a = new Uint32Array(1); do crypto.getRandomValues(a); while (a[0] >= 4_294_000_000); return String(a[0] % 1_000_000).padStart(6, '0'); }

/** Counts one more, and refuses when there have been too many in this stretch of time. */
async function limit(env: Env, key: string, most: number, span: number, say = 'Too many tries. Wait a while and try again.') {
  const now = Date.now(), k = `${key}:${Math.floor(now / span)}`;
  const r = await env.DB.prepare('INSERT INTO limits(key, n, ends) VALUES(?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n').bind(await hash(k), now + span).first<{ n: number }>();
  if (r!.n > most) throw new Refusal(429, say);
}

async function mail(env: Env, to: string, subject: string, text: string) {
  if (!env.BREVO_API_KEY) {
    if (env.DEV_MODE !== 'true') throw new Refusal(503, 'Email is not set up yet.');
    console.log(`[email] ${JSON.stringify({ to, subject })}`); return;
  }
  const [, name, email] = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(env.MAIL_FROM)!;
  const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ sender: { name, email }, to: [{ email: to }], subject, textContent: text }) });
  if (!r.ok) { console.log(`Email failed: ${r.status} ${(await r.text()).slice(0, 300)}`); throw new Refusal(502, 'The email could not be sent. Try again in a few minutes.'); }
}

// ------------------------------------------------------------ signing in ---
async function ticket(env: Env, kind: string, about: string, hidden: string, span: number): Promise<string> {
  const t = secret();
  await env.DB.prepare('INSERT INTO tickets(hash, kind, about, secret, ends) VALUES(?, ?, ?, ?, ?)').bind(await hash(t), kind, about, hidden, Date.now() + span).run();
  return t;
}
/** Uses up one try of a ticket, or the ticket itself. */
async function redeem(env: Env, kind: string, t: unknown, tries: number): Promise<{ hash: string; about: string; secret: string }> {
  const r = typeof t === 'string' && (await env.DB.prepare('UPDATE tickets SET tries = tries + 1 WHERE hash = ? AND kind = ? AND ends > ? AND tries < ? RETURNING hash, about, secret').bind(await hash(t), kind, Date.now(), tries).first<{ hash: string; about: string; secret: string }>());
  if (!r) throw new Refusal(410, kind === 'code' ? 'That code no longer works. Ask for a new one.' : 'That took too long. Try again.');
  return r;
}
const spend = (env: Env, h: string) => env.DB.prepare('DELETE FROM tickets WHERE hash = ? RETURNING hash').bind(h).first();

const cookie = (value: string, age: number) => ({ 'set-cookie': `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}` });
async function begin(env: Env, user: User, more = {}) {
  const t = secret(); await env.DB.prepare('INSERT INTO sessions(hash, user, seen) VALUES(?, ?, ?)').bind(await hash(t), user.id, Date.now()).run();
  return json({ email: user.email, ...more }, cookie(t, SESSION / 1000));
}
interface Who { user: User; session: string; renew?: Record<string, string> }
async function who(env: Env, req: Request): Promise<Who | null> {
  const t = req.headers.get('cookie')?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})(?:;|$)`))?.[1]; if (!t) return null;
  const h = await hash(t), now = Date.now();
  const r = await env.DB.prepare('SELECT u.id, u.email, s.seen FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ? AND s.seen > ?').bind(h, now - SESSION).first<User & { seen: number }>();
  if (!r) return null;
  const old = r.seen < now - DAY; if (old) await env.DB.prepare('UPDATE sessions SET seen = ? WHERE hash = ?').bind(now, h).run();
  return { user: { id: r.id, email: r.email }, session: h, ...(old ? { renew: cookie(t, SESSION / 1000) } : {}) };
}

/** Who may sign in. No list means anyone. */
const guests = (env: Env) => (env.INVITED ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean);

async function askCode(env: Env, req: Request, b: { email?: unknown }) {
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  if (email.length > 200 || !/^[^\s@,<>"]+@[^\s@,<>"]+\.[^\s@,<>"]+$/.test(email)) throw new Refusal(400, 'That doesn’t look like an email address.');
  await limit(env, `ip:${req.headers.get('cf-connecting-ip')}`, 15, HOUR);
  await limit(env, `to:${email}`, 6, HOUR, 'That address has been sent several codes already. Wait an hour and try again.');
  const code = digits(), t = secret(), h = await hash(t);
  await env.DB.prepare('INSERT INTO tickets(hash, kind, about, secret, ends) VALUES(?, ?, ?, ?, ?)').bind(h, 'code', email, await hash(t + code), Date.now() + CODE).run();
  // With a list, strangers get the same answer, only no email.
  const list = guests(env);
  if (!list.length || list.includes(email)) {
    await limit(env, 'mail', 120, DAY, 'Too many codes have been sent today. Try again tomorrow, or use a passkey.');
    await mail(env, email, `${code} is your Sharp Composer code`, `Your code to sign in to Sharp Composer is ${code}\n\nIt works for 15 minutes, on the device where you asked for it.\n\nIf you didn't ask for it, you can ignore this email. Never give the code to anyone.\n`);
  }
  return json({ ticket: t, open: !list.length });
}
async function useCode(env: Env, req: Request, b: { ticket?: unknown; code?: unknown }) {
  await limit(env, `try:${req.headers.get('cf-connecting-ip')}`, 60, HOUR);
  const t = await redeem(env, 'code', b.ticket, 5), code = String(b.code ?? '').replace(/\D/g, '');
  if ((await hash(b.ticket + code)) !== t.secret) throw new Refusal(400, 'That code isn’t right. Check the email and try again.');
  if (!(await spend(env, t.hash))) throw new Refusal(410, 'That code no longer works. Ask for a new one.');
  const user = await env.DB.prepare('INSERT INTO users(id, email, created) VALUES(?, ?, ?) ON CONFLICT(email) DO UPDATE SET email = excluded.email RETURNING id, email').bind(crypto.randomUUID(), t.about, Date.now()).first<User>();
  return begin(env, user!);
}

// -------------------------------------------------------------- passkeys ---
interface Key { id: string; user: string; key: number[]; counter: number; transports: string }
const place = (req: Request) => { const u = new URL(req.url); return { origin: req.headers.get('origin') ?? u.origin, id: u.hostname }; };
async function newKey(env: Env, req: Request, { user }: Who) {
  const have = await env.DB.prepare('SELECT id, transports FROM passkeys WHERE user = ?').bind(user.id).all<Key>();
  if (have.results.length >= 20) throw new Refusal(400, 'That’s as many passkeys as an account can have. Remove one first.');
  const options = await generateRegistrationOptions({
    rpName: 'Sharp Composer', rpID: place(req).id, userName: user.email, userDisplayName: user.email, userID: new TextEncoder().encode(user.id), attestationType: 'none', supportedAlgorithmIDs: [-7, -257, -8], // the kind every password manager knows comes first
    excludeCredentials: have.results.map((k) => ({ id: k.id, transports: JSON.parse(k.transports) })), authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  return json({ ticket: await ticket(env, 'add', user.id, options.challenge, 5 * MINUTE), options });
}
async function addKey(env: Env, req: Request, { user }: Who, b: { ticket?: unknown; response: RegistrationResponseJSON; name?: unknown }) {
  const t = await redeem(env, 'add', b.ticket, 1), p = place(req); if (t.about !== user.id) throw new Refusal(403, 'Try again.');
  const r = await verifyRegistrationResponse({ response: b.response, expectedChallenge: t.secret, expectedOrigin: p.origin, expectedRPID: p.id }).catch(() => null);
  if (!r?.verified) throw new Refusal(400, 'That passkey could not be added.');
  const { credential: c } = r.registrationInfo;
  await env.DB.prepare('INSERT INTO passkeys(id, user, key, counter, transports, name, created) VALUES(?, ?, ?, ?, ?, ?, ?)').bind(c.id, user.id, c.publicKey, c.counter, JSON.stringify(c.transports ?? []), String(b.name ?? 'Passkey').slice(0, 60), Date.now()).run();
  return me(env, user);
}
async function askKey(env: Env, req: Request) {
  await limit(env, `key:${req.headers.get('cf-connecting-ip')}`, 60, HOUR);
  const options = await generateAuthenticationOptions({ rpID: place(req).id, userVerification: 'required' });
  return json({ ticket: await ticket(env, 'key', '', options.challenge, 5 * MINUTE), options });
}
async function useKey(env: Env, req: Request, b: { ticket?: unknown; response: AuthenticationResponseJSON }) {
  const t = await redeem(env, 'key', b.ticket, 1), p = place(req);
  const k = await env.DB.prepare('SELECT * FROM passkeys WHERE id = ?').bind(String(b.response?.id ?? '')).first<Key>();
  if (!k) throw new Refusal(404, 'That passkey isn’t linked to an account any more. Sign in with your email instead.');
  const r = await verifyAuthenticationResponse({ response: b.response, expectedChallenge: t.secret, expectedOrigin: p.origin, expectedRPID: p.id, credential: { id: k.id, publicKey: new Uint8Array(k.key), counter: k.counter, transports: JSON.parse(k.transports) } }).catch(() => null);
  if (!r?.verified) throw new Refusal(400, 'That passkey didn’t work. Sign in with your email instead.');
  await env.DB.prepare('UPDATE passkeys SET counter = ? WHERE id = ?').bind(r.authenticationInfo.newCounter, k.id).run();
  return begin(env, (await env.DB.prepare('SELECT id, email FROM users WHERE id = ?').bind(k.user).first<User>())!);
}
async function me(env: Env, user: User, headers = {}) {
  const [keys, sessions] = await env.DB.batch([env.DB.prepare('SELECT id, name, created FROM passkeys WHERE user = ? ORDER BY created').bind(user.id), env.DB.prepare('SELECT COUNT(*) n FROM sessions WHERE user = ? AND seen > ?').bind(user.id, Date.now() - SESSION)]);
  return json({ email: user.email, passkeys: keys.results, devices: (sessions.results[0] as { n: number }).n, videos: !!env.YOUTUBE_API_KEY, reports: reporting(env) }, headers);
}

// --------------------------------------------------------------- YouTube ---
interface Found { id: string; title: string; channel: string; seconds: number }
const HELD = 29 * DAY; // YouTube allows 30
/** Looks for music on YouTube. Young people use this, so: YouTube's strict filter, music only, nothing with an age limit, and only what may be played outside YouTube. */
async function videos(env: Env, req: Request, user: User, asked: string) {
  const q = asked.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 120); if (q.length < 2) throw new Refusal(400, 'Type what to look for.');
  if (!env.YOUTUBE_API_KEY) throw new Refusal(503, 'Searching YouTube is not set up yet. You can paste a link instead.');
  const from = String(req.cf?.country ?? ''), region = /^[A-Z]{2}$/.test(from) && from !== 'XX' ? from : '', key = await hash(`${region} ${q}`), now = Date.now();
  const kept = await env.DB.prepare('SELECT data FROM searches WHERE key = ? AND at > ?').bind(key, now - HELD).first<{ data: string }>();
  if (kept) return json({ items: JSON.parse(kept.data) });
  // Google gives about a hundred new searches a day, for everyone together.
  await limit(env, 'videos ' + user.id, 40, DAY, 'That was a lot of searching for one day. Try again tomorrow, or paste a link.');
  await limit(env, 'videos', 100, DAY, 'Today’s YouTube searches are used up. Try again tomorrow, or paste a link.');
  const ask = async (what: string, p: Record<string, string>) => {
    const r = await fetch(`${env.YOUTUBE_API ?? 'https://www.googleapis.com/youtube/v3/'}${what}?${new URLSearchParams(p)}`, { headers: { 'x-goog-api-key': env.YOUTUBE_API_KEY! } });
    if (r.ok) return r.json();
    const why = (await r.text()).slice(0, 400); console.log(`YouTube ${what} failed: ${r.status} ${why}`);
    throw /quota|rateLimit/i.test(why) ? new Refusal(429, 'Today’s YouTube searches are used up. Try again tomorrow, or paste a link.') : new Refusal(502, 'YouTube didn’t answer the search. Try again later, or paste a link.');
  };
  const hits = await ask('search', { part: 'id', q, type: 'video', maxResults: '20', safeSearch: 'strict', videoCategoryId: '10', videoEmbeddable: 'true', videoSyndicated: 'true', ...(region ? { regionCode: region } : {}) }) as { items?: { id?: { videoId?: string } }[] };
  const ids = (hits.items ?? []).map((x) => x.id?.videoId).filter((x): x is string => !!x && /^[\w-]{11}$/.test(x));
  type Detail = { id: string; snippet: { title: string; channelTitle: string; liveBroadcastContent?: string }; contentDetails: { duration?: string; contentRating?: { ytRating?: string } }; status: { embeddable?: boolean } };
  const more = ids.length ? await ask('videos', { part: 'snippet,contentDetails,status', id: ids.join(',') }) as { items?: Detail[] } : {};
  const items: Found[] = (more.items ?? []).filter((x) => x.status.embeddable !== false && x.contentDetails.contentRating?.ytRating !== 'ytAgeRestricted' && (x.snippet.liveBroadcastContent ?? 'none') === 'none').map((x) => {
    const t = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(x.contentDetails.duration ?? '') ?? [];
    return { id: x.id, title: x.snippet.title.slice(0, 200), channel: x.snippet.channelTitle.replace(/ - Topic$/, '').slice(0, 100), seconds: +(t[1] ?? 0) * 86400 + +(t[2] ?? 0) * 3600 + +(t[3] ?? 0) * 60 + +(t[4] ?? 0) };
  }).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  await env.DB.prepare('INSERT OR REPLACE INTO searches(key, data, at) VALUES(?, ?, ?)').bind(key, JSON.stringify(items), now).run();
  return json({ items });
}

// ------------------------------------------------------- problem reports ---
const reporting = (env: Env) => !!env.GITHUB_TOKEN && !!env.REPORTS_REPO;
/** Shown exactly as written: inside a fence nothing links, notifies anyone or loads. */
const fenced = (t: string) => { const f = '`'.repeat(Math.max(2, ...[...t.matchAll(/`+/g)].map((x) => x[0].length)) + 1); return `${f}text\n${t}\n${f}`; };
/** Files a report as an issue that anyone can read. It says nothing about who sent it. */
async function report(env: Env, user: User, b: { text?: unknown; about?: unknown }) {
  if (!reporting(env)) throw new Refusal(503, 'Reports are not set up yet.');
  const text = String(b.text ?? '').trim().slice(0, 3000), about = String(b.about ?? '').slice(0, 12_000); if (text.length < 3) throw new Refusal(400, 'Say what went wrong first.');
  await limit(env, 'report ' + user.id, 10, DAY, 'That was a lot of reports for one day. Try again tomorrow.');
  await limit(env, 'report', 50, DAY, 'Too many reports came in today. Try again tomorrow.');
  const r = await fetch(`${env.GITHUB_API ?? 'https://api.github.com'}/repos/${env.REPORTS_REPO}/issues`, { method: 'POST', headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'sharp-composer', 'x-github-api-version': '2022-11-28' }, body: JSON.stringify({ title: text.split('\n')[0].slice(0, 80), body: `${fenced(text)}\n\n${fenced(about)}\n\nSent from inside Sharp.` }) });
  if (!r.ok) { console.log(`GitHub issue failed: ${r.status} ${(await r.text()).slice(0, 300)}`); throw new Refusal(502, 'The report could not be sent. Try again later.'); }
  return json({ ok: true });
}

// --------------------------------------------------------------- syncing ---
interface Item { id: string; rev: number; data: string | null; title: string; at: number }
interface Push { id: string; base: number; data: string | null; title: string; at: number }

/** Everything that has changed since the last time this device asked, a few at a time. */
async function pull(env: Env, { user, renew }: Who, since: number) {
  const r = await env.DB.prepare('SELECT id, rev, data, title, at FROM items WHERE user = ? AND rev > ? ORDER BY rev LIMIT 10').bind(user.id, since).all<Item>();
  return json({ items: r.results, more: r.results.length === 10 }, renew);
}
/** Each change is kept only if it was made to the newest version. Otherwise the newest one goes back, and the device sorts it out. */
async function push(env: Env, { user }: Who, b: { items?: unknown }) {
  const list = b.items as Push[], num = Number.isSafeInteger;
  if (!Array.isArray(list) || !list.length || list.length > 10 || !list.every((x) => x && typeof x.id === 'string' && x.id && x.id.length <= 200 && num(x.base) && num(x.at) && typeof x.title === 'string' && (x.data === null || typeof x.data === 'string'))) throw new Refusal(400, 'That could not be saved.');
  const now = Date.now(), out: ({ id: string; rev: number } | { id: string; now: Item } | { id: string; no: string })[] = [];
  const use = (await env.DB.prepare('SELECT COUNT(*) n, COALESCE(SUM(bytes), 0) b FROM items WHERE user = ? AND data IS NOT NULL').bind(user.id).first<{ n: number; b: number }>())!;
  for (const x of list) {
    const bytes = x.data?.length ?? 0;
    if (bytes > MOST.item) { out.push({ id: x.id, no: 'too big' }); continue; }
    if (x.data !== null && ((use.n += x.base ? 0 : 1) > MOST.items || (use.b += bytes) > MOST.bytes)) { out.push({ id: x.id, no: 'full' }); continue; }
    const [, , r] = await env.DB.batch([
      env.DB.prepare('UPDATE users SET seq = seq + 1 WHERE id = ?').bind(user.id),
      // Keep what is about to be replaced: at most every ten minutes while someone is working on it, and always before a delete.
      env.DB.prepare(`INSERT OR IGNORE INTO versions(user, id, rev, data, title, at, kept) SELECT user, id, rev, data, title, at, ?1 FROM items i WHERE user = ?2 AND id = ?3 AND rev = ?4 AND data IS NOT NULL AND id NOT LIKE 'list:%'
        AND (?5 OR NOT EXISTS(SELECT 1 FROM versions v WHERE v.user = i.user AND v.id = i.id AND v.kept > ?6))`).bind(now, user.id, x.id, x.base, x.data === null ? 1 : 0, now - 10 * MINUTE),
      env.DB.prepare(`INSERT INTO items(user, id, rev, data, title, at, bytes, saved) VALUES(?1, ?2, (SELECT seq FROM users WHERE id = ?1), ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT(user, id) DO UPDATE SET rev = excluded.rev, data = excluded.data, title = excluded.title, at = excluded.at, bytes = excluded.bytes, saved = excluded.saved WHERE items.rev = ?8 RETURNING rev`).bind(user.id, x.id, x.data, x.title.slice(0, 200), x.at, bytes, now, x.base),
    ]);
    const rev = (r.results[0] as { rev: number } | undefined)?.rev;
    if (rev) out.push({ id: x.id, rev });
    else out.push({ id: x.id, now: (await env.DB.prepare('SELECT id, rev, data, title, at FROM items WHERE user = ? AND id = ?').bind(user.id, x.id).first<Item>())! });
  }
  return json({ items: out });
}
/** Older versions of one score, or the newest version of every score deleted in the last 30 days. */
async function past(env: Env, { user }: Who, id: string | null) {
  const from = Date.now() - KEEP;
  const r = id !== null
    ? await env.DB.prepare('SELECT id, rev, title, at, kept FROM versions WHERE user = ? AND id = ? AND kept > ? ORDER BY rev DESC').bind(user.id, id, from).all()
    : await env.DB.prepare('SELECT v.id, MAX(v.rev) rev, v.title, v.at, v.kept FROM items i JOIN versions v ON v.user = i.user AND v.id = i.id WHERE i.user = ? AND i.data IS NULL AND i.saved > ? GROUP BY v.id ORDER BY v.kept DESC').bind(user.id, from).all();
  return json({ versions: r.results });
}
async function version(env: Env, { user }: Who, id: string, rev: number) {
  const r = await env.DB.prepare('SELECT data FROM versions WHERE user = ? AND id = ? AND rev = ?').bind(user.id, id, rev).first<{ data: string }>();
  if (!r) throw new Refusal(404, 'That version is gone.'); return json(r);
}

// --------------------------------------------------------------- routing ---
async function api(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url), path = url.pathname.slice(5), get = req.method === 'GET';
  if (path === 'health') return json({ ok: true, email: !!env.BREVO_API_KEY, videos: !!env.YOUTUBE_API_KEY, reports: reporting(env), invited: guests(env).length || 'anyone' });
  await tables(env);
  // Nothing may be changed on behalf of another website.
  if (!get) {
    if (req.method !== 'POST') throw new Refusal(405, 'Not possible.');
    if (req.headers.get('origin') !== url.origin || !req.headers.get('content-type')?.startsWith('application/json')) throw new Refusal(403, 'Not allowed.');
    if (+(req.headers.get('content-length') ?? 0) > MOST.body) throw new Refusal(413, 'That is too big.');
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b: any = get ? null : await req.json().catch(() => null); if (!get && (!b || typeof b !== 'object')) throw new Refusal(400, 'That could not be read.');
  if (!get) switch (path) {
    case 'code': return askCode(env, req, b);
    case 'enter': return useCode(env, req, b);
    case 'key/ask': return askKey(env, req);
    case 'key/enter': return useKey(env, req, b);
  }
  const w = await who(env, req);
  if (get && path === 'me' && !w) return json({ email: null, reports: reporting(env) });
  if (!w) throw new Refusal(401, 'You are signed out.');
  const { user } = w;
  if (get) switch (path) {
    case 'me': return me(env, user, w.renew);
    case 'sync': return pull(env, w, Math.max(0, Math.floor(+(url.searchParams.get('since') ?? 0)) || 0));
    case 'videos': return videos(env, req, user, url.searchParams.get('q') ?? '');
    case 'past': return past(env, w, url.searchParams.get('id'));
    case 'version': return version(env, w, url.searchParams.get('id') ?? '', +(url.searchParams.get('rev') ?? 0) || 0);
  } else switch (path) {
    case 'sync': return push(env, w, b);
    case 'report': return report(env, user, b);
    case 'key/new': return newKey(env, req, w);
    case 'key/add': return addKey(env, req, w, b);
    case 'key/remove': await env.DB.prepare('DELETE FROM passkeys WHERE user = ? AND id = ?').bind(user.id, String(b.id)).run(); return me(env, user);
    case 'leave': await env.DB.prepare(b.others ? 'DELETE FROM sessions WHERE user = ? AND hash <> ?' : 'DELETE FROM sessions WHERE user = ? AND hash = ?').bind(user.id, w.session).run(); return b.others ? me(env, user) : json({ email: null }, cookie('', 0));
    case 'erase':
      if (String(b.email).trim().toLowerCase() !== user.email) throw new Refusal(400, 'That isn’t the email address of this account.');
      await env.DB.batch([...['versions', 'items', 'passkeys', 'sessions'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user = ?`).bind(user.id)), env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id)]);
      return json({ email: null }, cookie('', 0));
  }
  throw new Refusal(404, 'Not found.');
}

export default {
  async fetch(req, env) {
    if (!new URL(req.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try { return await api(req, env); } catch (e) {
      if (e instanceof Refusal) return json({ error: e.say }, {}, e.status);
      console.log(e instanceof Error ? e.stack : e); return json({ error: 'Something went wrong. Try again in a moment.' }, {}, 500);
    }
  },
  async scheduled(_, env) {
    await tables(env); const now = Date.now(), q = (s: string, ...v: unknown[]) => env.DB.prepare(s).bind(...v);
    await env.DB.batch([
      q('DELETE FROM limits WHERE ends < ?', now), q('DELETE FROM searches WHERE at < ?', now - HELD), q('DELETE FROM tickets WHERE ends < ?', now), q('DELETE FROM sessions WHERE seen < ?', now - SESSION),
      q('DELETE FROM versions WHERE kept < ?', now - KEEP),
      // After the first day, one version a day is enough.
      q('DELETE FROM versions WHERE kept < ?1 AND EXISTS(SELECT 1 FROM versions v WHERE v.user = versions.user AND v.id = versions.id AND v.kept / ?2 = versions.kept / ?2 AND v.kept > versions.kept)', now - DAY, DAY),
    ]);
  },
} satisfies ExportedHandler<Env>;
