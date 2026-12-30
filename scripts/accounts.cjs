// Runs the real server with an empty database and plays two devices that share an account.
// npm run build && node scripts/accounts.cjs [folder for screenshots]
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const { mkdtempSync, mkdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const shots = process.argv[2]; if (shots) mkdirSync(shots, { recursive: true });
const FAKE = 8795, PORT = 8790, url = `http://localhost:${PORT}/`, ME = 'player@example.com', OTHER = 'other@example.com', THIRD = 'third@example.com';

(async () => {
  const state = mkdtempSync(join(tmpdir(), 'sharp-server-')); let log = '';
  // Stands in for GitHub, where problem reports go.
  const filed = [], github = require('node:http').createServer((q, r) => { let t = ''; q.on('data', (d) => { t += d; }); q.on('end', () => { r.setHeader('content-type', 'application/json'); filed.push({ to: `${q.method} ${q.url}`, key: q.headers.authorization, ...JSON.parse(t) }); r.end('{}'); }); }).listen(FAKE + 1);
  // Stands in for Google's search, and remembers what it was asked.
  const asked = [], google = require('node:http').createServer((q, r) => {
    const u = new URL(q.url, 'http://x'); asked.push({ path: u.pathname, key: q.headers['x-goog-api-key'], ...Object.fromEntries(u.searchParams) }); r.setHeader('content-type', 'application/json');
    if (u.searchParams.get('q') === 'broken') { r.statusCode = 403; return r.end('{"error":{"errors":[{"reason":"quotaExceeded"}]}}'); }
    const ids = ['HarborSong1', 'GrownUpsVid', 'NoEmbedding', 'HarborSong2'];
    r.end(JSON.stringify({ items: u.pathname === '/search' ? ids.map((videoId) => ({ id: { videoId } })) : ids.toReversed().map((id) => ({ id, snippet: { title: `${id} & "more"`, channelTitle: 'C. Major - Topic' }, contentDetails: { duration: 'PT1H2M3S', contentRating: id === 'GrownUpsVid' ? { ytRating: 'ytAgeRestricted' } : {} }, status: { embeddable: id !== 'NoEmbedding' } })) }));
  }).listen(FAKE);
  const dev = spawn(join(__dirname, '../server/node_modules/.bin/wrangler'), ['dev', '--local', '--test-scheduled', '--port', String(PORT), '--persist-to', state, '--host', `localhost:${PORT}`, '--var', 'DEV_MODE:true', '--var', `INVITED:${ME}, ${OTHER} ,${THIRD}`, '--var', 'YOUTUBE_API_KEY:made-up', '--var', 'GITHUB_TOKEN:made-up', '--var', 'REPORTS_REPO:me/reports', '--var', `GITHUB_API:http://localhost:${FAKE + 1}`, '--var', `YOUTUBE_API:http://localhost:${FAKE}/`], { cwd: join(__dirname, '../server'), detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  dev.stdout.on('data', (d) => { log += d; }); dev.stderr.on('data', (d) => { log += d; });
  // A second one without a list of who may come in.
  const state2 = mkdtempSync(join(tmpdir(), 'sharp-server-')), PORT2 = PORT + 1; let log2 = '';
  let dev2;
  let browser;
  const until = async (f, what, ms = 15000) => { const end = Date.now() + ms; for (;;) { const r = await f(); if (r) return r; if (Date.now() > end) throw new Error('timed out: ' + what); await new Promise((r) => setTimeout(r, 100)); } };
  const codeFor = (to, from = 0) => until(() => log.slice(from).split('\n').filter((l) => l.includes(`"to":"${to}"`)).at(-1)?.match(/"subject":"(\d{6})/)?.[1], 'email to ' + to);
  /** Talks to the server without a browser, like someone trying things. */
  const client = () => { let jar = ''; return async (path, body, headers = {}) => { const r = await fetch(url + 'api/' + path, { headers: { cookie: jar, ...(body !== undefined ? { 'content-type': 'application/json', origin: url.slice(0, -1) } : {}), ...headers }, ...(body !== undefined ? { method: 'POST', body: JSON.stringify(body) } : {}) }); const c = r.headers.get('set-cookie'); if (c) jar = c.split(';')[0]; return { status: r.status, cookie: c, ...(await r.json().catch(() => ({}))) }; }; };
  const signIn = async (c, email) => { const from = log.length, { ticket } = await c('code', { email }); return c('enter', { ticket, code: await codeFor(email, from) }); };
  try {
    await until(() => fetch(url + 'api/health').then((r) => r.ok, () => false), 'server', 40000);
    // Not at the same moment as the first: they would pick the same inner address.
    dev2 = spawn(join(__dirname, '../server/node_modules/.bin/wrangler'), ['dev', '--local', '--port', String(PORT2), '--persist-to', state2, '--host', `localhost:${PORT2}`, '--var', 'DEV_MODE:true', '--inspector-port', '0'], { cwd: join(__dirname, '../server'), detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
    dev2.stdout.on('data', (d) => { log2 += d; }); dev2.stderr.on('data', (d) => { log2 += d; });

    const server = async () => {
      const a = client(), b = client(), stranger = client();
      assert.equal((await a('me')).email, null);
      for (const p of ['videos?q=harbor', 'sync', 'past', 'version?id=x&rev=1']) assert.equal((await stranger(p)).status, 401, p);
      assert.equal((await a('code', { email: OTHER }, { origin: 'https://evil.example' })).status, 403);
      assert.equal((await a('code', { email: OTHER }, { 'content-type': 'text/plain' })).status, 403);
      assert.equal((await a('code', { email: 'nope' })).status, 400);
      // A stranger gets the same answer, and no email.
      const s = await a('code', { email: 'stranger@example.com' }); assert.equal(s.status, 200); assert.equal(s.ticket.length, 64); assert.equal(s.open, false);
      // Five wrong tries use a code up, even for the right one.
      let from = log.length; const t = (await a('code', { email: OTHER })).ticket, right = await codeFor(OTHER, from), wrong = right === '000000' ? '000001' : '000000'; assert.ok(!log.includes('stranger@'));
      for (let i = 0; i < 5; i++) assert.equal((await a('enter', { ticket: t, code: wrong })).status, 400);
      assert.equal((await a('enter', { ticket: t, code: right })).status, 410);
      // A code only works with the ticket it was made for, and only once.
      from = log.length; const t2 = (await a('code', { email: OTHER })).ticket, c2 = await codeFor(OTHER, from);
      assert.notEqual((await b('enter', { ticket: s.ticket, code: c2 })).status, 200);
      const both = await Promise.all([a('enter', { ticket: t2, code: c2 }), client()('enter', { ticket: t2, code: c2 })]); assert.deepEqual(both.map((x) => x.status).sort(), [200, 410]);
      if (both[0].status !== 200) await signIn(a, OTHER);
      assert.match((await signIn(client(), OTHER)).cookie, /^__Host-sharp=.*Secure; HttpOnly; SameSite=Lax/);
      assert.equal((await signIn(b, THIRD)).email, THIRD);
      // Accounts can't see or change each other's things.
      const put = (c, id, base, data, title = 't') => c('sync', { items: [{ id, base, data, title, at: 1 }] }).then((r) => r.items[0]);
      const one = await put(a, 'x', 0, 'secret'); assert.ok(one.rev);
      assert.deepEqual((await b('sync?since=0')).items, []); assert.equal((await b(`version?id=x&rev=${one.rev}`)).status, 404); assert.deepEqual((await b('past?id=x')).versions, []);
      assert.ok((await put(b, 'x', 0, 'mine')).rev); assert.equal((await a('sync?since=0')).items[0].data, 'secret');
      // An old change never lands on top of a newer one.
      const two = await put(a, 'x', one.rev, 'v2'); assert.ok(two.rev > one.rev); const late = await put(a, 'x', one.rev, 'late'); assert.equal(late.now.data, 'v2');
      const race = await Promise.all([1, 2, 3].map((i) => put(a, 'x', two.rev, 'race' + i))); assert.equal(race.filter((r) => r.rev).length, 1);
      // The first version was kept; a delete keeps the last one.
      assert.deepEqual((await a('past?id=x')).versions.map((v) => v.rev), [one.rev]); assert.equal((await a(`version?id=x&rev=${one.rev}`)).data, 'secret');
      const now = (await a('sync?since=0')).items[0]; await put(a, 'x', now.rev, null); const gone = (await a('past')).versions; assert.deepEqual(gone.map((v) => v.rev), [now.rev]); assert.equal((await a(`version?id=x&rev=${now.rev}`)).data, now.data);
      assert.equal((await put(a, 'big', 0, 'z'.repeat(1_600_000))).no, 'too big'); assert.equal((await a('sync', { items: [{ id: 5 }] })).status, 400); assert.equal((await a('sync', { items: [] })).status, 400);
      // Searching YouTube: filtered, in order, and the same search is only made once.
      assert.equal((await a('me')).videos, true); const found = await a('videos?q=' + encodeURIComponent('  Harbor   Theme ')); assert.deepEqual(found.items.map((x) => x.id), ['HarborSong1', 'HarborSong2']); assert.deepEqual(found.items[0], { id: 'HarborSong1', title: 'HarborSong1 & "more"', channel: 'C. Major', seconds: 3723 });
      assert.deepEqual([asked[0].q, asked[0].safeSearch, asked[0].videoCategoryId, asked[0].videoEmbeddable, asked[0].videoSyndicated, asked[0].key], ['harbor theme', 'strict', '10', 'true', 'true', 'made-up']);
      const n = asked.length; assert.equal((await b('videos?q=harbor%20theme')).items.length, 2); assert.equal(asked.length, n); assert.equal((await a('videos?q=%20')).status, 400); assert.match((await a('videos?q=broken')).error, /used up/);
      // A report is filed as plain text, without saying who sent it, and nothing extra gets through.
      assert.equal((await a('me')).reports, true); assert.equal((await stranger('report', { text: 'hello' })).status, 401); assert.equal((await stranger('me')).reports, true); assert.equal((await a('report', { text: ' ' })).status, 400); assert.equal(filed.length, 0);
      assert.equal((await a('report', { text: 'It broke @someone\n``` <b>', about: 'Version: 1', score: 'private' })).ok, true);
      assert.deepEqual(filed.map((x) => [x.to, x.key]), [['POST /repos/me/reports/issues', 'Bearer made-up']]);
      assert.equal(filed[0].title, 'It broke @someone'); assert.ok(filed[0].body.startsWith('````text\nIt broke @someone\n``` <b>\n````\n'), filed[0].body); assert.ok(!/example\.com|private/.test(JSON.stringify(filed)));
      // More than one page.
      for (let i = 0; i < 3; i++) await a('sync', { items: [...Array(8)].map((_, k) => ({ id: `p${i}-${k}`, base: 0, data: 'd', title: '', at: 1 })) });
      const p1 = await a('sync?since=0'); assert.equal(p1.more, true); assert.equal(p1.items.length, 10);
      assert.ok((await fetch(url + '__scheduled?cron=*+*+*+*+*')).ok); assert.equal((await a('past')).versions.length, 1);
      assert.equal((await b('erase', { email: OTHER })).status, 400); assert.equal((await b('erase', { email: THIRD })).status, 200); assert.equal((await b('me')).email, null);
      const copy = client(); await signIn(copy, OTHER); await copy('leave', { others: true }); assert.equal((await a('me')).email, null); assert.equal((await copy('me')).email, OTHER); assert.equal((await copy('leave', {})).status, 200); assert.equal((await copy('me')).email, null);
      let last; for (let i = 0; i < 8 && last !== 429; i++) last = (await client()('code', { email: OTHER })).status; assert.equal(last, 429);
    };

    const anyone = async () => {
      const at = `http://localhost:${PORT2}`, post = (p, b) => fetch(`${at}/api/${p}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: at }, body: JSON.stringify(b) });
      await until(() => fetch(at + '/api/health').then((r) => r.ok, () => false), 'open server', 40000); assert.equal((await (await fetch(at + '/api/health')).json()).invited, 'anyone');
      const { ticket, open } = await (await post('code', { email: 'new@example.com' })).json(); assert.equal(open, true);
      const code = await until(() => log2.match(/"to":"new@example.com","subject":"(\d{6})/)?.[1], 'email to someone new'); const r = await post('enter', { ticket, code }); assert.equal(r.status, 200); assert.equal((await r.json()).email, 'new@example.com');
    };

    const devices = async () => {
      const errors = [];
      const open = async (o = {}) => { const ctx = await browser.newContext({ viewport: { width: 800, height: 1100 }, ...o }); ctx.setDefaultTimeout(10000); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(m.text())) errors.push(m.text()); }); await page.goto(url); await page.getByRole('button', { name: 'Settings' }).waitFor(); return { ctx, page }; };
      const shot = async (page, name) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: join(shots, `account-${name}.png`) }); } };
      const create = async (page, title) => { await page.getByRole('button', { name: /Start an arrangement|New arrangement/ }).click(); await page.getByLabel('Title').fill(title); await page.getByRole('button', { name: 'Start', exact: true }).click(); await page.locator('.system').first().waitFor(); };
      const home = (page) => page.getByRole('button', { name: 'All arrangements' }).click();
      const enter = async (page, name) => { await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.getByLabel('Email', { exact: true }).fill(ME); assert.equal(await page.getByRole('button', { name: 'Use your passkey' }).count(), 0, 'no passkey yet, so no button for it'); await page.getByRole('button', { name: 'Sign in with a passkey' }).waitFor(); if (name) await shot(page, name + '-email'); const from = log.length; await page.getByRole('button', { name: 'Email me a code' }).click(); await page.getByLabel('Code').fill(await codeFor(ME, from)); if (name) await shot(page, name + '-code'); await page.locator('dialog').getByRole('button', { name: 'Sign in' }).click(); await page.getByRole('heading', { name: 'Your account' }).waitFor(); };
      const close = (page) => page.getByRole('button', { name: 'Close' }).click();
      const sync = async (page) => { await page.getByRole('button', { name: 'Your account' }).click(); await page.getByRole('button', { name: 'Sync now' }).click(); await page.locator('dialog').getByText(/Everything is synced, just now/).waitFor(); await close(page); };
      const titles = (page) => page.locator('.scores .open strong').evaluateAll((l) => l.map((e) => e.childNodes[0].textContent).sort());
      const rename = async (page, from, to) => { await page.evaluate(async ([from, to]) => { const db = await new Promise((ok) => { const r = indexedDB.open('sharp', 1); r.onsuccess = () => ok(r.result); }); const s = db.transaction('scores', 'readwrite').objectStore('scores'), all = await new Promise((ok) => { const r = s.getAll(); r.onsuccess = () => ok(r.result); }); const x = all.find((q) => q.title === from); x.title = to; x.updated = Date.now(); await new Promise((ok) => { s.put(x).onsuccess = ok; }); db.close(); const k = JSON.parse(localStorage.getItem('sharp-sync')); k.dirty[x.id] = Date.now(); localStorage.setItem('sharp-sync', JSON.stringify(k)); }, [from, to]); };

      const A = await open(), B = await open({ colorScheme: 'dark' });
      await create(A.page, 'First light'); await home(A.page); await create(A.page, 'Second wind'); await home(A.page);
      await create(B.page, 'Chromebook song'); await home(B.page);
      await shot(A.page, 'out'); await enter(A.page, 'light'); await A.page.locator('dialog').getByText(/Everything is synced/).waitFor(); await shot(A.page, 'mine'); await close(A.page);
      await enter(B.page, 'dark'); await B.page.locator('dialog').getByText(/Everything is synced/).waitFor(); await shot(B.page, 'mine-dark'); await close(B.page);
      assert.deepEqual(await titles(B.page), ['Chromebook song', 'First light', 'Second wind']);
      await sync(A.page); assert.deepEqual(await titles(A.page), ['Chromebook song', 'First light', 'Second wind']); await shot(A.page, 'in');
      // A favorite and a playlist travel along.
      await A.page.getByRole('button', { name: 'Favorite: First light' }).click(); await A.page.getByRole('button', { name: /Tags, playlists and more for First light/ }).click(); await A.page.getByLabel('New playlist').fill('Recital'); await A.page.getByRole('button', { name: 'Create' }).click(); await A.page.getByRole('button', { name: 'Done' }).click();
      await sync(A.page); await sync(B.page); await B.page.getByRole('button', { name: 'Favorite: First light', pressed: true }).waitFor(); await B.page.getByRole('radio', { name: 'Playlists' }).click(); await B.page.getByText('Recital').waitFor(); await B.page.getByRole('radio', { name: 'Scores' }).click();
      // Changed on both while one had no internet: both stay.
      await B.ctx.setOffline(true); await rename(A.page, 'Second wind', 'Second wind A'); await rename(B.page, 'Second wind', 'Second wind B'); await A.page.reload(); await A.page.getByText('Second wind A').waitFor();
      await sync(A.page); await B.ctx.setOffline(false); await B.page.reload(); await B.page.getByText('Second wind B (other version)').waitFor(); await sync(B.page); await sync(A.page);
      const all = ['Chromebook song', 'First light', 'Second wind A', 'Second wind B (other version)']; assert.deepEqual(await titles(A.page), all); assert.deepEqual(await titles(B.page), all);
      // Older versions, and back from the dead.
      const more = (page, t) => page.getByRole('button', { name: `Tags, playlists and more for ${t}`, exact: true }).click();
      await more(A.page, 'Second wind A'); await A.page.getByRole('button', { name: 'Older versions' }).click(); await A.page.getByRole('button', { name: 'Bring back' }).first().waitFor(); await shot(A.page, 'older'); await A.page.getByRole('button', { name: 'Bring back' }).first().click(); await A.page.locator('.scores').getByText(/^Second wind \(/).waitFor();
      await more(A.page, 'Chromebook song'); await A.page.getByRole('button', { name: 'Delete' }).click(); await A.page.getByText(/bring it back for 30 days/).waitFor(); await A.page.getByRole('button', { name: 'Delete' }).click(); await sync(A.page); await sync(B.page); assert.ok(!(await titles(B.page)).includes('Chromebook song'));
      await B.page.getByRole('button', { name: 'Your account' }).click(); await B.page.getByRole('button', { name: 'Recently deleted' }).click(); await B.page.getByText('Chromebook song').waitFor(); await shot(B.page, 'deleted'); await B.page.getByRole('button', { name: 'Bring back' }).click(); await sync(B.page); await sync(A.page); assert.ok((await titles(A.page)).includes('Chromebook song'));
      // A change made elsewhere reaches a score that is open here, without a reload.
      await A.page.getByText('First light').click(); await A.page.locator('.system').first().waitFor(); await rename(B.page, 'First light', 'First light!'); await B.page.reload(); await B.page.getByText('First light!').waitFor(); await sync(B.page);
      await A.page.evaluate(() => window.dispatchEvent(new Event('online'))); await A.page.getByText(/changes from your other device/).waitFor(); await A.page.getByText('First light!').first().waitFor(); await home(A.page);
      // The browser forgets the scores: they come back.
      await A.page.evaluate(async () => { const db = await new Promise((ok) => { const r = indexedDB.open('sharp', 1); r.onsuccess = () => ok(r.result); }); await new Promise((ok) => { db.transaction('scores', 'readwrite').objectStore('scores').clear().onsuccess = ok; }); db.close(); });
      await A.page.reload(); await A.page.getByText('Chromebook song').waitFor(); assert.equal((await titles(A.page)).length, 5);
      // Passkey: add, sign out and clear the device, sign in with it, remove it.
      const cdp = await A.ctx.newCDPSession(A.page); await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      await A.page.getByRole('button', { name: 'Your account' }).click(); 
      // Like a password manager: its box is on the page itself, and has to be reachable.
      const manager = (p) => p.evaluate(() => { for (const k of ['create', 'get']) { const real = navigator.credentials[k].bind(navigator.credentials); navigator.credentials[k] = async (o) => { const b = document.createElement('button'); b.textContent = 'Manager: ' + k; b.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483647'; document.body.append(b); await new Promise((ok) => { b.onclick = ok; }); b.remove(); return real(o); }; } });
      await manager(A.page); await A.page.getByRole('button', { name: 'Add a passkey' }).click(); await A.page.getByRole('button', { name: 'Manager: create' }).waitFor(); await shot(A.page, 'aside'); await A.page.getByRole('button', { name: 'Manager: create' }).click(); await A.page.getByRole('button', { name: /Remove the passkey/ }).waitFor(); await shot(A.page, 'passkey');
      // A second one isn't needed. Browsers say so clearly, Android only as an unknown error.
      const again = A.page.getByText('You already have a passkey'); await A.page.getByRole('button', { name: 'Add a passkey' }).click(); await A.page.getByRole('button', { name: 'Manager: create' }).click(); await again.waitFor();
      await A.page.evaluate(() => { window.wasCreate = navigator.credentials.create; navigator.credentials.create = async () => { throw new DOMException('An unknown error occurred while talking to the credential manager.', 'UnknownError'); }; }); await A.page.getByRole('button', { name: 'Add a passkey' }).click(); await again.waitFor({ state: 'detached' }).catch(() => {}); await again.waitFor(); await shot(A.page, 'passkey-again'); await A.page.evaluate(() => { navigator.credentials.create = window.wasCreate; });
      await A.page.getByRole('button', { name: 'Sign out' }).click(); await shot(A.page, 'leave'); await A.page.getByRole('button', { name: 'Remove them from this device' }).click(); await A.page.getByRole('button', { name: 'Start an arrangement' }).waitFor();
      await A.page.getByRole('button', { name: 'Sign in', exact: true }).click(); await A.page.getByRole('button', { name: 'Use your passkey' }).click(); await A.page.getByRole('button', { name: 'Manager: get' }).click(); await A.page.getByRole('heading', { name: 'Your account' }).waitFor(); await A.page.getByRole('button', { name: /Remove the passkey/ }).click(); await A.page.getByRole('button', { name: /Remove the passkey/ }).waitFor({ state: 'detached' }); await close(A.page); assert.equal((await titles(A.page)).length, 5);
      await A.page.getByRole('button', { name: 'Your account' }).click(); await A.page.getByRole('button', { name: 'Sign out' }).click(); await A.page.getByRole('button', { name: 'Keep the scores on this device' }).click(); await A.page.getByText(/Signed out. Changes are only on this device/).waitFor();
      await A.page.getByRole('button', { name: 'Sign in', exact: true }).click(); await A.page.getByRole('button', { name: 'Use your passkey' }).click(); await A.page.getByRole('button', { name: 'Manager: get' }).click(); await A.page.getByText(/isn’t linked to an account any more/).waitFor(); await close(A.page); await A.page.getByRole('button', { name: 'Sign in', exact: true }).click(); await A.page.getByRole('button', { name: 'Sign in with a passkey' }).waitFor(); await close(A.page); errors.splice(0, errors.length, ...errors.filter((e) => !/404/.test(e)));
      // Deleting the account leaves the scores on the device.
      await B.page.getByRole('button', { name: 'Your account' }).click(); await B.page.getByRole('button', { name: 'Delete account' }).click(); await B.page.getByLabel(/Type your email/).fill(ME); await shot(B.page, 'erase'); await B.page.getByRole('button', { name: 'Delete my account' }).click(); await B.page.getByRole('button', { name: 'Sign in', exact: true }).waitFor(); assert.equal((await titles(B.page)).length, 5);
      assert.deepEqual(errors, []);
    };

    browser = await chromium.launch();
    const parts = { server, anyone, devices };
    console.log((await Promise.all(Object.entries(parts).map(async ([n, f]) => { const t = Date.now(); try { await f(); return `ok    ${n} ${((Date.now() - t) / 1000).toFixed(1)}s`; } catch (e) { process.exitCode = 1; return `FAIL  ${n}\n${String(e.stack).split('\n').slice(0, 22).join('\n')}`; } }))).join('\n'));
  } catch (e) { process.exitCode = 1; console.log(e, log.slice(-2000)); }
  finally { await browser?.close(); for (const d of [dev, dev2]) if (d) try { process.kill(-d.pid); } catch { /* already gone */ } setTimeout(() => { for (const d of [state, state2]) rmSync(d, { recursive: true, force: true }); process.exit(); }, 500); if (process.exitCode) console.log(log.split('\n').filter((l) => /rror/.test(l)).slice(-10).join('\n')); }
})();
