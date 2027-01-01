// Plays the built app like a person would, with a pretend MIDI keyboard.
// npm run build && node scripts/e2e.cjs [folder for screenshots]
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFileSync, existsSync, statSync, mkdirSync } = require('node:fs');
const { join, extname } = require('node:path');
const assert = require('node:assert/strict');
const shots = process.argv[2]; if (shots) mkdirSync(shots, { recursive: true });
const only = process.argv[3];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ogg': 'audio/ogg', '.webmanifest': 'application/manifest+json' };
const root = join(__dirname, '..', 'docs');

function fakeMidi() {
  const input = { id: '1', name: 'MIDIPLUS AKM320', state: 'connected', onmidimessage: null };
  const access = { inputs: new Map([['1', input]]), onstatechange: null };
  navigator.requestMIDIAccess = async () => access;
  const send = (d, t) => input.onmidimessage?.({ data: new Uint8Array(d), timeStamp: t });
  // Notes are [pitch or chord, length in beats]; timestamps are exact even if timers are not.
  window.playPhrase = async (notes, bpm = 100, wobble = 0) => {
    let t = performance.now() + 60;
    const wait = (x) => new Promise((r) => setTimeout(r, Math.max(0, x - performance.now())));
    for (const [p, beats] of notes) {
      const len = (beats * 60000) / bpm, on = t + (Math.random() - 0.5) * 2 * wobble, off = t + len * 0.9;
      const ps = [].concat(p);
      await wait(on); ps.forEach((x) => send([0x90, x, 80], on));
      await wait(off); ps.forEach((x) => send([0x80, x, 0], off));
      t += len;
    }
  };
  // What the app asks the speakers for: looped recordings, plain recordings, or the stand-in tone.
  window.heard = [];
  const rec = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { window.heard.push({ loop: this.loop, rate: this.playbackRate.value }); return rec.apply(this, a); };
  const osc = OscillatorNode.prototype.start; OscillatorNode.prototype.start = function (...a) { window.heard.push({ tone: true }); return osc.apply(this, a); };
  // Two people-like hands: [pitch, start beat, beats], the left one late and neither quite even.
  window.playHands = async (right, left, bpm, late) => {
    const t0 = performance.now() + 80, beat = 60000 / bpm, ev = []; let k = 0; const shake = () => ((k = (k * 7 + 5) % 11) - 5) * 4;
    for (const [list, by] of [[right, 0], [left, late]]) for (const [p, a, d] of list) { const on = t0 + a * beat + by + shake(); ev.push([on, 0x90, p, 80], [on + d * beat * 0.88, 0x80, p, 0]); }
    ev.sort((a, b) => a[0] - b[0]);
    for (const [t, ...m] of ev) { await new Promise((r) => setTimeout(r, Math.max(0, t - performance.now()))); send(m, t); }
  };
  window.unplug = () => { input.state = 'disconnected'; access.onstatechange?.(); };
}

(async () => {
  const server = createServer((q, r) => {
    if (q.url === '/api/me') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"email":null}'); }
    let f = join(root, decodeURIComponent(q.url.split('?')[0])); if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
    if (!existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }); r.end(readFileSync(f));
  }).listen(0);
  const url = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'], env: { ...process.env, LC_ALL: 'C.UTF-8' } });

  async function start(opts = {}, title = 'Test piece', inst = '') {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, ...opts });
    ctx.setDefaultTimeout(8000);
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(fakeMidi);
    // Most journeys play phrases. Without this, a new device starts note by note.
    await page.addInitScript(() => { if (self === top && !localStorage.getItem('sharp-settings')) localStorage.setItem('sharp-settings', JSON.stringify({ mode: 'play' })); });
    await page.goto(url);
    await page.getByRole('button', { name: /Start an arrangement|New arrangement/ }).click();
    await page.getByLabel('Title').fill(title);
    if (inst) await page.getByLabel('Instrument', { exact: true }).selectOption({ label: inst });
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await page.getByRole('button', { name: 'Connected' }).waitFor();
    return { ctx, page, errors };
  }
  const saved = (page) => page.evaluate(async () => {
    await new Promise((r) => setTimeout(r, 650));
    const db = await new Promise((ok) => { const r = indexedDB.open('sharp', 1); r.onsuccess = () => ok(r.result); });
    const list = await new Promise((ok) => { const r = db.transaction('scores').objectStore('scores').getAll(); r.onsuccess = () => ok(r.result); });
    db.close(); return list.sort((a, b) => b.updated - a.updated)[0];
  });
  const lane = (s, v) => s.events.filter((e) => e.v === v).map((e) => [e.start, e.dur]);
  // Every button must be what a finger touches at five points across it.
  const reachable = async (page, where) => assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.editor header button, .dock button, .tray button, .tray select')].flatMap((el) => {
    const r = el.getBoundingClientRect();
    return [[.5, .5], [.5, .15], [.5, .85], [.15, .5], [.85, .5]].some(([x, y]) => document.elementFromPoint(r.x + r.width * x, r.y + r.height * y)?.closest('button, select') !== el) ? [el.getAttribute('aria-label') || el.textContent] : [];
  })), [], `covered buttons (${where})`);
  // Which hand and how to play are behind a button when there is only room for one row.
  const pickOne = async (page, group, name) => {
    const it = page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name });
    if (!(await it.isVisible())) await page.getByRole('button', { name: new RegExp('^' + group + ': ') }).click();
    await it.click();
  };
  const hand = (page, name) => pickOne(page, 'Which hand', name), input = (page, name) => pickOne(page, 'Input', name);
  const inHand = async (page) => (await page.getByRole('button', { name: /^Which hand: / }).getAttribute('aria-label')).slice(12);
  const written = (page) => page.getByText(/notes? written/).waitFor();
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };

  // Stands in for YouTube's player.
  const fake = `(() => { const all = window.fakes = []; window.YT = { Player: class {
        constructor(el, o) { Object.assign(this, { el, o, t: +new URL(el.src).searchParams.get('start'), rate: 1, state: -1, calls: [], said: 0 }); all.push(this); setTimeout(() => { if (el.src.includes('blockedvid0')) return o.events.onError({ data: 150 }); o.events.onReady({ data: null }); this.tick = setInterval(() => { if (this.state === 1) this.t += .05 * this.rate; }, 50); this.tell = setInterval(() => { this.said = this.t; }, 200); }, 80); }
        set(s) { setTimeout(() => { this.state = s; this.o.events.onStateChange({ data: s }); }, 60); }
        playVideo() { this.calls.push('play'); this.set(3); setTimeout(() => this.set(1), 40); } pauseVideo() { this.calls.push('pause'); this.set(2); }
        seekTo(t) { this.calls.push('seek'); setTimeout(() => { this.t = t; }, 90); } cueVideoById(v) { this.calls.push('cue'); this.t = v.startSeconds; this.set(5); }
        getCurrentTime() { return this.state < 0 || this.state === 5 ? 0 : this.said; } getDuration() { return this.state < 0 ? 0 : 200; } setPlaybackRate(r) { this.rate = r; } destroy() { clearInterval(this.tick); clearInterval(this.tell); this.gone = true; }
      } }; window.onYouTubeIframeAPIReady(); })()`;
  const journeys = {
    async phrases() {
      const { page, errors } = await start({}, 'Far Horizons');
      await shot(page, 'empty');
      await page.evaluate(() => playPhrase([[72, 1], [74, .5], [76, .5], [79, 1], [76, 1]], 120, 12)); await written(page);
      let s = await saved(page);
      assert.deepEqual(lane(s, 0), [[0, 480], [480, 240], [720, 240], [960, 480], [1440, 480]]);
      await shot(page, 'review');
      await reachable(page, 'after a phrase');
      // Highlights must sit on the printed notes, or taps would miss on a real screen.
      const off = await page.evaluate(() => {
        const mid = (e) => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; };
        const heads = [...document.querySelectorAll('.vf-notehead')].map(mid);
        return Math.max(...[...document.querySelectorAll('.halo')].map((h) => Math.min(...heads.map((x) => Math.abs(x - mid(h))))));
      });
      assert.ok(off < 4, `highlights are ${off}px away from their notes`);
      await page.evaluate(() => playPhrase([[[72, 76], 1.5], [74, .5], [[71, 74, 79], 2]], 120, 12));
      await page.getByText(/^6 notes written/).waitFor();
      s = await saved(page);
      assert.deepEqual(lane(s, 0).slice(5), [[1920, 720], [2640, 240], [2880, 960]]);
      // Tell it the notes should be shorter: only this phrase changes.
      await page.getByRole('button', { name: /Shorter/ }).click();
      s = await saved(page);
      assert.deepEqual(lane(s, 0).slice(5), [[1920, 360], [2280, 120], [2400, 480]]);
      assert.deepEqual(lane(s, 0).slice(0, 5), [[0, 480], [480, 240], [720, 240], [960, 480], [1440, 480]]);
      await page.locator('header').getByRole('button', { name: 'Undo' }).click();
      s = await saved(page); assert.equal(s.events.length, 5);
      return errors;
    },
    async saving() {
      const { page, errors } = await start({}, 'Saved piece');
      await page.evaluate(() => playPhrase([[72, 1], [74, .5], [76, .5], [79, 1], [76, 1]], 120)); await written(page);
      const before = await saved(page); assert.equal(before.events.length, 5);
      await page.reload(); await page.getByText('Saved piece').click(); await page.locator('.system').first().waitFor();
      assert.deepEqual((await saved(page)).events, before.events);
      return errors;
    },
    async voices() {
      const { page, errors } = await start({ colorScheme: 'dark' }, 'Two voices');
      await input(page, 'Note by note');
      await page.getByRole('button', { name: 'Half note' }).click();
      await page.evaluate(() => playPhrase([[79, .3], [76, .3]], 120));
      await hand(page, 'Right hand, voice 2');
      // Tap the empty staff right under the first note to go back to beat one.
      const spot = await page.evaluate(() => { const n = document.querySelector('.vf-notehead').getBoundingClientRect(), c = document.querySelector('.caret').getBoundingClientRect(); return [n.left + n.width / 2, c.bottom + 4]; });
      await page.touchscreen.tap(...spot);
      await page.getByRole('button', { name: 'Quarter note' }).click();
      await page.evaluate(() => playPhrase([[60, .3], [[62, 65], .3]], 120));
      let s = await saved(page);
      assert.deepEqual(lane(s, 0), [[0, 960], [960, 960]]); assert.deepEqual(lane(s, 1), [[0, 480], [480, 480]]);
      await hand(page, 'Left hand, voice 1');
      await page.keyboard.press('Control+a');
      await page.getByRole('button', { name: 'Color', exact: true }).click();
      await page.getByRole('button', { name: 'Blue' }).click();
      s = await saved(page); assert.ok(s.events.every((e) => e.notes.every((n) => n.color === '#2f6fde')));
      await shot(page, 'voices-dark');
      return errors;
    },
    async bothHands() {
      const { page, errors } = await start({ viewport: { width: 800, height: 1280 } }, 'Portrait');
      await hand(page, 'Both hands, sorted onto both staves');
      await page.evaluate(() => playPhrase([[[48, 72], 1], [[52, 76], 1], [[55, 79], 1], [[52, 76], 1]], 100, 10)); await written(page);
      const s = await saved(page);
      assert.equal(lane(s, 0).length, 4); assert.deepEqual(lane(s, 0), lane(s, 2));
      await page.getByRole('button', { name: 'On-screen piano' }).click();
      await shot(page, 'portrait');
      await reachable(page, 'portrait');
      await page.getByRole('button', { name: 'Symbols' }).click(); await reachable(page, 'portrait symbols'); await shot(page, 'portrait-symbols');
      return errors;
    },
    async twoHands() {
      const { page, errors } = await start({}, 'Slowly rising');
      await hand(page, 'Both hands, sorted onto both staves');
      // A tune over broken chords, all inside the 32 keys of a small keyboard, the left hand 60 ms behind. It stops halfway.
      const tune = [[72, 0, 1], [74, 1, .5], [76, 1.5, .5], [79, 2, 1], [76, 3, 1], [77, 4, 2], [74, 6, 1], [72, 7, 1]], low = [[53, 0, .5], [60, .5, .5], [64, 1, .5], [60, 1.5, .5], [55, 2, .5], [59, 2.5, .5], [62, 3, .5], [59, 3.5, .5], [53, 4, 1]];
      const right = tune.map(([, a, d]) => [a * 480, d * 480]), left = [...low.slice(0, 8).map(([, a, d]) => [a * 480, d * 480]), [1920, 480]];
      await page.evaluate(([a, b]) => playHands(a, b, 92, 60), [tune, low]); await written(page);
      let s = await saved(page); assert.deepEqual(lane(s, 0), right); assert.deepEqual(lane(s, 2), left); await shot(page, 'two-hands');
      // Undo sits right there, takes the whole phrase off and goes back to where it began.
      await page.locator('.review').getByRole('button', { name: 'Undo' }).click(); s = await saved(page); assert.equal(s.events.length, 0);
      await page.evaluate(([a, b]) => playHands(a, b, 80, -50), [tune, low]); await written(page);
      s = await saved(page); assert.deepEqual(lane(s, 0), right); assert.deepEqual(lane(s, 2), left);
      await reachable(page, 'two hands'); assert.equal(await page.title(), 'Slowly rising · Sharp');
      return errors;
    },
    // An 8va, pedal or any other line is picked up with a tap, dragged by its middle or an end, and deleted.
    // The way notes go in: note by note on a new device, then whatever was used last.
    async inputmode() {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true }); ctx.setDefaultTimeout(8000); const page = await ctx.newPage(), errors = []; page.on('pageerror', (e) => errors.push(String(e))); await page.addInitScript(fakeMidi);
      const fresh = async (title) => { await page.goto(url); if (await page.getByRole('button', { name: 'All arrangements' }).count()) await page.getByRole('button', { name: 'All arrangements' }).click(); await page.getByRole('button', { name: /Start an arrangement|New arrangement/ }).first().click(); await page.getByLabel('Title').fill(title); await page.getByRole('button', { name: 'Start', exact: true }).click(); await page.getByRole('button', { name: 'Connected' }).waitFor(); };
      const now = () => page.evaluate(() => JSON.parse(localStorage.getItem('sharp-settings')).mode ?? 'step');
      await fresh('First'); assert.equal(await now(), 'step'); await shot(page, 'first-score'); await page.evaluate(() => playPhrase([[60, .3]], 120)); await page.waitForTimeout(400); assert.deepEqual(lane(await saved(page), 0), [[0, 480]], 'written straight away as a quarter note');
      await input(page, 'Play it in'); await fresh('Second'); assert.equal(await now(), 'play'); await page.evaluate(() => playPhrase([[60, .5], [62, .5]], 120)); await written(page);
      await input(page, 'Note by note'); await page.reload(); assert.equal(await now(), 'step'); await ctx.close(); return errors;
    },
    async linedrag() {
      const { page, ctx, errors } = await start({ hasTouch: true }, 'Moving lines'), wait = (ms) => page.waitForTimeout(ms), b = (name) => page.getByRole('button', { name, exact: true });
      const notes = Array.from({ length: 12 }, (_, i) => ({ id: 'n' + i, v: 0, start: i * 480, dur: 480, notes: [{ p: 72 + (i % 5) }] })), low = Array.from({ length: 12 }, (_, i) => ({ id: 'l' + i, v: 2, start: i * 480, dur: 480, notes: [{ p: 48 + (i % 5) }] }));
      const made = { id: 'lines', format: 1, title: 'Moving lines 2', created: 1, updated: 2, measures: 3, keys: [{ m: 0, fifths: 0 }], times: [{ m: 0, num: 4, den: 4 }], tempos: [{ m: 0, bpm: 100 }], events: [...notes, ...low].sort((x, y) => x.start - y.start || x.v - y.v), lines: [{ id: 'oct', kind: '8va', a: 'n1', b: 'n3' }, { id: 'ped', kind: 'pedal', a: 'l0', b: 'l1' }, { id: 'sl', kind: 'slur', a: 'n8', b: 'n9' }] };
      await b('All arrangements').click(); await page.setInputFiles('input[type=file]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(made)) }); await page.getByText('Moving lines 2').first().click(); await page.locator('.ink .vf-line').nth(2).waitFor(); await wait(400);
      const line = async (id) => { const l = (await saved(page)).lines.find((x) => x.id === id); return l && l.a + '-' + l.b; };
      const box = async (n = 0) => { const r = await page.locator('.ink .vf-line').nth(n).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, r }; };
      const pull = async (from, dx, dy = 0, name) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); for (let i = 1; i <= 6; i++) await page.mouse.move(from.x + dx * i / 6, from.y + dy * i / 6); if (name) await shot(page, name); await page.mouse.up(); await wait(250); };
      const mid = async (sel) => { const r = await page.locator(sel).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
      const step = 50; // about one quarter note at this width
      const drawn = async () => { const kinds = await page.evaluate(() => [...document.querySelectorAll('.ink .vf-line')].map((e) => e.textContent)); return kinds.findIndex((t) => t.includes('8va')); };
      // A tap picks it up, and it turns blue with a ring at each end.
      let o = await box(await drawn()); await page.mouse.click(o.x, o.y); assert.equal(await page.locator('.grip.end').count(), 2); await shot(page, 'line-held');
      await pull(await mid('.linehold'), step, 0, 'line-moving'); assert.equal(await line('oct'), 'n2-n4', 'moved one note on'); await shot(page, 'line-moved');
      await pull(await mid('.grip.end.last'), step * .6); assert.equal(await line('oct'), 'n2-n5', 'made longer');
      await pull(await mid('.grip.end.first'), -step); assert.equal(await line('oct'), 'n1-n5', 'starts sooner');
      await page.keyboard.press('Control+z'); assert.equal(await line('oct'), 'n2-n5', 'one step to undo');
      // None of that moved a note on the page; they sound an octave higher under the line. Taking it away puts the sound back.
      const pitches = async () => (await saved(page)).events.filter((e) => e.v === 0).map((e) => e.notes[0].p), heads = () => page.evaluate(() => [...document.querySelectorAll('.ink .vf-notehead')].map((e) => e.getBoundingClientRect().y - document.querySelector('.ink .vf-clef').getBoundingClientRect().y));
      const same = async (x, why) => { const now = await heads(); assert.ok(now.length === x.length && now.every((y, i) => Math.abs(y - x[i]) < 2), why); }, had = await pitches(), put = await heads(), under = (d) => had.map((p, i) => (i >= 2 && i <= 5 ? p + d : p));
      await page.keyboard.press('Backspace'); await page.getByText('Those notes sound an octave lower now.').waitFor(); await wait(250); await shot(page, 'octave-gone'); assert.deepEqual(await pitches(), under(-12)); await same(put, 'nothing moved on the page');
      await b('Keep the sound, move the notes').click(); await wait(250); await shot(page, 'octave-kept'); assert.deepEqual(await pitches(), had, 'sounds the same'); await assert.rejects(same(put));
      await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); assert.equal(await line('oct'), 'n2-n5'); assert.deepEqual(await pitches(), had);
      // Straight away, without a tap first, and down to the other staff.
      await page.keyboard.press('Escape'); o = await box(await drawn()); const gap = await page.evaluate(() => { const s = [...document.querySelectorAll('.ink .vf-clef')].slice(0, 2).map((e) => e.getBoundingClientRect()); return s[1].bottom - s[0].bottom; });
      await pull(o, 0, gap, 'line-staff'); assert.equal(await line('oct'), 'l2-l5', 'to the left hand');
      // What it is dragged over is not wiped out: a slur needs a tap first, so this selects notes.
      await page.keyboard.press('Backspace'); assert.equal(await line('oct'), undefined); assert.equal((await saved(page)).events.length, 24, 'only the line goes');
      // With a finger: tap, then drag.
      const cdp = await ctx.newCDPSession(page), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      const ped = await page.evaluate(() => { const r = [...document.querySelectorAll('.ink .vf-line')].find((e) => /\uE650/.test(e.textContent)).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await page.touchscreen.tap(ped.x, ped.y); assert.equal(await page.locator('.grip.end').count(), 2, 'pedal picked up'); const g = await mid('.linehold');
      await touch('touchStart', g.x, g.y); for (let i = 1; i <= 6; i++) await touch('touchMove', g.x + step * 2.6 * i / 6, g.y + 2); await touch('touchEnd'); await wait(250); assert.equal(await line('ped'), 'l2-l3', 'pedal moved');
      // A slur, by its end. Then on a narrow screen, from one row of music to the next.
      const sl = await page.evaluate(() => { const r = [...document.querySelectorAll('.ink .vf-line')].find((e) => !e.textContent).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 1 }; });
      await page.mouse.click(sl.x, sl.y); await pull(await mid('.grip.end.last'), step * .8); assert.equal(await line('sl'), 'n8-n10', 'slur made longer'); await page.keyboard.press('Escape');
      await page.setViewportSize({ width: 390, height: 800 }); await wait(500); const rows = await page.evaluate(() => [...document.querySelectorAll('.system')].map((e) => e.getBoundingClientRect().height)); assert.ok(rows.length > 1);
      await page.evaluate(() => { document.querySelector('.scroller').scrollTop = 0; }); const p2 = await page.evaluate(() => { const r = [...document.querySelectorAll('.ink .vf-line')].find((e) => /\uE650/.test(e.textContent)).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await page.mouse.click(p2.x, p2.y); const e2 = await mid('.grip.end.last'); await pull(e2, 150 - e2.x, rows[0], 'line-rows'); const [from, to] = (await line('ped')).split('-').map((x) => +x.slice(1)); assert.ok(from === 2 && to > 3, `over two rows: ${from}-${to}`); await shot(page, 'line-two');
      await ctx.close(); return errors;
    },
    async symbols() {
      const { page, errors } = await start({}, 'All the symbols');
      await page.evaluate(() => playPhrase([[72, .5], [74, .5], [76, 1], [77, 1], [79, 1]], 140)); await written(page);
      const b = (name) => page.getByRole('button', { name, exact: true });
      await b('Symbols').click();
      await b('Staccato').click(); // nothing selected: goes on the last note
      let s = await saved(page); assert.deepEqual(s.events.map((e) => e.marks), [undefined, undefined, undefined, undefined, ['staccato']]);
      await page.keyboard.press('Control+a');
      await b('Accent').click(); await b('Tenuto').click();
      s = await saved(page); assert.ok(s.events.every((e) => e.marks.join() === 'accent,tenuto'), 'tenuto replaces staccato, accent stays');
      await page.getByRole('radio', { name: 'Lines' }).click(); await b('Slur').click(); await b('Pedal').click(); await b('8va, sounds an octave higher than written').click();
      await page.getByRole('radio', { name: 'Dynamics' }).click(); await b('Dynamic mp').click(); await b('Crescendo').click(); await shot(page, 'sym-dynamics');
      await page.getByRole('button', { name: /^Tempo: / }).click(); await b('Ritardando').click(); await shot(page, 'sym-tempo');
      await b('Symbols').click(); await page.getByRole('radio', { name: 'Repeats' }).click(); await b('Repeat start').click(); await b('Repeat end').click(); await b('Segno').click(); await shot(page, 'sym-repeats');
      s = await saved(page);
      assert.deepEqual(s.lines.map((l) => l.kind), ['slur', 'pedal', '8va', 'cresc', 'rit']); assert.deepEqual(s.signs.map((x) => x.kind), ['repeatStart', 'repeatEnd', 'segno']);
      for (const tab of ['Technique', 'Dynamics', 'Directions', 'Lines', 'Repeats', 'Marks']) { await page.getByRole('radio', { name: tab, exact: true }).click(); await reachable(page, tab); }
      await b('Symbols').click(); await reachable(page, 'selection'); await b('Symbols').click();
      // Copies carry their slurs and dynamics with them.
      await page.getByRole('radio', { name: 'Marks' }).click(); await b('Copy').click(); await page.keyboard.press('Escape');
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
      await b('Paste').click();
      s = await saved(page); assert.equal(s.events.length, 10); assert.equal(s.lines.filter((l) => l.kind === 'slur').length, 2);
      await shot(page, 'sym-marks');
      // It plays through, repeat included, without errors.
      await page.keyboard.press('Escape'); await b('Play').click(); await page.locator('.playhead').waitFor(); await page.waitForTimeout(600); await b('Stop').click();
      return errors;
    },
    async lengths() {
      const { page, errors } = await start({}, 'Ties and tuplets');
      const b = (name) => page.getByRole('button', { name, exact: true });
      await input(page, 'Note by note');
      await b('64th note').click(); await page.evaluate(() => playPhrase([[72, .3], [74, .3]], 200));
      await b('Quarter note').click(); await page.evaluate(() => playPhrase([[76, .3]], 200));
      await b('Eighth note').click(); await b('Tie').click(); // holds the quarter on for an eighth
      let s = await saved(page); assert.deepEqual(lane(s, 0), [[0, 30], [30, 30], [60, 480], [540, 240]]); assert.equal(s.events[2].notes[0].tie, true);
      await page.evaluate(() => playPhrase([[77, .3]], 200));
      s = await saved(page); assert.equal(s.events[4].start, 780, 'the next note comes after the tied one');
      await b('Duplet').click(); await page.getByText('Duplets are for').waitFor();
      // Grace notes, typed on the keyboard.
      await b('Symbols').click(); await b('Grace note, slashed').click();
      await page.evaluate(() => playPhrase([[79, .3], [81, .3]], 200)); await page.getByText('2 so far').waitFor();
      await b('Backspace').click(); await page.getByText('1 so far').waitFor(); await b('Done').click();
      s = await saved(page); assert.deepEqual(s.events[4].grace, { slash: true, notes: [79] }); assert.equal(s.events.length, 5);
      await shot(page, 'lengths');
      return errors;
    },
    async clefs() {
      const { page, errors } = await start({}, 'Two clefs');
      const both = [[[55, 60, 76], 1], [[57, 74], 1], [[59, 79], 1], [[55, 76], 1]];
      await page.evaluate((n) => playPhrase(n, 120), both); await written(page);
      let s = await saved(page); assert.equal(lane(s, 2).length, 0, 'one clef unless asked');
      // Change our mind about the phrase just played.
      await page.getByRole('radio', { name: 'Both hands', exact: true }).click();
      s = await saved(page); assert.equal(lane(s, 0).length, 4); assert.deepEqual(lane(s, 2), lane(s, 0));
      await shot(page, 'clefs');
      // Tapping a note must not switch Both off for the next phrase.
      const b = await page.locator('.halo.fresh').first().boundingBox();
      await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
      await page.getByRole('button', { name: 'To left hand' }).or(page.getByRole('button', { name: 'To right hand' })).first().waitFor();
      assert.equal(await inHand(page), 'Both hands, sorted onto both staves');
      // Everything to the bass, then sorted out again.
      await page.keyboard.press('Control+a'); await page.getByRole('button', { name: 'To left hand' }).click();
      s = await saved(page); assert.equal(lane(s, 0).length + lane(s, 1).length, 0);
      await page.getByRole('button', { name: 'Split hands' }).click();
      s = await saved(page); assert.equal(lane(s, 0).length + lane(s, 1).length, 4); assert.equal(s.events.flatMap((e) => e.notes).length, 9);
      await shot(page, 'clefs-selected');
      return errors;
    },
    async backspace() {
      const { page, errors } = await start({}, 'Backspace');
      await page.evaluate(() => playPhrase([[72, 1], [74, 1], [76, 1], [77, 1]], 130)); await written(page);
      const bs = page.getByRole('button', { name: 'Backspace' });
      await bs.click(); await bs.click();
      let s = await saved(page); assert.deepEqual(lane(s, 0), [[0, 480], [480, 480]]);
      // The marker went back too, so the next note lands where the deleted one was.
      await input(page, 'Note by note');
      await page.evaluate(() => playPhrase([[79, .3]], 120));
      s = await saved(page); assert.deepEqual(lane(s, 0), [[0, 480], [480, 480], [960, 480]]);
      await page.keyboard.press('Backspace');
      await hand(page, 'Both hands, sorted onto both staves');
      await page.evaluate(() => playPhrase([[[48, 79], .3]], 120));
      s = await saved(page); assert.deepEqual(lane(s, 2), [[960, 480]]); assert.equal(lane(s, 0).length, 3);
      await bs.click(); s = await saved(page); assert.equal(s.events.length, 2, 'one press removes the whole moment');
      await page.keyboard.press('Control+z'); s = await saved(page); assert.equal(s.events.length, 4);
      return errors;
    },
    async click() {
      const { page, errors } = await start({}, 'With the click');
      await page.getByRole('button', { name: /^Input: / }).click(); await page.getByRole('switch', { name: 'Metronome' }).click();
      await page.getByRole('button', { name: 'Record' }).click();
      const t0 = Date.now(); await page.getByText('Recording', { exact: true }).waitFor(); // beat one
      assert.ok(Date.now() - t0 > 1500, 'counts in for a bar');
      await page.evaluate(() => playPhrase([[60, 1], [62, 1], [64, 1], [65, 1]], 100));
      await page.getByRole('button', { name: 'Done' }).click(); await written(page);
      const s = await saved(page);
      assert.deepEqual(lane(s, 0).map((x) => x[1]).slice(0, 3), [480, 480, 480]);
      return errors;
    },
    async bar() {
      const { page, errors } = await start({ viewport: { width: 1280, height: 800 }, hasTouch: true }, 'One row');
      const b = (name) => page.getByRole('button', { name }), box = (q) => page.locator(q).last().boundingBox();
      await page.evaluate(() => playPhrase([[72, 1], [74, 1], [76, 1], [77, 1]], 120)); await written(page);
      await b('Close').click(); assert.equal(await page.locator('.tray').count(), 0, 'the phrase is right, so nothing is left over the music');
      for (let i = 0; i < 4; i++) await b('Add 4 measures').click();
      const music = (await box('.scroller')).height; assert.ok((await box('.dock')).height < 70, 'lying down, the tools are one row');
      await reachable(page, 'one row');
      // Tap a measure on the last line, then change its key, time and tempo. The line moves up out from under the panel.
      const last = await box('.system'); await page.touchscreen.tap(last.x + last.width * 0.4, last.y + 40);
      const m = +(await b(/^Measure: /).getAttribute('aria-label')).match(/\d+/)[0] - 1; assert.ok(m > 7);
      await b('Key: C major').click(); await b('D major B minor').click(); await b('Key: D major').waitFor(); await reachable(page, 'key'); await shot(page, 'bar-key');
      await page.waitForTimeout(900); const line = await box('.system:has(.caret)'), tray = await box('.tray');
      assert.ok(line.y + line.height <= tray.y + 1, 'the panel hides the line being changed'); assert.equal((await box('.scroller')).height, music, 'the music keeps its height');
      await b('Time: 4/4').click(); await b('3/4').click(); await b('Time: 3/4').waitFor();
      await b(/^Tempo: /).click(); await page.locator('#tempo').fill('72'); await page.locator('#tempo').press('Tab'); await b('Tempo: ♩ = 72').waitFor();
      let s = await saved(page); assert.ok(s.keys.some((k) => k.m === m && k.fifths === 2)); assert.ok(s.times.some((t) => t.m === m && t.num === 3)); assert.ok(s.tempos.some((t) => t.m === m && t.bpm === 72));
      const n = s.measures; await b(/^Measure: /).click(); await b(/^Delete measure/).click(); s = await saved(page); assert.equal(s.measures, n - 1);
      await b(/^Measure: /).click(); assert.equal(await page.locator('.tray').count(), 0, 'a second tap closes it');
      // Hands, and the metronome with its Record button, still fit on the row.
      await hand(page, 'Left hand, voice 1'); assert.equal(await inHand(page), 'Left hand, voice 1'); assert.equal((await saved(page)).measures, n - 1);
      await b(/^Input: /).click(); await page.getByRole('switch', { name: 'Metronome' }).click(); await b('Record').waitFor(); await page.keyboard.press('Escape'); await b('On-screen piano').click(); assert.ok((await box('.tools')).height < 50, 'the chord button fits too'); await reachable(page, 'with piano'); await b('On-screen piano').click();
      assert.ok((await box('.dock')).height < 70); await reachable(page, 'with Record');
      return errors;
    },
    async fingers() {
      const { ctx, page, errors } = await start({ hasTouch: true }, 'Five fingers');
      await input(page, 'Note by note'); await page.getByRole('button', { name: 'On-screen piano' }).click(); await page.waitForTimeout(200);
      const cdp = await ctx.newCDPSession(page), lit = () => page.locator('.board .on').count(), send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      const at = await page.evaluate(() => [48, 52, 55, 60, 64].map((p, id) => { const r = document.querySelector(`.white[data-p="${p}"]`).getBoundingClientRect(); return { id, x: r.x + r.width / 2, y: r.bottom - 20 }; }));
      for (let i = 1; i <= 5; i++) { await send('touchStart', at.slice(0, i)); assert.equal(await lit(), i); }
      await send('touchMove', at.map((t) => ({ ...t, x: t.x + 3 }))); assert.equal(await lit(), 5);
      await send('touchEnd', []); assert.equal(await lit(), 0);
      const s = await saved(page); assert.deepEqual(s.events.map((e) => e.notes.map((n) => n.p)), [[48, 52, 55, 60, 64]]);
      // When the tablet takes the touch away, nothing keeps sounding, and Sharp says why.
      await send('touchStart', at.slice(0, 3)); await send('touchCancel', []);
      // The sound stops at once; the keys go dark with the next redraw.
      assert.equal(await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(document.querySelectorAll('.board .on').length))))), 0);
      await page.getByText('Your device took over that touch').waitFor();
      // Without enough fingers, a chord can be put together one tap at a time.
      await page.getByRole('button', { name: 'Build chord' }).click();
      const tap = (p) => page.locator(`.white[data-p="${p}"]`).tap({ position: { x: 12, y: 110 } }), write = page.getByRole('button', { name: 'Write chord' });
      assert.equal(await write.isDisabled(), true);
      for (const p of [48, 50, 52, 55, 60]) await tap(p);
      assert.equal(await lit(), 5); await tap(50); assert.equal(await lit(), 4);
      await shot(page, 'chord'); await write.click(); await page.waitForTimeout(500); assert.equal(await lit(), 0);
      await tap(53); await write.click();
      const next = (await saved(page)).events.slice(-2); assert.deepEqual(next.map((e) => e.notes.map((n) => n.p)), [[48, 52, 55, 60], [53]]); assert.equal(next[1].start - next[0].start, 480);
      // An open panel makes way for Write chord.
      await page.getByRole('button', { name: 'Symbols' }).click(); assert.equal(await write.count(), 0); await tap(48); assert.equal(await write.isVisible(), true);
      await page.getByRole('button', { name: 'Backspace' }).click(); assert.equal(await lit(), 0); assert.equal((await saved(page)).events.length, s.events.length + 3);
      await page.getByRole('button', { name: 'Build chord' }).click(); assert.equal(await write.count(), 0);
      return errors;
    },
    async editing() {
      const { page, errors } = await start({}, 'Editing');
      await page.evaluate(() => playPhrase([[72, .5], [74, .5], [76, .5], [77, .5], [79, 1], [76, 1]], 100)); await written(page);
      const before = lane(await saved(page), 0);
      const halo = () => page.locator('.halo:not(.fresh)');
      const fresh = await page.locator('.halo.fresh').all();
      const spots = []; for (const f of fresh) { const b = await f.boundingBox(); spots.push([b.x + b.width / 2, b.y + b.height / 2]); }
      await page.touchscreen.tap(...spots[1]); assert.equal(await halo().count(), 1);
      await page.getByRole('switch', { name: 'Move later notes' }).click(); // off
      await page.getByRole('button', { name: '16th note' }).click();
      let after = lane(await saved(page), 0);
      assert.deepEqual(after, before.map((x, i) => (i === 1 ? [240, 120] : x)), 'only the chosen note changes');
      await page.getByRole('button', { name: 'Half note' }).click(); await page.getByText('No room').waitFor();
      assert.deepEqual(lane(await saved(page), 0), after);
      await page.keyboard.press('Control+z');
      await shot(page, 'selected');
      // Copy a bar, paste it in the next one, then set a tempo from there.
      await page.keyboard.press('Control+a'); await page.getByRole('button', { name: 'Copy', exact: true }).click();
      await page.keyboard.press('Escape');
      await page.keyboard.press('ArrowLeft');
      for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
      const cur = await page.getByRole('button', { name: /^Measure: / }).textContent();
      await page.getByRole('button', { name: 'Paste', exact: true }).click();
      let s = await saved(page); assert.equal(s.events.length, 12, cur);
      await page.getByRole('button', { name: /^Tempo: / }).click(); await page.locator('#tempo').fill('63');
      // The screen redrawing meanwhile must not throw away what is being typed.
      const redraw = async () => { await page.getByRole('button', { name: 'On-screen piano' }).evaluate((e) => e.click()); await page.waitForTimeout(150); };
      await redraw(); assert.equal(await page.locator('#tempo').inputValue(), '63'); await redraw(); await page.locator('#tempo').press('Tab');
      s = await saved(page); assert.ok(s.tempos.some((t) => t.bpm === 63));
      await shot(page, 'bar-sheet');
      await page.getByRole('button', { name: 'Close' }).click();
      // Exports are free and real files.
      await page.getByRole('button', { name: 'Print or export' }).click(); await page.waitForTimeout(150); await shot(page, 'export');
      for (const [b, ext, magic] of [[/^MusicXML/, '.musicxml', '<?xml'], [/^MIDI/, '.mid', 'MThd']]) {
        const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: b }).click()]);
        assert.ok(d.suggestedFilename().endsWith(ext)); assert.ok(readFileSync(await d.path(), 'latin1').startsWith(magic));
      }
      await page.getByRole('button', { name: 'Close' }).click();
      await page.getByRole('button', { name: 'Play', exact: true }).click(); await page.locator('.playhead').waitFor();
      await page.getByRole('button', { name: 'Stop', exact: true }).click();
      return errors;
    },
    async dragging() {
      const { page, ctx, errors } = await start({}, 'Dragging');
      await hand(page, 'Both hands, sorted onto both staves');
      await page.evaluate(() => playPhrase([[[48, 72], 1], [[52, 76], 1], [[55, 79], 1], [[53, 77], 1]], 100, 6)); await written(page);
      const s = await saved(page), at = {}; assert.equal(lane(s, 0).length, 4); assert.equal(lane(s, 2).length, 4);
      const boxes = []; for (const f of await page.locator('.halo.fresh').all()) { const b = await f.boundingBox(); boxes.push([b.x + b.width / 2, b.y + b.height / 2]); }
      const mid = (Math.min(...boxes.map((b) => b[1])) + Math.max(...boxes.map((b) => b[1]))) / 2;
      at.right = boxes.filter((b) => b[1] < mid).sort((a, b) => a[0] - b[0]); at.left = boxes.filter((b) => b[1] >= mid).sort((a, b) => a[0] - b[0]);
      assert.equal(at.right.length, 4); assert.equal(at.left.length, 4);
      const picked = () => page.locator('.halo:not(.fresh)').count();
      const mouse = async (a, b) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 4 }); await page.mouse.move(...b, { steps: 4 }); await page.mouse.up(); };
      await mouse([at.right[0][0] - 12, at.right[0][1]], at.right[2]); assert.equal(await picked(), 3);
      assert.equal(await page.locator('.ink .chosen').count(), 3, 'they turn blue'); await shot(page, 'dragged');
      const blue = await page.evaluate(() => { const c = document.querySelector('.ink .chosen text'); return getComputedStyle(c).fill; }); assert.equal(blue, 'rgb(23, 105, 224)');
      // One band behind them all, with a ring at each end. Pulling a ring takes in more, or fewer.
      assert.equal(await page.locator('.band').count(), 1); assert.equal(await page.locator('.grip').count(), 2);
      const ring = async (c) => { const b = await page.locator('.grip.' + c).boundingBox(); return [b.x, b.y]; };
      await mouse(await ring('last'), [at.right[3][0] + 8, at.right[3][1]]); assert.equal(await picked(), 4);
      await mouse(await ring('first'), at.right[2]); assert.equal(await picked(), 2);
      const tools = page.getByRole('toolbar', { name: 'Selected notes' }), room = await tools.boundingBox(), band = await page.locator('.band').boundingBox();
      assert.ok(room.y + room.height <= band.y || room.y >= band.y + band.height, 'the toolbar does not cover the selection');
      await tools.getByRole('button', { name: 'Repeat selected' }).click(); let t = await saved(page);
      assert.deepEqual(lane(t, 0).slice(4), [[1920, 480], [2400, 480]]); assert.equal(await picked(), 2, 'the new ones are selected');
      // A drag goes on from one measure into the next.
      const far = await page.locator('.grip.last').boundingBox(); await page.keyboard.press('Escape');
      await mouse([at.right[0][0] - 12, at.right[0][1]], [far.x, at.right[0][1]]); assert.equal(await picked(), 6, 'notes from two measures');
      await page.locator('header').getByRole('button', { name: 'Undo' }).click(); t = await saved(page); assert.equal(lane(t, 0).length, 4); assert.equal(t.measures, s.measures);
      // Straying onto the other staff changes nothing, until the setting says it may. Backwards works too.
      await page.keyboard.press('Escape'); assert.equal(await page.locator('.ink .chosen').count(), 0);
      await mouse(at.right[3], [at.left[1][0], at.left[1][1]]); assert.equal(await picked(), 3);
      await page.getByRole('button', { name: 'Settings' }).click(); await page.getByRole('switch', { name: 'Drag across more than one staff at once' }).click(); await page.getByRole('button', { name: 'Close' }).click();
      await page.keyboard.press('Escape');
      await mouse(at.right[3], [at.left[1][0], at.left[1][1]]); assert.equal(await picked(), 6); await shot(page, 'dragged-both');
      // A finger moving sideways selects; moving up or down it scrolls and leaves the selection alone.
      await page.keyboard.press('Escape');
      const cdp = await ctx.newCDPSession(page), touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] });
      const swipe = async (a, b) => { await touch('touchStart', a); for (let i = 1; i <= 8; i++) { await touch('touchMove', [a[0] + ((b[0] - a[0]) * i) / 8, a[1] + ((b[1] - a[1]) * i) / 8]); await page.waitForTimeout(16); } await touch('touchEnd'); };
      await swipe([at.left[0][0] - 8, at.left[0][1]], [at.left[1][0], at.left[0][1]]); assert.equal(await picked(), 2);
      await page.keyboard.press('Escape'); await swipe(at.left[0], [at.left[0][0] + 5, at.left[0][1] - 90]); assert.equal(await picked(), 0);
      return errors;
    },
    async clefChange() {
      const { page, errors } = await start({}, 'Clef change');
      await input(page, 'Note by note');
      await hand(page, 'Left hand, voice 1');
      await page.evaluate(() => window.playPhrase([48, 50, 64, 65, 67, 69, 50, 48].map((p) => [p, 0.2])));
      let s = await saved(page); assert.equal(s.events.length, 8);
      const ys = () => page.evaluate(() => [...document.querySelectorAll('.system')].map((x) => x.getBoundingClientRect().height));
      const tall = (await ys())[0];
      await page.getByRole('button', { name: 'Symbols' }).click(); await page.getByRole('radio', { name: 'Clefs' }).click();
      // Third to sixth note. The right hand's rests are heads too, one before each measure's notes.
      const heads = page.locator('.system').first().locator('.vf-notehead');
      const tap = async (i, o) => { const b = await heads.nth(i).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); if (o) await page.waitForTimeout(400); };
      await tap(3, true); await page.keyboard.down('Shift'); await tap(7, true); await page.keyboard.up('Shift');
      await page.getByText('For the selected notes in the left hand').waitFor();
      await page.getByRole('button', { name: 'Treble clef' }).click();
      assert.equal(await page.getByRole('button', { name: 'Treble clef' }).getAttribute('aria-pressed'), 'true');
      s = await saved(page); assert.deepEqual(s.clefs, [{ t: 960, staff: 1, clef: 'treble' }, { t: 2880, staff: 1, clef: 'bass' }]);
      assert.deepEqual(s.events.map((e) => e.notes[0].p), [48, 50, 64, 65, 67, 69, 50, 48], 'the sound never changes');
      await shot(page, 'clef-change');
      await tap(3, true); assert.equal(await page.locator('.halo').count(), 1, 'notes can still be tapped where they are drawn');
      await page.keyboard.press('Control+z'); s = await saved(page); assert.ok(!s.clefs);
      assert.ok(Math.abs((await ys())[0] - tall) < 1);
      return errors;
    },
    async audio() {
      const { page, errors } = await start({}, 'Silence'), file = () => page.getByRole('button', { name: /^Audio/ }), open = () => page.getByRole('button', { name: 'Print or export' }).click();
      await open(); await file().click(); await page.getByText('There are no notes to hear yet.').waitFor(); await page.getByRole('button', { name: 'Close' }).click();
      await page.getByRole('button', { name: 'All arrangements' }).click();
      const tune = [72, 76, 79, 84, 77, 74, 71, 67], events = tune.map((p, i) => ({ id: 'a' + i, v: 0, start: i * 480, dur: 480, notes: [{ p }] })).concat({ id: 'b', v: 4, start: 0, dur: 3840, notes: [{ p: 61 }] });
      const base = { format: 1, composer: 'Someone', head: { arranger: 'Zoë' }, times: [{ m: 0, num: 4, den: 4 }], keys: [{ m: 0, fifths: 0 }], tempos: [{ m: 0, bpm: 120 }], created: 1, updated: 1 };
      const long = Array.from({ length: 1600 }, (_, i) => ({ id: 'l' + i, v: 0, start: i * 240, dur: 240, notes: [{ p: 60 + (i % 12) }] }));
      const bring = async (s) => { await page.locator('input[type=file]').first().setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...base, ...s })) }); await page.locator('.scores .open', { hasText: s.title }).click(); await page.waitForSelector('.system'); await open(); };
      await bring({ id: 'tune', title: 'Tune', measures: 2, parts: [{ inst: 'piano' }, { inst: 'cello' }], events });
      const save = async () => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), file().click()]); await file().waitFor(); return { name: d.suggestedFilename(), data: readFileSync(await d.path()) }; };
      // Listen to the file: which of the tune's notes is strongest in the middle of each beat, and is the cello there?
      const hear = (data) => page.evaluate(async ([b64, notes]) => {
        const a = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer), x = a.getChannelData(0);
        const power = (p, from, n) => { const w = 2 * Math.PI * 440 * 2 ** ((p - 69) / 12) / 44100; let re = 0, im = 0; for (let i = 0; i < n; i++) { const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); re += h * x[from + i] * Math.cos(w * i); im += h * x[from + i] * Math.sin(w * i); } return Math.hypot(re, im) / n; };
        return { seconds: a.duration, tune: notes.map((_, i) => { const s = notes.map((p) => power(p, Math.round((0.1 + i * 0.5 + 0.1) * 44100), 14000)); return notes[s.indexOf(Math.max(...s))]; }), low: power(61, 60000, 30000), peak: x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) };
      }, [data.toString('base64'), tune]);
      // On a phone, no window is wider than the screen.
      await page.setViewportSize({ width: 360, height: 780 }); const spill = () => page.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth - d.clientWidth + Math.max(0, ...[...d.querySelectorAll('.btn')].map((b) => b.scrollWidth - b.clientWidth)); });
      await page.locator('dialog[open]').waitFor(); assert.equal(await spill(), 0); await shot(page, 'export-phone'); await page.setViewportSize({ width: 1280, height: 800 });
      const all = await save(), got = await hear(all.data);
      assert.equal(all.name, 'Tune.mp3'); assert.equal(all.data.toString('latin1', 0, 3), 'ID3'); assert.ok(all.data.includes(Buffer.from('Zoë', 'utf16le')));
      assert.deepEqual(got.tune, tune); assert.ok(got.seconds > 4 && got.seconds < 6.6, String(got.seconds)); assert.ok(got.peak > 0.7 && got.peak <= 1.01, String(got.peak));
      await page.getByLabel('Include').selectOption({ label: 'Only Piano' });
      const one = await save(), alone = await hear(one.data); assert.equal(one.name, 'Tune (Piano).mp3'); assert.deepEqual(alone.tune, tune); assert.ok(alone.low < got.low / 5, `the cello is left out: ${alone.low} ${got.low}`);
      // A long piece can be stopped halfway, and started again.
      await page.getByRole('button', { name: 'Close' }).click(); await page.getByRole('button', { name: 'All arrangements' }).click();
      await bring({ id: 'long', title: 'Long piece', measures: 200, events: long });
      let saves = 0; page.on('download', () => saves++);
      await file().click(); const busy = page.getByRole('button', { name: /^Making the audio/ }); await busy.waitFor(); await busy.click(); await file().waitFor(); await page.waitForTimeout(400); assert.equal(saves, 0);
      await file().click(); await page.getByText(/Making the audio… [1-9]/).waitFor(); await busy.click(); await file().waitFor();
      return errors;
    },
    async importing() {
      // Print a made-up score to a real PDF, then bring that PDF back in and compare.
      const { page, errors } = await start({}, 'Unused');
      await page.getByRole('button', { name: 'All arrangements' }).click();
      const events = []; let id = 0;
      const put = (v, start, dur, ps, x = {}) => events.push({ id: 'n' + id++, v, start, dur, notes: [].concat(ps).map((p) => ({ p })), ...x });
      [72, 74, 76, 77].forEach((p, i) => put(0, i * 480, 480, p, i ? {} : { dyn: 'mf' })); put(2, 0, 960, [48, 55]); put(2, 960, 960, 43);
      [79, 77, 76].forEach((p, i) => put(0, 1920 + i * 160, 160, p)); put(0, 2400, 480, 74, { marks: ['staccato'] }); put(0, 2880, 960, [66, 73]); put(2, 1920, 1920, 45);
      for (let i = 0; i < 7; i++) put(0, 3840 + i * 240, 240, 70 + i); put(2, 3840, 1680, 41); // 7/8
      for (let i = 0; i < 32; i++) put(0, 5520 + i * 60, 60, 60 + (i * 7) % 24); // more than fits at full size
      put(2, 5520, 1920, 36);
      const made = { format: 1, id: 'made-up', title: 'Paper Boats', composer: 'Nobody', created: 1, updated: 1, measures: 4, times: [{ m: 0, num: 4, den: 4 }, { m: 2, num: 7, den: 8 }, { m: 3, num: 4, den: 4 }], keys: [{ m: 0, fifths: 1 }], tempos: [{ m: 0, bpm: 92 }], events, showAllRests: false };
      const anyFile = page.locator('input[type=file]').nth(1), pdfFile = page.locator('input[type=file]').first();
      await anyFile.setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'sharp', scores: [made] })) });
      await page.getByText('Paper Boats').click(); await page.locator('.system').first().waitFor(); await page.waitForTimeout(500);
      const over = await page.evaluate(() => [...document.querySelectorAll('.system')].map((q) => { const r = q.getBoundingClientRect(); return Math.max(...[...q.querySelectorAll('svg text, svg path')].map((t) => t.getBoundingClientRect().right)) - r.right; }));
      assert.ok(over.every((x) => x < 1), 'music runs off the page: ' + over);
      await page.evaluate(() => { window.print = () => { window.printed = true; }; });
      await page.getByRole('button', { name: 'Print or export' }).click(); await page.getByRole('button', { name: 'Print', exact: true }).click();
      await page.waitForFunction(() => window.printed); const pdf = await page.pdf({ preferCSSPageSize: true });
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await page.getByRole('button', { name: 'All arrangements' }).click(); await shot(page, 'library');
      await pdfFile.setInputFiles({ name: 'Paper Boats.pdf', mimeType: 'application/pdf', buffer: pdf });
      await page.getByRole('dialog', { name: 'Import finished' }).waitFor(); await page.waitForTimeout(250); await shot(page, 'imported');
      assert.doesNotMatch(await page.getByRole('dialog').innerText(), /check/i);
      await page.getByRole('button', { name: 'Show the score' }).click(); await page.locator('.system').first().waitFor();
      const s = await saved(page), flat = (x) => x.events.map((e) => [e.v, e.start, e.dur, e.notes.map((n) => n.p).join('+'), e.dyn ?? '', (e.marks ?? []).join()].join('/')).sort();
      assert.notEqual(s.id, 'made-up'); assert.deepEqual(flat(s), flat(made)); assert.equal(s.title, 'Paper Boats');
      assert.deepEqual([s.times.length, s.tempos[0].bpm, s.keys[0].fifths], [3, 92, 1]);
      await page.getByRole('button', { name: 'All arrangements' }).click();
      await anyFile.setInputFiles({ name: 'song.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('ID3 not really music') });
      await page.getByText(/sound recording/).waitFor(); await page.waitForTimeout(250); await shot(page, 'import-refused');
      await page.getByRole('button', { name: 'OK' }).click();
      return errors;
    },
    async library() {
      const { page, errors } = await start({ viewport: { width: 800, height: 1280 } }, 'Étude 10');
      await page.evaluate(() => playPhrase([[72, 1], [74, 1]], 120)); await written(page); const base = await saved(page); delete base.running;
      const make = (id, title, composer, subtitle, n, bpm, day) => ({ ...base, id, title, composer, head: { subtitle }, measures: n, tempos: [{ m: 0, bpm }], events: [{ id: 'a' + id, v: 0, start: 0, dur: 480, notes: [{ p: 60 }] }], created: Date.UTC(2026, 0, day), updated: Date.UTC(2026, 1, 20 - day) });
      const list = [make('s1', 'Storm', 'Zoe Adams', 'Sky Ship', 4, 90, 1), make('s2', 'Étude 2', 'Bo Young', 'Sky Ship', 12, 200, 2), make('s3', 'Quiet', 'Zoe Adams', 'Lantern', 8, 60, 3), { ...make('s4', 'Empty', '', '', 8, 60, 4), events: [] }];
      const home = () => page.getByRole('button', { name: 'All arrangements' }).click(), bring = (data) => page.locator('input[type=file]').last().setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
      await home(); await bring({ app: 'sharp', scores: list }); await page.getByText('Brought in 4').waitFor();
      const titles = () => page.locator('.scores .open strong').evaluateAll((l) => l.map((e) => e.firstChild.textContent)), sort = (k) => page.getByLabel('Sort by').selectOption({ label: k });
      assert.deepEqual(await titles(), ['Étude 10', 'Storm', 'Étude 2', 'Quiet', 'Empty']);
      await sort('Title'); assert.deepEqual(await titles(), ['Empty', 'Étude 2', 'Étude 10', 'Quiet', 'Storm']);
      await page.getByRole('button', { name: /Turn the order around/ }).click(); assert.deepEqual((await titles())[0], 'Storm');
      await sort('Tempo'); assert.equal((await titles())[0], 'Étude 2'); await sort('Composer'); assert.deepEqual(await page.locator('.shelf').allTextContents(), ['Zoe Adams', 'Bo Young', 'No composer']); assert.deepEqual((await titles()).slice(0, 2), ['Quiet', 'Storm']);
      // Search without accents, in any field, several words at once.
      const find = page.getByLabel('Search scores'); await find.fill('etude'); assert.equal((await titles()).length, 2); await find.fill('ship zoe'); assert.deepEqual(await titles(), ['Storm']);
      await find.fill('nothing like it'); await page.getByText('No scores match').waitFor(); await page.getByRole('button', { name: 'Show all scores' }).click(); assert.equal((await titles()).length, 5);
      // Tags and favorites.
      const more = (t) => page.getByRole('button', { name: `Tags, playlists and more for ${t}` }).click(), done = () => page.getByRole('dialog').getByRole('button', { name: 'Done' }).click(), box = page.getByRole('dialog');
      await more('Storm'); await box.getByLabel('New tag').fill('Loud'); await page.keyboard.press('Enter'); await box.getByLabel('New playlist').fill('Concert'); await box.getByRole('button', { name: 'Create' }).click(); await shot(page, 'score-sheet'); await done();
      await more('Quiet'); await box.getByLabel('New tag').fill('Piano solo'); await box.getByRole('button', { name: 'Add tag' }).click(); await box.getByRole('button', { name: 'Loud', exact: true }).click(); await box.getByRole('switch', { name: 'Concert' }).click(); await done();
      await page.getByRole('button', { name: 'Favorite: Étude 2' }).click();
      const only = page.getByRole('group', { name: 'Show only' }); await shot(page, 'library-tags'); await only.getByRole('button', { name: /^Loud/ }).click(); assert.deepEqual(await titles(), ['Quiet', 'Storm']); await only.getByRole('button', { name: /^Piano solo/ }).click(); assert.deepEqual(await titles(), ['Quiet']);
      await only.getByRole('button', { name: /^Loud/ }).click(); await only.getByRole('button', { name: /^Piano solo/ }).click(); await only.getByRole('button', { name: 'Favorites' }).click(); assert.deepEqual(await titles(), ['Étude 2']); await only.getByRole('button', { name: 'Favorites' }).click();
      await only.getByRole('button', { name: 'Edit tags' }).click(); await box.getByLabel('Name of the tag Loud').fill('Fast'); await box.getByLabel('Name of the tag Loud').blur(); await box.getByRole('button', { name: 'Remove the tag Piano solo' }).click(); await done(); assert.deepEqual(await page.locator('.tags').allTextContents(), ['Fast', 'Fast']);
      // Playlists: add, drag into order, and play one after another, past a score with no notes.
      await page.getByRole('radio', { name: 'Playlists' }).click(); await page.getByRole('button', { name: /^Concert/ }).click(); assert.deepEqual(await titles(), ['Storm', 'Quiet']);
      await page.getByRole('button', { name: 'Add scores' }).click(); await box.getByRole('switch', { name: /^Empty/ }).click(); await box.getByRole('switch', { name: /^Étude 2/ }).click(); await done(); assert.deepEqual(await titles(), ['Storm', 'Quiet', 'Empty', 'Étude 2']);
      const grip = async (t) => { const r = await page.getByRole('button', { name: `Move ${t},` }).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; }, [gx, gy] = await grip('Étude 2'), [, ty] = await grip('Storm');
      await page.mouse.move(gx, gy); await page.mouse.down(); await page.mouse.move(gx, gy - 60, { steps: 4 }); await page.mouse.move(gx, ty - 12, { steps: 6 }); await page.waitForTimeout(250); await shot(page, 'playlist-drag'); await page.mouse.up(); await page.waitForTimeout(50); assert.deepEqual(await titles(), ['Étude 2', 'Storm', 'Quiet', 'Empty']);
      await page.getByRole('button', { name: 'Move Empty,' }).press('ArrowUp'); assert.deepEqual(await titles(), ['Étude 2', 'Storm', 'Empty', 'Quiet']); await shot(page, 'playlist');
      const on = (t) => page.waitForFunction((x) => document.querySelector('header .title')?.value === x, t);
      await page.getByRole('button', { name: 'Play all' }).click(); await on('Étude 2'); await on('Storm'); await shot(page, 'playlist-playing'); await on('Quiet'); await page.getByText('4 of 4').waitFor();
      await page.getByRole('button', { name: 'Previous in the playlist' }).click(); await on('Empty'); await reachable(page, 'playlist'); await page.getByRole('button', { name: 'Next in the playlist' }).click(); await on('Quiet');
      // One Back leaves the score, one more the playlist.
      await page.goBack(); await page.getByRole('button', { name: 'Play all' }).waitFor(); await page.goBack(); await page.getByRole('button', { name: 'New arrangement' }).waitFor();
      // A backup has it all, and a different device gets it back.
      const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Back up all' }).click()]), kept = JSON.parse(readFileSync(await d.path(), 'utf8')); assert.deepEqual(kept.playlists[0].scores, ['s2', 's1', 's4', 's3']);
      await page.evaluate(async () => { localStorage.clear(); await new Promise((ok) => { const r = indexedDB.open('sharp', 1); r.onsuccess = () => { const t = r.result.transaction('scores', 'readwrite'); t.objectStore('scores').clear(); t.oncomplete = () => { r.result.close(); ok(); }; }; }); });
      await page.reload(); await page.getByRole('button', { name: 'Start an arrangement' }).waitFor(); await bring(kept); await page.getByText('Brought in 5').waitFor(); assert.deepEqual(await page.locator('.tags').allTextContents(), ['Fast', 'Fast']);
      await page.reload(); await page.getByRole('radio', { name: 'Playlists' }).click(); await page.getByRole('button', { name: /^Concert/ }).click(); assert.deepEqual(await titles(), ['Étude 2', 'Storm', 'Empty', 'Quiet']);
      // Deleting a score takes it out of the playlist; deleting the playlist leaves the scores.
      await page.goBack(); await page.getByRole('radio', { name: 'Scores' }).click(); await more('Storm'); await box.getByRole('button', { name: 'Delete' }).click(); await box.getByRole('button', { name: 'Delete' }).click(); assert.equal((await titles()).length, 4);
      await page.getByRole('radio', { name: 'Playlists' }).click(); await page.getByRole('button', { name: /^Concert/ }).click(); assert.equal((await titles()).length, 3); await page.getByRole('button', { name: 'Delete this playlist' }).click(); await box.getByRole('button', { name: 'Delete' }).click(); await page.getByRole('button', { name: 'Create' }).waitFor(); await page.getByRole('radio', { name: 'Scores' }).click(); assert.equal((await titles()).length, 4);
      return errors;
    },
    async heading() {
      const { page, errors } = await start({}, 'Main theme');
      await page.getByRole('button', { name: /^Edit title/ }).click(); const box = page.getByRole('dialog');
      for (const [k, v] of [['Subtitle', 'From the movie'], ['Composer', 'C. Major'], ['Arranged by', 'A. Player'], ['Words by', 'W. Riter'], ['Notes for the player', 'Play it slowly, with plenty of pedal.\nRepeat if you like.'], ['Copyright, at the foot of the page', '© A. Player']]) await box.getByLabel(k, { exact: true }).fill(v);
      await shot(page, 'heading-sheet'); await box.getByRole('button', { name: 'Done' }).click();
      let s = await saved(page); assert.equal(s.composer, 'C. Major'); assert.deepEqual(s.head, { subtitle: 'From the movie', arranger: 'A. Player', lyricist: 'W. Riter', notes: 'Play it slowly, with plenty of pedal.\nRepeat if you like.', copyright: '© A. Player' });
      for (const t of ['From the movie', 'C. Major', 'Arranged by A. Player', 'Words by W. Riter', '© A. Player']) await page.locator('.paper').getByText(t, { exact: true }).waitFor();
      await page.evaluate(() => playPhrase([[72, 1], [74, 1], [76, 2]], 120)); await written(page); await page.locator('header').getByRole('button', { name: 'Undo' }).click(); s = await saved(page); assert.equal(s.head.arranger, 'A. Player');
      await page.getByRole('button', { name: 'Redo' }).click(); await shot(page, 'heading');
      await page.getByRole('button', { name: 'Print or export' }).click(); const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as PDF' }).click()]); if (shots) require('node:fs').copyFileSync(await d.path(), join(shots, 'heading.pdf'));
      await page.getByRole('button', { name: 'All arrangements' }).click(); await page.setInputFiles('input[type=file]', { name: 'b.pdf', mimeType: 'application/pdf', buffer: readFileSync(await d.path()) }); await page.getByRole('button', { name: 'Show the score' }).click();
      const b = await saved(page); assert.equal(b.title, 'Main theme'); assert.equal(b.composer, 'C. Major'); assert.equal(b.head.subtitle, 'From the movie'); assert.equal(b.head.arranger, 'A. Player');
      return errors;
    },
    // What ArrangeMe asks for: names, the whole copyright notice on page 1, no empty measures.
    async publish() {
      const { page, ctx, errors } = await start({}, 'Harbor theme'), box = page.getByRole('dialog', { name: 'Get ready to publish' }), notice = 'HARBOR THEME\nWords and Music by C. Major\nCopyright © 1999 Made-Up Songs, Invented Music Co. and Several Other Publishers Nobody Has Heard Of, Whose Names Go On\nAll Rights Administered by Nobody Publishing\nInternational Copyright Secured   All Rights Reserved';
      await page.evaluate(() => playPhrase([[72, 1], [74, 1], [76, 2]], 120)); await written(page); const measures = (await saved(page)).measures;
      await page.getByRole('button', { name: 'Print or export' }).click(); await page.getByRole('button', { name: /^Get ready to publish/ }).click(); await box.waitFor();
      assert.equal(await box.getByRole('link', { name: 'Search songs on ArrangeMe' }).getAttribute('href'), 'https://www.arrangeme.com/search');
      await box.getByRole('button', { name: 'Save the PDF' }).click(); assert.equal(await box.getByRole('alert').innerText(), 'Add the composer, who arranged it and the copyright notice first.');
      await box.getByLabel('Composer', { exact: true }).fill('C. Major'); await box.getByLabel('Arranged by', { exact: true }).fill('A. Player');
      await box.getByLabel('Copyright notice', { exact: true }).fill('Made-Up Songs'); await box.getByLabel('Arranged by', { exact: true }).focus(); await box.getByText('doesn’t look like a full notice').waitFor();
      await box.getByLabel('Copyright notice', { exact: true }).fill(notice); await box.getByLabel('Arranged by', { exact: true }).focus(); await box.getByText('doesn’t look like a full notice').waitFor({ state: 'detached' }); assert.equal(await box.getByRole('alert').count(), 0, 'it stops asking once it is filled in'); await shot(page, 'publish');
      await box.getByRole('button', { name: 'Remove' }).click(); const s = await saved(page); assert.ok(s.measures < measures); assert.equal(s.head.copyright, notice);
      const [d] = await Promise.all([page.waitForEvent('download'), box.getByRole('button', { name: 'Save the PDF' }).click()]); await box.getByRole('status').waitFor(); assert.equal(d.suggestedFilename(), 'Harbor theme.pdf'); await box.getByRole('status').scrollIntoViewIfNeeded(); await shot(page, 'publish-saved');
      const raw = readFileSync(await d.path()); assert.ok(!raw.includes('/Encrypt')); if (shots) require('node:fs').writeFileSync(join(shots, 'publish.pdf'), raw);
      await box.getByRole('radio', { name: 'My own or public domain' }).click(); assert.equal(await box.getByRole('link', { name: 'Search songs on ArrangeMe' }).count(), 0);
      for (const [width, height] of [[360, 780], [1280, 800]]) { await page.setViewportSize({ width, height }); assert.ok(await box.evaluate((b) => [b, ...b.querySelectorAll('button,p,a')].every((q) => q.scrollWidth <= q.clientWidth + 1)), 'fits ' + width); if (width === 360) await shot(page, 'publish-360'); }
      // The notice is not taken for music or names when the PDF is opened again.
      await box.getByRole('button', { name: 'Close' }).click(); await page.getByRole('button', { name: 'All arrangements' }).click(); await page.setInputFiles('input[type=file]', { name: 'b.pdf', mimeType: 'application/pdf', buffer: raw }); await page.getByRole('button', { name: 'Show the score' }).click();
      const b = await saved(page); assert.deepEqual([b.title, b.composer, b.head.arranger, b.measures, b.events.length], ['Harbor theme', 'C. Major', 'A. Player', s.measures, s.events.length]); assert.equal(b.head.notes, undefined);
      await ctx.close(); return errors;
    },
    // Every kind of bar line, in a PDF and back.
    async barlines() {
      const { page, errors } = await start(); await page.getByRole('button', { name: 'All arrangements' }).click();
      const signs = [['double', 0], ['repeatStart', 2], ['repeatEnd', 3], ['repeatStart', 4], ['repeatEnd', 5], ['final', 6]].map(([kind, m]) => ({ kind, m }));
      const events = [...Array(8 * 8)].flatMap((_, i) => [{ id: 'r' + i, v: 0, start: i * 240, dur: 240, notes: [{ p: 72 + (i * 5) % 12 }] }, ...(i % 2 ? [] : [{ id: 'l' + i, v: 2, start: i * 240, dur: 480, notes: [{ p: 48 + (i * 5) % 12 }] }])]);
      const score = { format: 1, id: 'lines', title: 'Lines', composer: 'Demo', measures: 8, times: [{ m: 0, num: 4, den: 4 }], keys: [{ m: 0, fifths: 0 }], tempos: [{ m: 0, bpm: 90 }], events, signs, created: 1, updated: 1 };
      await page.setInputFiles('input[type=file]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(score)) }); await page.getByText('Lines', { exact: true }).click(); await page.locator('.system').first().waitFor();
      // Lines that stand together keep at least 0.3 of a staff space clear between them.
      const gaps = await page.evaluate(() => [...document.querySelectorAll('.system svg')].flatMap((s) => { const l = [...new Map([...s.querySelectorAll('rect')].filter((r) => +r.getAttribute('height') > 39 && +r.getAttribute('width') <= 5).map((r) => [+r.getAttribute('x'), +r.getAttribute('width')])).entries()].sort((a, b) => a[0] - b[0]); return l.slice(1).map(([x], i) => x - l[i][0] - l[i][1]).filter((g) => g > 0 && g < 9); }));
      assert.ok(gaps.length >= 6, 'close pairs: ' + gaps.length); assert.ok(Math.min(...gaps) >= 3, 'closest lines: ' + gaps);
      await page.getByRole('button', { name: 'Print or export' }).click(); const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as PDF' }).click()]);
      await page.getByRole('button', { name: 'All arrangements' }).click(); await page.setInputFiles('input[type=file]', { name: 'b.pdf', mimeType: 'application/pdf', buffer: readFileSync(await d.path()) }); await page.getByRole('button', { name: 'Show the score' }).click();
      const back = await saved(page), list = (l) => l.map((x) => x.kind + x.m).sort(); assert.deepEqual(list(back.signs ?? []), list(signs)); assert.equal(back.events.length, events.length);
      return errors;
    },
    async running() {
      const { page, errors } = await start({ viewport: { width: 800, height: 1280 } }, 'Main theme');
      // Upright, the bar takes two rows: the size buttons line up with the second one.
      await page.getByRole('button', { name: 'Bigger music' }).click();
      const line = await page.evaluate(() => ['Settings', 'Smaller music', 'Bigger music', 'Play'].map((k) => { const r = document.querySelector(`header [aria-label="${k}"],header .btn.${k.toLowerCase().replace(/ .*/, '')}`).getBoundingClientRect(); return [r.top, r.bottom, r.right].map(Math.round); }));
      assert.deepEqual(line[1].slice(0, 2), line[0].slice(0, 2)); assert.deepEqual(line[2].slice(0, 2), line[0].slice(0, 2)); assert.equal(line[2][2], line[3][2], 'both rows end at the same edge');
      await page.evaluate(() => playPhrase([[72, 1], [74, 1], [76, 2]], 120)); await written(page); for (let i = 0; i < 24; i++) await page.getByRole('button', { name: 'Add 4 measures' }).click();
      await page.getByRole('button', { name: /^Edit title/ }).click(); await page.getByRole('dialog').getByLabel('Composer', { exact: true }).fill('C. Major'); await page.getByRole('dialog').getByLabel(/^Copyright/).fill('© C. Major');
      await page.getByRole('button', { name: /^Header and footer/ }).click();
      const box = page.getByRole('dialog', { name: 'Header and footer' }), side = (k) => box.getByLabel(k, { exact: true });
      await side('Left').fill('A very long line of words that would run into the page number if nothing kept it back [title]');
      await side('Middle').fill('千と千尋'); await box.getByRole('switch', { name: 'Show the header on the first page too' }).click();
      await box.getByRole('radio', { name: 'Footer (bottom)' }).click(); await side('Middle').focus(); await page.keyboard.type('Page');
      await box.getByRole('button', { name: 'Page number', exact: true }).click(); await page.keyboard.type(' of '); await box.getByRole('button', { name: 'Number of pages' }).click();
      assert.equal(await side('Middle').inputValue(), 'Page [page] of [pages]'); await box.locator('.mini').nth(1).getByText(/^Page 2 of \d+$/).waitFor();
      await box.getByRole('switch', { name: 'Italic' }).click(); await box.getByRole('radio', { name: 'Large' }).click(); await box.getByRole('switch', { name: /^Start new/ }).click(); await shot(page, 'running');
      await box.getByRole('button', { name: 'Done' }).click();
      const s = await saved(page); assert.equal(s.running.footer.middle, 'Page [page] of [pages]'); assert.equal(s.running.footer.size, 13); assert.equal(s.running.header.first, true); assert.equal(s.running.header.right, '[page]');
      await page.locator('header').getByRole('button', { name: 'Undo' }).click(); const now = await saved(page); assert.equal(now.running.footer.italic, true, 'undo leaves it alone');
      await page.getByRole('button', { name: 'Print or export' }).click(); const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as PDF' }).click()]);
      if (shots) require('node:fs').copyFileSync(await d.path(), join(shots, 'running.pdf'));
      const raw = readFileSync(await d.path()), text = raw.toString('latin1'), count = +text.match(/\/Count (\d+)/)[1]; assert.ok(count > 1);
      const pages = [...text.matchAll(/\/FlateDecode\/Length (\d+)>>\nstream\n/g)].map((m) => require('node:zlib').inflateSync(raw.subarray(m.index + m[0].length, m.index + m[0].length + +m[1])).toString('latin1')).filter((x) => /^1 0 0 -1 0/.test(x));
      assert.equal(pages.length, count); for (const p of pages) assert.equal(p.split('/Pagination').length, 3, 'a header and a footer on every page');
      // The browser's printing gets the same lines.
      await page.evaluate(() => { window.print = () => { window.rules = [...document.querySelectorAll('style')].map((e) => e.textContent).join(''); }; });
      await page.getByRole('button', { name: 'Print or export' }).click(); await page.getByRole('button', { name: 'Print', exact: true }).click(); await page.waitForFunction(() => window.rules); assert.match(await page.evaluate(() => window.rules), /"Page " counter\(page\) " of " counter\(pages\)/);
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      // Opening the PDF again does not take them for music or for the title.
      await page.getByRole('button', { name: 'All arrangements' }).click(); await page.setInputFiles('input[type=file]', { name: 'b.pdf', mimeType: 'application/pdf', buffer: raw }); await page.getByRole('button', { name: 'Show the score' }).click();
      const b = await saved(page); assert.equal(b.title, 'Main theme'); assert.equal(b.composer, 'C. Major'); assert.equal(b.head?.notes, undefined); assert.equal(b.measures, now.measures);
      return errors;
    },
    async pdf() {
      const { page, errors } = await start({}, 'Étude for a very long evening with far too many words in its title to fit on one line');
      await page.evaluate(() => playPhrase([[72, 1], [74, .5], [76, .5], [79, 1], [76, 1], [77, 2], [72, 2]], 120)); await written(page);
      await page.getByRole('button', { name: 'Add 4 measures' }).click();
      const open = () => page.getByRole('button', { name: 'Print or export' }).click();
      const save = async () => { await open(); const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as PDF' }).click()]); await page.getByText('PDF saved').waitFor(); return { name: d.suggestedFilename(), path: await d.path() }; };
      const a = await save(), raw = readFileSync(a.path, 'latin1'), was = await saved(page);
      assert.match(a.name, /^Étude .*\.pdf$/); assert.ok(raw.startsWith('%PDF-1.5') && raw.trimEnd().endsWith('%%EOF')); assert.match(raw, /\/Count 1\b/);
      // Every object is where the index says it is.
      const at = +raw.match(/startxref\n(\d+)/)[1]; assert.equal(raw.slice(at, at + 4), 'xref');
      [...raw.slice(at).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => assert.ok(raw.slice(+m[1]).startsWith(`${i + 1} 0 obj`), 'object ' + (i + 1)));
      // Letters the built-in shapes lack must not stop it.
      await page.getByLabel('Title', { exact: true }).fill('千と千尋の神隠し'); await page.getByLabel('Title', { exact: true }).blur(); const jp = await save(); assert.match(readFileSync(jp.path, 'latin1'), /Subtype\/Image/);
      if (shots) for (const [n, f] of [['own', a], ['own-jp', jp]]) require('node:fs').copyFileSync(f.path, join(shots, n + '.pdf'));
      // It opens again with the same music in it.
      await page.getByRole('button', { name: 'All arrangements' }).click(); await page.setInputFiles('input[type=file]', { name: 'back.pdf', mimeType: 'application/pdf', buffer: readFileSync(a.path) });
      await page.getByRole('button', { name: 'Show the score' }).click(); const back = await saved(page);
      assert.deepEqual(lane(back, 0), lane(was, 0)); assert.deepEqual(back.events.map((e) => e.notes[0].p), was.events.map((e) => e.notes[0].p)); assert.equal(back.measures, was.measures);
      return errors;
    },
    async dark() {
      const { page, errors } = await start({ colorScheme: 'dark' }, 'Night');
      await hand(page, 'Both hands, sorted onto both staves');
      await page.evaluate(() => playPhrase([[[36, 84], 1], [[40, 81], .5], [[43, 79], .5], [[48, 60], 1], [[36, 86], 1]], 100)); await written(page);
      await page.keyboard.press('Control+a'); await page.getByRole('button', { name: 'Color' }).click(); await page.getByRole('button', { name: 'Blue' }).click(); await page.keyboard.press('Escape');
      // Every line, stem and sign has to stand out from the page, whatever the drawing library thinks its color is.
      const faint = () => page.evaluate(() => {
        const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const lum = (c) => { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const [r, q, b, a] = g.getImageData(0, 0, 1, 1).data; if (!a) return null; const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(q) + 0.0722 * f(b); };
        const paper = lum(getComputedStyle(document.querySelector('.paper')).backgroundColor), out = new Set();
        for (const e of document.querySelectorAll('.ink path,.ink rect,.ink text')) { const c = getComputedStyle(e); for (const k of ['fill', 'stroke']) { if (c[k] === 'none' || (k === 'stroke' && (e.tagName === 'text' || !parseFloat(c.strokeWidth)))) continue; const l = lum(c[k]); if (l === null) continue; if ((Math.max(l, paper) + 0.05) / (Math.min(l, paper) + 0.05) < 4.5) out.add(`${k} ${c[k]} ${e.parentElement.getAttribute('class')}`); } }
        return [...out];
      });
      assert.deepEqual(await faint(), []); await shot(page, 'dark');
      return errors;
    },
    async sizes() {
      const { page, ctx, errors } = await start({ isMobile: true }, 'Zoom');
      const cdp = await ctx.newCDPSession(page), staff = () => page.evaluate(() => document.querySelector('.system').getBoundingClientRect().height);
      const pinch = async (x, y, k) => {
        const a = k > 1 ? 50 : 50 / k, at = (d) => [{ x: x - d, y, id: 0 }, { x: x + d, y, id: 1 }], send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
        await send('touchStart', at(a)); for (let i = 1; i <= 10; i++) { await send('touchMove', at(a * (1 + ((k - 1) * i) / 10))); await page.waitForTimeout(16); } await send('touchEnd', []); await page.waitForTimeout(300);
      };
      const scale = () => page.evaluate(() => visualViewport.scale), h0 = await staff();
      // Fingers on the buttons must not blow up the page, which nothing in the music could undo.
      const dock = await page.locator('.dock').boundingBox(); await pinch(300, dock.y + dock.height - 30, 1.8); assert.equal(await scale(), 1); assert.equal(await staff(), h0);
      await pinch(500, 250, 1.6); assert.equal(await scale(), 1); const h1 = await staff(); assert.ok(h1 > h0 * 1.4, 'pinching makes the music bigger');
      await page.getByRole('button', { name: 'Smaller music' }).click(); assert.ok(await staff() < h1);
      await pinch(500, 250, 0.5); assert.ok(await staff() < h0);
      await page.getByRole('button', { name: 'Normal size' }).click(); assert.ok(Math.abs(await staff() - h0) < 1);
      // Adding measures, where the music ends.
      await page.getByRole('button', { name: 'Add a measure' }).click(); assert.equal((await saved(page)).measures, 9);
      await page.getByRole('button', { name: 'Add 4 measures' }).click(); assert.equal((await saved(page)).measures, 13);
      // A tap moves the marker and leaves the drawn music alone.
      await page.evaluate(() => { window.redrawn = 0; new MutationObserver((l) => { redrawn += l.length; }).observe(document.querySelector('.music'), { childList: true, subtree: true, attributes: true }); document.querySelectorAll('.overlay').forEach((o) => { o.dataset.o = '1'; }); });
      await page.waitForTimeout(100); await page.evaluate(() => { redrawn = 0; });
      const box = await page.locator('.system').first().boundingBox(); await page.touchscreen.tap(box.x + 400, box.y + 80); await page.waitForTimeout(500);
      const other = await page.evaluate(() => redrawn); assert.ok(other <= 4, `a tap changed ${other} things in the music`);
      assert.match(await page.evaluate(() => getComputedStyle(document.querySelector('.music')).webkitTapHighlightColor), /rgba\(0, 0, 0, 0\)/);
      await reachable(page, 'sizes'); await shot(page, 'sizes');
      return errors;
    },
    async organ() {
      const { page, errors } = await start({}, 'Toccata', 'Pipe organ');
      assert.equal((await saved(page)).parts[0].inst, 'organ');
      await page.waitForFunction(() => performance.getEntriesByType('resource').some((r) => /sounds\/organ\..*snd/.test(r.name) && r.responseEnd));
      await page.waitForTimeout(500); await page.evaluate(() => { heard.length = 0; });
      await hand(page, 'Pedals');
      await page.evaluate(() => playPhrase([[36, 2], [43, 2]], 120)); await written(page);
      let s = await saved(page); assert.deepEqual(lane(s, 4), [[0, 960], [960, 960]]);
      assert.ok((await page.evaluate(() => heard)).every((x) => x.loop), 'organ notes must sustain');
      // It lands on the staff the player says it was for.
      await page.getByRole('radio', { name: 'Left hand', exact: true }).click(); s = await saved(page); assert.equal(lane(s, 2).length, 2); assert.equal(lane(s, 4).length, 0);
      await page.getByRole('radio', { name: 'Pedals', exact: true }).first().click(); s = await saved(page); assert.equal(lane(s, 4).length, 2);
      // Both hands go on the manuals, never the pedals. Tapping the top staff moves there first.
      const box = await page.locator('.system').first().boundingBox();
      await page.mouse.click(box.x + 210, box.y + 70);
      assert.equal(await inHand(page), 'Right hand, voice 1');
      await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
      await hand(page, /Both hands/);
      await page.evaluate(() => playPhrase([[[48, 55, 72, 76], 2], [[47, 55, 74, 79], 2]], 120)); await written(page);
      s = await saved(page); assert.equal(lane(s, 0).length, 2); assert.equal(lane(s, 2).length, 2); assert.equal(lane(s, 4).length, 2);
      await reachable(page, 'organ'); await shot(page, 'organ');
      return errors;
    },
    async guitar() {
      const { page, errors } = await start({}, 'Campfire', 'Acoustic guitar');
      await input(page, 'Note by note');
      await page.getByRole('button', { name: 'On-screen piano' }).click();
      const fret = (s, f) => page.locator(`.frets [data-s="${s}"]`).nth(f);
      for (const [s, f] of [[5, 3], [4, 2], [1, 5], [0, 3]]) { const b = await fret(s, f).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); }
      let s = await saved(page);
      assert.deepEqual(s.events.map((e) => [e.notes[0].p, e.notes[0].str]), [[43, 5], [47, 4], [64, 1], [67, 0]]);
      const tab = () => page.evaluate(() => [...document.querySelectorAll('.ink text')].map((t) => t.textContent).filter((t) => /^\d+$/.test(t) && t.length < 3).join());
      assert.match(await tab(), /3,2,5,3/);
      // The same note on another string.
      const heads = await page.evaluate(() => { const svg = document.querySelector('.ink svg'); return [...svg.querySelectorAll('text')].filter((t) => t.textContent === '5').map((t) => { const r = t.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); });
      await page.mouse.click(...heads.at(-1));
      await page.getByLabel('String', { exact: true }).selectOption({ label: '3, fret 9' }); s = await saved(page); assert.equal(s.events[2].notes[0].str, 2);
      assert.match(await tab(), /3,2,9,3/);
      await reachable(page, 'guitar'); await shot(page, 'guitar');
      return errors;
    },
    async band() {
      const { page, errors } = await start({}, 'Main theme');
      await page.evaluate(() => playPhrase([[72, 1], [74, 1], [76, 1], [77, 1]], 120)); await written(page);
      await page.keyboard.press('Control+a'); await page.getByRole('button', { name: 'Copy', exact: true }).click();
      const open = () => page.getByTitle(/^Instruments/).click(), close = () => page.getByRole('button', { name: 'Close' }).click();
      const add = async (label) => { await page.getByLabel('Instrument to add').selectOption({ label }); await page.getByRole('button', { name: 'Add', exact: true }).click(); };
      await open(); await add('Violin'); await add('Bass guitar'); await add('Violin'); await shot(page, 'instruments');
      let s = await saved(page); assert.deepEqual(s.parts.map((p) => p.inst), ['piano', 'violin', 'bass', 'violin']);
      // Paste the tune onto the second violin, one staff lower than the bass.
      await page.getByRole('button', { name: 'Violin 1', exact: true }).click(); await close();
      await page.keyboard.press('Escape'); for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
      await page.getByRole('button', { name: 'Paste', exact: true }).click();
      s = await saved(page); assert.equal(lane(s, 4).length, 4); assert.equal(lane(s, 0).length, 4);
      // Everything stays with its instrument when they are moved, removed and brought back.
      await open(); await page.getByRole('button', { name: 'Move Violin 1 up' }).click();
      s = await saved(page); assert.deepEqual([lane(s, 0).length, lane(s, 2).length], [4, 4]);
      await page.getByRole('button', { name: 'Remove Violin 1' }).click(); s = await saved(page); assert.equal(s.events.length, 4);
      await close(); await page.locator('header').getByRole('button', { name: 'Undo' }).click(); s = await saved(page); assert.equal(s.events.length, 8);
      // A piano part with two hands in use keeps both when it becomes a flute.
      await open(); await page.getByRole('button', { name: 'Violin 1', exact: true }).click(); await page.getByLabel('Instrument', { exact: true }).selectOption({ label: 'Flute' });
      s = await saved(page); assert.equal(s.parts[0].inst, 'flute'); assert.equal(lane(s, 0).length, 4);
      await close(); await page.evaluate(() => { heard.length = 0; }); await page.keyboard.press('Home'); await page.getByRole('button', { name: 'Play', exact: true }).click(); await page.waitForTimeout(1500);
      const h = await page.evaluate(() => heard); assert.ok(h.some((x) => x.loop) && h.some((x) => x.loop === false) && !h.some((x) => x.tone), 'flute and piano together: ' + JSON.stringify(h));
      await page.getByRole('button', { name: 'Stop' }).click();
      await reachable(page, 'band'); await shot(page, 'band');
      await page.getByRole('button', { name: 'Print or export' }).click(); await page.getByLabel('Include', { exact: true }).selectOption({ label: 'Only Flute' });
      await page.evaluate(() => { window.print = () => { window.rows = document.querySelector('.ink').querySelectorAll('.vf-clef').length; }; });
      await page.getByRole('button', { name: 'Print', exact: true }).click(); await page.waitForFunction(() => window.rows !== undefined); assert.equal(await page.evaluate(() => window.rows), 1);
      return errors;
    },
    async chords() {
      const { page, ctx, errors } = await start({}, 'Named'); const box = page.getByRole('textbox', { name: 'Chord' }), next = page.getByRole('button', { name: 'Next beat' });
      await input(page, 'Note by note'); await page.evaluate(() => playPhrase([[[60, 64, 67], .3], [[62, 66, 69], .3], [67, .3], [60, .3]], 120));
      await page.waitForTimeout(200); await page.getByRole('button', { name: 'Symbols' }).click(); await page.getByRole('radio', { name: 'Chords' }).click();
      const idea = page.locator('.symbols form .btn').first(); assert.equal(await idea.innerText(), 'C'); await idea.click(); assert.equal(await box.inputValue(), 'C');
      await next.click(); await box.fill('bbm7'); await page.keyboard.press('Enter'); await box.fill('nonsense'); await next.click(); await page.getByText(/doesn’t know that chord/).waitFor();
      await box.fill('d/f#'); await next.click(); let s = await saved(page); assert.deepEqual(s.chords, [{ t: 0, name: 'C' }, { t: 480, name: 'Bbm7' }, { t: 960, name: 'D/F#' }]);
      const drawn = () => page.evaluate(() => [...document.querySelectorAll('.system text')].map((t) => t.textContent)); for (const x of ['C', 'B♭m7', 'D/F♯']) assert.ok((await drawn()).includes(x), x); await shot(page, 'chords');
      await page.getByRole('button', { name: 'Beat before' }).click(); await box.fill(''); await next.click(); assert.equal((await saved(page)).chords.length, 2);
      await page.getByRole('button', { name: 'Undo' }).click(); assert.equal((await saved(page)).chords.length, 3); await ctx.close(); return errors;
    },
    async lyrics() {
      const { page, ctx, errors } = await start({ viewport: { width: 1280, height: 430 }, isMobile: true }, 'Sung'); const words = page.getByRole('textbox', { name: 'Lyrics' });
      await input(page, 'Note by note'); await page.evaluate(() => playPhrase([60, 62, 64, 65, 67].map((p) => [p, .3]), 120));
      await page.waitForTimeout(200); await page.getByRole('button', { name: 'Symbols' }).click(); await page.getByRole('radio', { name: 'Lyrics' }).click();
      await words.tap(); await words.pressSequentially('A-ma-zing grace_ extra'); await page.getByText(/last syllable has no note/).waitFor();
      let s = await saved(page); assert.deepEqual(s.events.map((e) => e.lyrics[0]), ['A-', 'ma-', 'zing', 'grace', '_']); await shot(page, 'lyrics');
      // The bar comes back once the words are done, and Close must not move away from under the finger.
      await page.getByRole('button', { name: 'Close' }).tap(); await page.locator('.symbols').waitFor({ state: 'detached' }); await page.locator('.dock').waitFor();
      // Everything typed in one go is one step.
      await page.getByRole('button', { name: 'Undo' }).click(); s = await saved(page); assert.ok(s.events.length === 5 && !s.events.some((e) => e.lyrics)); await ctx.close(); return errors;
    },
    async clarinet() {
      const { page, ctx, errors } = await start({}, 'Reads higher', 'Clarinet'); await input(page, 'Note by note'); await page.evaluate(() => playPhrase([[60, .3]], 120)); await page.waitForTimeout(200);
      let s = await saved(page); assert.deepEqual([s.parts[0].transposed, s.events[0].notes[0].p], [true, 60]); const y = () => page.evaluate(() => document.querySelector('.vf-notehead').getBoundingClientRect().y - document.querySelector('.system').getBoundingClientRect().y), high = await y(); await shot(page, 'clarinet');
      await page.getByTitle(/^Instruments/).click(); await page.getByText(/way the player reads it \(in B♭\)/).click(); await page.getByRole('button', { name: 'Close' }).click();
      assert.ok(await y() > high + 3, 'the note goes down a step'); s = await saved(page); assert.deepEqual([s.parts[0].transposed, s.events[0].notes[0].p], [undefined, 60]); await ctx.close(); return errors;
    },
    // A beat built up a drum at a time, on the keyboard and then on the pads.
    async drums() {
      const { page, ctx, errors } = await start({}, 'Low tide', 'Drum set'), hits = async () => (await saved(page)).events.map((e) => [e.start, e.dur, e.notes.map((n) => n.p).join('+')]);
      const button = (name) => page.getByRole('button', { name, exact: true }), pad = (name) => page.locator('.pads > div').filter({ has: page.locator('b', { hasText: new RegExp('^' + name + '$') }) });
      const toStart = async () => { const b = await page.locator('.system').first().boundingBox(); await page.mouse.click(b.x + 6, b.y + b.height / 2); await page.waitForTimeout(150); };
      await page.evaluate(() => playPhrase(Array.from({ length: 8 }, () => [66, .5]), 100, 8)); await written(page);
      assert.deepEqual(await hits(), Array.from({ length: 8 }, (_, i) => [i * 240, 240, '42']));
      assert.equal(await page.getByText('Split held notes').count(), 0); await page.waitForTimeout(300);
      await page.keyboard.press('Home'); await toStart(); await page.evaluate(() => playPhrase([[60, 1], [62, 1], [60, 1], [62, 1]], 100, 8)); await page.getByText('4 notes written.').waitFor();
      const beat = Array.from({ length: 8 }, (_, i) => [i * 240, 240, i % 4 === 0 ? '36+42' : i % 4 === 2 ? '38+42' : '42']); assert.deepEqual(await hits(), beat, 'the hi-hat stays');
      await shot(page, 'drums');
      // Pads, note by note, on the next measure. Two drums at once with Build chord.
      await page.getByRole('button', { name: 'Close' }).click(); await input(page, 'Note by note'); await button('On-screen drums').click();
      await page.getByRole('button', { name: 'Quarter note' }).click(); await button('Build chord').click(); await pad('Crash').click(); await pad('Kick').click(); await button('Write chord').click(); await button('Build chord').click();
      await pad('Snare').click(); await button('More drums').click(); await pad('Cowbell').click();
      assert.deepEqual((await hits()).slice(8), [[1920, 480, '36+49'], [2400, 480, '38'], [2880, 480, '56']]); await shot(page, 'drum-pads');
      // One hit can become another drum, by name or a step at a time.
      const last = async () => { const b = await page.locator('.vf-notehead').nth(15).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); }; await last();
      await page.getByLabel('Drum', { exact: true }).selectOption({ label: 'Mid tom' }); await button('Next drum up').click();
      assert.equal((await hits()).at(-1)[2], '48'); assert.equal(await page.getByLabel('Drum', { exact: true }).inputValue(), '48'); await button('Done').click();
      // Out to a PDF and back.
      const made = await saved(page); await button('Print or export').click(); const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /^Save as PDF/ }).click()]), pdf = readFileSync(await d.path());
      await button('Print or export').click(); const [m] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.getByRole('button', { name: /^Audio/ }).click()]), mp3 = readFileSync(await m.path());
      const loud = await page.evaluate(async (b64) => { const x = (await new OfflineAudioContext(1, 1, 44100).decodeAudioData(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer)).getChannelData(0), at = (t) => { let q = 0; for (let i = 0; i < 4410; i++) q = Math.max(q, Math.abs(x[Math.round(t * 44100) + i])); return q; }; return [at(.1), at(.7), x.length / 44100]; }, mp3.toString('base64'));
      assert.ok(loud[0] > .3 && loud[1] > .3 && loud[2] > 4.5, String(loud));
      await page.getByRole('button', { name: 'Close' }).click(); await button('All arrangements').click();
      await page.locator('input[type=file]').first().setInputFiles({ name: 'Beat.pdf', mimeType: 'application/pdf', buffer: pdf }); await page.getByRole('button', { name: 'Show the score' }).click(); await page.locator('.system').first().waitFor();
      const s = await saved(page); assert.notEqual(s.id, made.id); assert.deepEqual(s.parts, [{ inst: 'drums' }]); assert.deepEqual(s.events.map((e) => e.notes.map((n) => n.p)), made.events.map((e) => e.notes.map((n) => n.p)));
      await ctx.close(); return errors;
    },
    // A stand-in for YouTube: a clock that can be started, moved and slowed, and is as late to say so as the real one.
    async video() {

      let asked = 0; const { page, ctx, errors } = await start({}, 'Harbor theme'), button = (name) => page.getByRole('button', { name, exact: true });
      await ctx.route('https://www.youtube.com/iframe_api', (r) => { asked++; return r.fulfill({ contentType: 'text/javascript', body: fake }); });
      const seen = []; await ctx.route('https://www.youtube-nocookie.com/**', (r) => { seen.push(r.request().headers().referer); return r.fulfill({ contentType: 'text/html', body: '<body style="background:#123;color:#fff;font:20px sans-serif">video</body>' }); });
      const time = () => page.evaluate(() => fakes.at(-1).t), near = async (want, by, why) => { const t = await time(); assert.ok(Math.abs(t - want) < by, `${why}: ${t}, not ${want}`); }, wait = (ms) => page.waitForTimeout(ms);
      const phrase = page.evaluate(() => playPhrase([[60, 1], [62, 1]], 60)), done = page.locator('.tray .btn.main'); await done.waitFor(); assert.ok((await done.boundingBox()).height >= 46, 'Done keeps its size'); await phrase; await written(page);
      // On a small phone the whole form fits, last line and all.
      await page.setViewportSize({ width: 360, height: 600 }); await button('More').click(); await page.getByRole('dialog').getByRole('button', { name: 'YouTube video' }).click(); await wait(300); await shot(page, 'video-form');
      for (const q of ['Use this video', 'Find it on YouTube']) { const [b, whole] = await page.getByText(q, { exact: true }).evaluate((e) => { const r = e.closest('.btn').getBoundingClientRect(); return [r.height, document.elementFromPoint(r.x + r.width / 2, r.bottom - 3)?.closest('.btn') === e.closest('.btn')]; }); assert.ok(b >= 46 && whole, `${q}: ${b}`); }
      assert.ok(await page.evaluate(() => { const v = document.querySelector('.video'); return v.scrollHeight <= v.clientHeight + 1 && v.getBoundingClientRect().bottom <= innerHeight; }), 'the form is not cut off'); await button('Close video').click(); await page.setViewportSize({ width: 1280, height: 800 });
      await button('YouTube video').click(); await page.getByLabel('YouTube link').fill('https://music.amazon.com/albums/B0'); await button('Use this video').click(); await page.getByText('only plays in its own app').waitFor(); assert.equal(asked, 0, 'nothing is asked of YouTube before a video is chosen');
      await page.getByLabel('YouTube link').fill('Listen: https://youtu.be/abcDEF12_-3?si=x&t=30'); await button('Use this video').click(); await button('Play video').click(); await button('Pause video').waitFor(); await wait(700);
      assert.equal(new URL(seen[0]).origin, new URL(url).origin, 'YouTube is told which site it plays on'); await near(30.6, .6, 'starts where the link says');
      // Back a little, twice, fast: ten seconds, still playing.
      let was = await time(); await button('Back 5 seconds').click(); await button('Back 5 seconds').click(); await wait(400); await near(was - 9.6, .6, 'two taps back'); await button('Pause video').waitFor();
      await page.keyboard.press('k'); await button('Play video').waitFor(); was = await time(); await page.keyboard.press('j'); await wait(300); await near(was - 5, .2, 'back while paused'); await wait(300); await near(was - 5, .2, 'and stays paused'); await shot(page, 'video');
      // A part that repeats, slower.
      await page.getByTitle('Repeat from here').click(); const a = (await saved(page)).video.a; await page.getByLabel('Video speed').selectOption('0.5'); await button('Play video').click(); await wait(1700); await page.getByTitle('Repeat up to here').click();
      const v = (await saved(page)).video; assert.deepEqual([v.id, v.a, v.loop], ['abcDEF12_-3', a, true]); assert.ok(v.b - a > .4 && v.b - a < 1.4, `half speed: ${v.b - a}`);
      for (let i = 0; i < 8; i++) { await wait(230); const t = await time(); assert.ok(t > a - .1 && t < v.b + .4, `${t} is outside ${a} to ${v.b}`); }
      assert.ok(await page.evaluate(() => fakes.at(-1).calls.filter((c) => c === 'seek').length) >= 5);
      // Sharp's own playback and the video take turns, and undo leaves the video be.
      await input(page, 'Note by note'); await page.evaluate(() => playPhrase([[60, .4], [62, .4], [64, .4]], 120)); await page.getByRole('button', { name: 'Play', exact: true }).click(); await button('Play video').waitFor(); await button('Play video').click(); await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
      await page.keyboard.press('Control+z'); assert.equal((await saved(page)).video.id, 'abcDEF12_-3');
      // Upright, it is no taller than the video, and the rest opens when asked.
      await page.setViewportSize({ width: 800, height: 1200 }); await wait(300); const tall = () => page.locator('.video').evaluate((e) => e.offsetHeight); assert.ok(await tall() <= 220, `${await tall()} high`); assert.equal(await button('Change video').isVisible(), false); await shot(page, 'video-upright');
      await button('More for the video').click(); await button('Change video').waitFor(); assert.ok(await tall() <= 350, `${await tall()} high, open`); await button('More for the video').click();
      // Nothing lies over the video, and everything can be reached, in both directions and on a phone.
      for (const [width, height] of [[1280, 800], [800, 1280], [360, 780], [780, 360], [1280, 801]]) { await page.setViewportSize({ width, height }); if (height === 801) await button('On-screen piano').click(); await wait(350); const r = await page.evaluate(() => { const b = document.querySelector('.screen').getBoundingClientRect(), hit = [.05, .5, .95].flatMap((x) => [.05, .5, .95].map((y) => document.elementFromPoint(b.x + b.width * x, b.y + b.height * y)?.tagName)); const plays = [...document.querySelectorAll('.plays button')].filter((q) => { if (!q.offsetParent) return false; const c = q.getBoundingClientRect(); return document.elementFromPoint(c.x + 6, c.y + c.height / 2)?.closest('button') !== q || document.elementFromPoint(c.right - 6, c.y + c.height / 2)?.closest('button') !== q || c.height < 44; }).length; return [plays, b.width >= 199.5, b.height >= 199.5, [...new Set(hit)].join(), document.documentElement.scrollWidth <= innerWidth]; }); await shot(page, 'video-' + width + (height % 2 ? '-piano' : '')); assert.deepEqual(r, [0, true, true, 'IFRAME', true], `${width}`); }
      await page.setViewportSize({ width: 1280, height: 800 }); was = await time(); await button('YouTube video').click(); assert.equal(await page.locator('iframe').count(), 0); await button('YouTube video').click(); await page.locator('iframe').waitFor(); await wait(200); await near(was, 1.5, 'goes on from the same place');
      // Folding it away pauses it, and playing brings it back into sight.
      await button('Play video').click(); await button('Pause video').waitFor(); await button('Fold the video away').click(); await button('Play video').waitFor(); assert.equal(await page.locator('.screen').isVisible(), false); was = await time(); await button('Back 5 seconds').click(); await wait(300); await near(was - 5, .3, 'back while folded'); await page.keyboard.press('k'); await button('Pause video').waitFor(); assert.equal(await page.locator('.screen').isVisible(), true); await button('Pause video').click();
      // One that may only play on YouTube says so.
      await button('Change video').click(); await page.getByLabel('YouTube link').fill('https://www.youtube.com/watch?v=blockedvid0'); await button('Use this video').click(); await page.getByText('only lets it play on YouTube').waitFor();
      // Shared from the YouTube app.
      await page.goto(url + '?title=Quiet%20tide&text=https%3A%2F%2Fyoutu.be%2FQuietTide01%3Fsi%3Dq'); await page.getByRole('dialog', { name: 'Listen to this with…' }).waitFor(); await shot(page, 'video-shared'); await button('New arrangement').last().click();
      await page.locator('iframe').waitFor(); const s = await saved(page); assert.deepEqual([s.title, s.video.id, new URL(page.url()).search], ['Quiet tide', 'QuietTide01', '']);
      await ctx.close(); return errors;
    },
    // On a phone: one row above the music, one below, and the rest in a menu with names.
    async phone() {
      const { page, ctx, errors } = await start({}, 'Harbor theme'), button = (name) => page.getByRole('button', { name, exact: true }), box = page.getByRole('dialog', { name: 'More' }), more = async (name) => { await button('More').click(); await box.getByRole('button', { name }).click(); };
      await page.setViewportSize({ width: 390, height: 760 });
      await page.evaluate(() => playPhrase([[72, 1], [74, 1], [76, 2]], 120)); await written(page); await shot(page, 'phone-written'); await button('Close').click();
      const share = () => page.evaluate(() => document.querySelector('.scroller').clientHeight / innerHeight); assert.ok(await share() > .8, 'music: ' + await share());
      await button('On-screen piano').click(); assert.ok(await share() > .6, 'music with the piano: ' + await share()); await button('On-screen piano').click();
      for (const width of [320, 360, 390, 430]) for (const piano of [false, true]) {
        await page.setViewportSize({ width, height: 700 }); if (piano) await button('On-screen piano').click();
        const bad = await page.evaluate(() => [document.documentElement.scrollWidth > innerWidth && 'page', ...[...document.querySelectorAll('.editor header button,.dock .tools button')].filter((b) => { const r = b.getBoundingClientRect(); return [r.x + 3, r.right - 3].some((x) => document.elementFromPoint(x, r.y + r.height / 2)?.closest('button') !== b) || [...b.children].some((c) => c.scrollWidth > c.clientWidth + 1 && c.tagName === 'SPAN'); }).map((b) => b.ariaLabel)].filter(Boolean)); assert.deepEqual(bad, [], width + (piano ? ' with piano' : ''));
        if (piano) await button('On-screen piano').click();
      }
      await page.setViewportSize({ width: 390, height: 760 });
      await button('More').click(); await box.waitFor(); await shot(page, 'phone-more'); await box.getByRole('button', { name: 'Bigger music' }).click(); await box.getByLabel('Playback speed').selectOption('75'); await box.getByRole('button', { name: /^Tempo/ }).click(); await page.locator('#tempo').waitFor(); await button('Close').click();
      for (const [name, title] of [['Print or export', 'Print or export'], ['Settings', 'Settings'], [/^Instruments/, /Instruments/]]) { await more(name); const d = page.getByRole('dialog', { name: title }); await d.waitFor(); await d.getByRole('button', { name: 'Close', exact: true }).click(); await d.waitFor({ state: 'detached' }); }
      await button('Undo').click(); assert.equal((await saved(page)).events.length, 0); await more('Redo'); assert.equal((await saved(page)).events.length, 3);
      await ctx.close(); return errors;
    },
    // A problem report shows what it will send, keeps the words if sending fails, and says what to do without an account.
    async report() {
      const { page, ctx, errors } = await start({ serviceWorkers: 'block' }, 'Harbor theme'), button = (name) => page.getByRole('button', { name, exact: true }), sent = [], wait = (ms) => page.waitForTimeout(ms); let fail = true;
      await button('Settings').click(); await page.getByRole('dialog', { name: 'Settings' }).waitFor(); assert.equal(await button('Report a problem').count(), 0); await button('Close').click();
      let who = { email: null, reports: true }; await ctx.route('**/api/me', (r) => r.fulfill({ json: who })); await ctx.route('**/api/sync*', (r) => r.fulfill({ json: { items: [], seq: 0, more: false } }));
      await ctx.route('**/api/report', (r) => { sent.push(r.request().postDataJSON()); return fail ? r.fulfill({ status: 502, json: { error: 'The report could not be sent. Try again later.' } }) : r.fulfill({ json: { ok: true } }); });
      const box = page.getByRole('dialog', { name: 'Report a problem' }); await page.setViewportSize({ width: 390, height: 760 }); await page.reload(); await button('Report a problem').click(); await box.getByText('Sign in first').waitFor(); assert.equal(await box.getByRole('button', { name: 'Send' }).count(), 0); await box.getByRole('button', { name: 'Close' }).click();
      // Signing in elsewhere, or the server learning to take reports, shows when the app comes back into view.
      who = { email: 'a@example.com', passkeys: [], devices: 1, reports: true }; await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await wait(400); await shot(page, 'report-home'); await page.setViewportSize({ width: 360, height: 640 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'first screen fits'); assert.ok((await page.locator('.brand span').first().boundingBox()).height < 30, 'the name stays on one line'); await shot(page, 'report-home-360'); await button('Report a problem').click(); await box.getByLabel('What went wrong?').waitFor(); await box.getByRole('button', { name: 'Close' }).click(); await page.setViewportSize({ width: 1280, height: 800 });
      await page.getByText('Harbor theme').first().click(); await button('Symbols').click(); await page.evaluate(() => { setTimeout(() => { throw new Error('made up for the test'); }); }); await button('Settings').click();
      // In every window, on top of it, and leaving it as it was.
      await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Report a problem' }).click(); await box.waitFor(); await box.getByRole('button', { name: 'Close' }).click(); await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Close' }).click();
      for (const width of [1280, 800]) { await page.setViewportSize({ width, height: 800 }); await reachable(page, 'with the report button, ' + width); await shot(page, 'report-bar-' + width); } await page.setViewportSize({ width: 1280, height: 800 });
      await button('Report a problem').click();
      const send = box.getByRole('button', { name: 'Send' }); assert.equal(await send.isDisabled(), true); await box.getByLabel('What went wrong?').fill('The staccato fell off');
      await box.getByText('What else gets sent').click(); const seen = await box.locator('pre').textContent(); await shot(page, 'report');
      await send.click(); await box.getByText('could not be sent').waitFor(); assert.equal(await box.getByLabel('What went wrong?').inputValue(), 'The staccato fell off');
      await box.getByRole('button', { name: 'Close' }).click(); fail = false; await page.setViewportSize({ width: 360, height: 640 }); await button('More').click(); await button('Report a problem').click(); assert.equal(await box.getByLabel('What went wrong?').inputValue(), 'The staccato fell off'); await shot(page, 'report-phone');
      assert.ok(await page.evaluate(() => { const d = document.querySelector('dialog'); return d.scrollWidth <= d.clientWidth; })); await send.click(); await box.getByText('Sent. Thank you!').waitFor(); await box.getByRole('button', { name: 'Done' }).click(); assert.equal(await box.count(), 0);
      assert.equal(sent.length, 2); assert.equal(sent[0].about, seen); assert.deepEqual(Object.keys(sent[0]), ['text', 'about']); assert.match(seen, /Last taps:[\s\S]*Symbols/); assert.match(seen, /made up for the test/); assert.ok(!/Harbor|example\.com/.test(seen), seen);
      await ctx.close(); return errors.filter((e) => !/Failed to load|made up/.test(e));
    },
    // Signed in, YouTube can be searched from here, and the piece's own name is looked up first.
    // Playing marks, directions, sections, another key, and carrying a dynamic to another note.
    async technique() {
      const { page, ctx, errors } = await start({}, 'Marks'), b = (name) => page.getByRole('button', { name, exact: true }), tab = (name) => page.getByRole('radio', { name, exact: true }).click(), wait = (ms) => page.waitForTimeout(ms);
      const n = (id, v, at, dur, ...ps) => ({ id, v, start: at * 480, dur: dur * 480, notes: ps.map((p) => ({ p })) });
      const made = { id: 'marks', format: 1, title: 'Marks 2', created: 1, updated: 2, measures: 4, keys: [{ m: 0, fifths: 0 }], times: [{ m: 0, num: 4, den: 4 }], tempos: [{ m: 0, bpm: 100 }], chords: [{ t: 0, name: 'C' }], events: [n('a', 0, 0, 1, 60, 64, 67), n('l', 2, 0, 4, 48, 55), n('b', 0, 1, 1, 72), n('c', 0, 2, 1, 74), n('d', 0, 3, 1, 76), n('e', 0, 4, 2, 60, 64), n('f', 0, 6, 2, 72)] };
      const load = async () => { await b('All arrangements').click(); await page.setInputFiles('input[type=file]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(made)) }); await page.getByText('Marks 2').first().click(); await page.locator('.system').first().waitFor(); await wait(400); };
      await load();
      const ev = async (id) => (await saved(page)).events.find((e) => e.id === id), tapNote = async (i) => { const h = await page.locator('.vf-notehead').nth(i).boundingBox(); await page.touchscreen.tap(h.x + h.width / 2, h.y + h.height / 2); await wait(250); };
      // Fingers run on by themselves, up the chord and then to the next note.
      await tapNote(0); await b('Symbols').click(); await tab('Technique'); await reachable(page, 'technique'); await shot(page, 'technique');
      for (const f of [1, 2, 5, 3, 4]) await b('Finger ' + f).click();
      let s = await saved(page); assert.deepEqual(['a', 'b', 'c'].map((id) => s.events.find((e) => e.id === id).notes.map((x) => x.finger)), [[1, 2, 5], [3], [4]]);
      await tapNote(3); await b('Finger 3').click(); assert.equal((await ev('b')).notes[0].finger, undefined, 'the same finger again takes it off'); await b('Tremolo, repeats the note fast').click(); assert.deepEqual((await ev('b')).marks, ['trem3']);
      await b('Glissando into the next note').click(); s = await saved(page); assert.deepEqual(s.lines.map((l) => [l.kind, l.a, l.b]), [['gliss', 'b', 'c']]);
      await tapNote(0); await b('Rolled chord, from the bottom up').click(); assert.deepEqual((await ev('a')).marks, ['roll']);
      // One chord becomes a tremolo between its lowest note and the rest.
      await tapNote(8); await b('Tremolo between two notes').click(); s = await saved(page); assert.deepEqual(s.events.filter((e) => e.v === 0 && e.start >= 1920).map((e) => [e.start, e.dur, e.notes.length, e.marks?.[0]]), [[1920, 480, 1, 'shake'], [2400, 480, 1, undefined], [2880, 960, 1, undefined]]);
      await b('Tremolo between two notes').click(); assert.ok(!(await ev('e')).marks); await page.keyboard.press('Control+z');
      // A direction: typed, or picked.
      await tapNote(0); await tab('Directions'); await reachable(page, 'directions'); await page.getByLabel('Direction', { exact: true }).fill('like a lullaby'); await page.keyboard.press('Enter'); assert.equal((await ev('a')).text, 'like a lullaby');
      await b('dolce').click(); assert.equal((await ev('a')).text, 'dolce'); await shot(page, 'directions');
      // Carry it and a dynamic to another note. Backspace takes only that away.
      await tab('Dynamics'); await page.locator('.syms .sym').nth(4).click(); assert.equal((await ev('a')).dyn, 'mf'); await b('Close').click(); await page.keyboard.press('Escape');
      const tag = async (want) => { const all = page.locator('.ink .vf-line'); for (let i = 0; i < await all.count(); i++) if ((await all.nth(i).textContent()).includes(want)) { const r = await all.nth(i).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; } throw Error(want); };
      const headX = async (i) => { const h = await page.locator('.vf-notehead').nth(i).boundingBox(); return h.x + h.width / 2; };
      const drag = async (from, dx, name) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); for (let i = 1; i <= 6; i++) await page.mouse.move(from.x + dx * i / 6, from.y); if (name) await shot(page, name); await page.mouse.up(); await wait(150); };
      const step = await headX(3) - await headX(0);
      await drag(await tag('dolce'), step, 'tag-moving'); s = await saved(page); assert.deepEqual(['a', 'b'].map((id) => s.events.find((e) => e.id === id).text), [undefined, 'dolce']); await shot(page, 'tag-held');
      await page.keyboard.press('Backspace'); s = await saved(page); assert.ok(!s.events.some((e) => e.text)); assert.equal(s.events.length, 8, 'the notes stay');
      await page.keyboard.press('Control+z'); assert.equal((await ev('b')).text, 'dolce'); await page.keyboard.press('Control+z'); assert.equal((await ev('a')).text, 'dolce', 'one step to undo');
      // With a finger: tap it first, then drag.
      await page.keyboard.press('Escape'); const mf = await tag('\uE52D').catch(() => tag('\uE521')), cdp = await ctx.newCDPSession(page), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      await page.touchscreen.tap(mf.x, mf.y); await wait(100); await page.locator('.linehold').first().waitFor(); await touch('touchStart', mf.x, mf.y); for (let i = 1; i <= 6; i++) await touch('touchMove', mf.x + step * i / 6, mf.y); await touch('touchEnd'); await wait(150);
      s = await saved(page); assert.deepEqual(['a', 'b'].map((id) => s.events.find((e) => e.id === id).dyn), [undefined, 'mf']);
      // Name the parts of the piece and jump between them.
      await page.keyboard.press('Escape'); await tapNote(0); await page.getByRole('button', { name: /^Measure: / }).click(); await tab('Section'); await page.getByLabel('Section name').fill('Storm'); await page.keyboard.press('Enter'); await reachable(page, 'section'); await page.keyboard.press('Escape');
      await tapNote(8); await b('Theme').click(); s = await saved(page); assert.deepEqual(s.signs, [{ m: 0, kind: 'section', name: 'Storm' }, { m: 1, kind: 'section', name: 'Theme' }]); await shot(page, 'sections');
      await page.getByRole('group', { name: 'Go to a section' }).getByRole('button', { name: /Storm/ }).click(); await page.getByRole('button', { name: 'Measure: 1 of 4' }).waitFor();
      // Another key: the signature alone, or everything.
      await page.getByRole('group', { name: 'Go to a section' }).getByRole('button', { name: /Theme/ }).click(); await tab('Key'); await tab('Notes up'); await page.getByRole('button', { name: /^D major/ }).click(); await page.getByText('moved up 2 half steps').waitFor(); s = await saved(page);
      assert.deepEqual([s.keys, s.events.find((e) => e.id === 'a').notes.map((x) => x.p), s.chords[0].name], [[{ m: 0, fifths: 2 }], [62, 66, 69], 'D']); await reachable(page, 'key'); await shot(page, 'whole-key');
      await tab('Notes down'); await page.getByRole('button', { name: /^C major/ }).click(); s = await saved(page); assert.deepEqual([s.keys[0].fifths, s.events.find((e) => e.id === 'a').notes[0].p], [0, 60]);
      // Tapping along: one change, however many taps.
      await tab('Tempo'); await page.evaluate(async () => { const q = [...document.querySelectorAll('button')].find((e) => e.textContent === 'Tap the beat'); for (let i = 0; i < 6; i++) { q.click(); await new Promise((r) => setTimeout(r, 400)); } }); await wait(1500);
      s = await saved(page); const bpm = s.tempos.at(-1).bpm; assert.ok(bpm > 135 && bpm < 155, 'tapped ' + bpm); await page.keyboard.press('Control+z'); s = await saved(page); assert.deepEqual(s.tempos, [{ m: 0, bpm: 100 }], 'one step to undo');
      // Saved as a PDF and opened again, all of it is still there.
      await b('Close').click(); await b('Print or export').click(); const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Save as PDF/ }).click()]); const raw = readFileSync(await d.path());
      if (await b('Close').count()) await b('Close').first().click(); await b('All arrangements').click(); await page.setInputFiles('input[type=file]', { name: 'again.pdf', mimeType: 'application/pdf', buffer: raw }); await page.locator('.system').first().waitFor(); await wait(600);
      const again = await saved(page), brief = (x) => ({ e: x.events.map((e) => [e.v, e.start, e.dur, e.notes.map((q) => [q.p, q.finger ?? 0]), e.text ?? '', e.dyn ?? '', (e.marks ?? []).join()]), c: x.chords.map(({ t, name }) => [t, name]), s: x.signs.map((q) => [q.m, q.name]), l: x.lines.map((l) => l.kind) }); assert.notEqual(again.id, s.id); assert.deepEqual(brief(again), brief(s));
      return errors;
    },
    // The same passage in the video and in the score.
    async compare() {
      const { page, ctx, errors } = await start({}, 'Side by side'), b = (name) => page.getByRole('button', { name, exact: true }), wait = (ms) => page.waitForTimeout(ms);
      await ctx.route('https://www.youtube.com/iframe_api', (r) => r.fulfill({ contentType: 'text/javascript', body: fake })); await ctx.route('https://www.youtube-nocookie.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<body>video</body>' }));
      const made = { id: 'cmp', format: 1, title: 'Side 2', created: 1, updated: Date.now() + 6e4, measures: 8, keys: [{ m: 0, fifths: 0 }], times: [{ m: 0, num: 4, den: 4 }], tempos: [{ m: 0, bpm: 120 }], video: { id: 'abcDEF12_-3' }, events: Array.from({ length: 8 }, (_, i) => ({ id: 'n' + i, v: 0, start: i * 1920, dur: 1920, notes: [{ p: 60 + i }] })) };
      await b('All arrangements').click(); await page.setInputFiles('input[type=file]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(made)) }); await page.getByText('Side 2').first().click(); await page.locator('.system').first().waitFor(); await wait(400);
      const tapNote = async (i) => { const h = await page.locator('.vf-notehead').nth(i * 2).boundingBox(); await page.touchscreen.tap(h.x + h.width / 2, h.y + h.height / 2); await wait(250); }, time = () => page.evaluate(() => fakes.at(-1).t);
      if (!(await page.locator('.video').count())) await b('YouTube video').click(); await b('Play video').click(); await b('Pause video').waitFor(); await wait(300); await b('Pause video').click(); await wait(200);
      // Lining up: it says what to do, plays, and the tap is the match. Then it plays from there to check.
      await tapNote(3); const pins = async () => (await saved(page)).video.pins?.map((x) => [x.m, x.t]);
      await page.getByRole('button', { name: /^Line up with my score/ }).click(); await page.getByText('Measure 1', { exact: true }).waitFor(); await shot(page, 'lineup-1');
      await tapNote(2); await page.getByText('Measure 3', { exact: true }).waitFor(); await b('Measure before').click(); await page.getByLabel('Place in the video').fill('20'); await wait(300);
      await b('Play, then tap when measure 2 starts').click(); await b('Tap when you hear measure 2 start').click(); let [[m, at]] = await pins(); assert.equal(m, 1); assert.ok(at >= 19.9 && at < 22, 'matched at ' + at);
      await page.getByText('does it start right at measure 2?').waitFor(); await shot(page, 'lineup-2'); await b('Too soon').click(); await b('Too soon').click(); await b('Too late').click(); const [[, nudged]] = await pins(); assert.ok(Math.abs(nudged - at - .3) < .11, `${at} to ${nudged}`); await wait(300); assert.ok(Math.abs(await time() - nudged) < 1.6, 'plays from there again');
      await b('Yes, that’s it').click(); await b('Play video').waitFor(); at = nudged; let s; await page.getByText('From measure 2').waitFor();
      // Four seconds of music later. The score shows where the video is.
      await tapNote(3); await page.getByText('From measure 4').waitFor(); await b('Soundtrack').click(); await wait(500); let t = await time(); assert.ok(t > at + 3.9 && t < at + 5.6, 'video at ' + t); await b('Pause video').waitFor(); await page.locator('.follow').waitFor();
      const lit = await page.evaluate(() => { const h = document.querySelector('.heard').getBoundingClientRect(), n = document.querySelectorAll('.vf-notehead')[6].getBoundingClientRect(); return n.x > h.x && n.right < h.right + 2; }); assert.ok(lit, 'measure 4 is lit'); await shot(page, 'compare');
      await page.evaluate(() => { heard.length = 0; }); await b('My version').click(); await b('Play video').waitFor(); await wait(300); assert.ok(await page.evaluate(() => heard.length) > 0); assert.equal(await page.locator('.follow').count(), 0); await b('Soundtrack').click(); await b('Pause video').waitFor(); await b('Soundtrack').click(); await b('Play video').waitFor();
      // Taking a measure out moves the match with it.
      await tapNote(0); await page.getByRole('button', { name: /^Measure: / }).click(); await page.getByRole('button', { name: /Delete/ }).first().click(); s = await saved(page); assert.deepEqual([s.measures, s.video.pins[0].m], [7, 0]); await page.keyboard.press('Control+z'); s = await saved(page); assert.deepEqual([s.measures, s.video.pins[0].m], [8, 1]);
      await b('Fix timing').click(); await b('Start over').click(); assert.equal((await saved(page)).video.pins, undefined); await b('Cancel').click(); await page.getByRole('button', { name: /^Line up with my score/ }).waitFor();
      await ctx.close(); return errors;
    },
    async videosearch() {
      const { page, ctx, errors } = await start({ serviceWorkers: 'block' }, 'Harbor theme'), button = (name) => page.getByRole('button', { name, exact: true }), asked = [];
      await ctx.route('**/api/me', (r) => r.fulfill({ json: { email: 'a@example.com', passkeys: [], devices: 1, videos: true } })); await ctx.route('**/api/sync*', (r) => r.fulfill({ json: { items: [], seq: 0, more: false } })); await ctx.route(/i\.ytimg\.com|youtube/, (r) => r.abort());
      await ctx.route('**/api/videos*', (r) => { const q = new URL(r.request().url()).searchParams.get('q'); asked.push(q); return q === 'too much' ? r.fulfill({ status: 429, json: { error: 'Today’s YouTube searches are used up. Try again tomorrow, or paste a link.' } }) : r.fulfill({ json: { items: q === 'zzz' ? [] : [{ id: 'HarborSong1', title: 'Harbor <b>theme</b> & more', channel: 'C. Major', seconds: 200 }, { id: 'HarborSong2', title: 'Suite', channel: 'C. Major', seconds: 3723 }] } }); });
      await page.reload(); await page.getByText('Harbor theme').first().click(); await button('YouTube video').click(); await page.locator('.found li').nth(1).waitFor(); assert.deepEqual(asked, ['Harbor theme']); await page.getByText('Harbor <b>theme</b> & more').waitFor(); await page.getByText('1:02:03').waitFor(); await shot(page, 'video-search');
      const field = page.getByLabel('Search YouTube or paste a link'), look = async (q) => { await field.fill(q); await field.press('Enter'); };
      await look('zzz'); await page.getByText('Nothing found').waitFor(); await look('too much'); await page.getByText('are used up').waitFor(); await look('https://example.com/x'); await page.getByText('isn’t a link').waitFor(); assert.equal(asked.length, 3);
      await look('harbor suite'); await page.getByRole('button', { name: /Suite/ }).click(); assert.equal((await saved(page)).video.id, 'HarborSong2');
      await ctx.close(); return errors.filter((e) => !/Failed to load|429|ERR_/.test(e));
    },
    // Search engines and AI tools often read the page without running it.
    async unscripted() {
      const ctx = await browser.newContext({ javaScriptEnabled: false }), page = await ctx.newPage(), read = () => page.locator('body').innerText();
      await page.goto(url); const text = await read();
      for (const x of ['flat.io', 'MusicXML', 'MP3', 'Pipe organ', 'On-screen piano', 'passkey']) assert.ok(text.toLowerCase().includes(x.toLowerCase()), x);
      await page.goto(url + 'features.html'); assert.match(await read(), /Importing[\s\S]*Exporting/); await shot(page, 'features');
      for (const f of ['llms.txt', 'robots.txt', 'sitemap.xml']) assert.ok(existsSync(join(root, f)), f);
      await ctx.close();
      const app = await start({}, 'Plain'); assert.equal(await app.page.locator('#about').count(), 0);
      return app.errors;
    },
    async offline() {
      const { page, ctx, errors } = await start({}, 'No internet');
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.waitForFunction(async () => { const k = await caches.keys(); return k.length && (await (await caches.open(k[0])).keys()).length > 30; });
      await saved(page);
      await ctx.setOffline(true); await page.reload();
      await page.getByText('No internet').click(); await page.locator('.system').first().waitFor();
      const ok = await page.evaluate(async () => (await fetch('./piano/C4.ogg')).ok); assert.ok(ok);
      // An instrument used once stays on the device; the rest are never fetched up front.
      await ctx.setOffline(false); await page.getByTitle(/^Instruments/).click(); await page.getByLabel('Instrument to add').selectOption({ label: 'Harp' }); await page.getByRole('button', { name: 'Add', exact: true }).click();
      await page.waitForFunction(async () => (await (await caches.open('sharp-sounds')).keys()).length === 1);
      await saved(page); await ctx.setOffline(true); await page.reload(); await page.getByText('No internet').click(); await page.locator('.system').first().waitFor(); await page.waitForTimeout(600);
      assert.equal(await page.getByText(/Couldn’t load/).count(), 0);
      await page.getByTitle(/^Instruments/).click(); await page.getByLabel('Instrument to add').selectOption({ label: 'Tuba' }); await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByText(/Couldn’t load the tuba sound/).waitFor();
      return errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(e));
    },
  };
  const list = Object.entries(journeys).filter(([n]) => !only || n === only);
  // Four at a time: more than that starves a small machine and causes false timeouts.
  let free = 4; const queue = [];
  const slot = async () => { if (free) free--; else await new Promise((r) => queue.push(r)); };
  const done = () => { const next = queue.shift(); if (next) next(); else free++; };
  const results = await Promise.all(list.map(async ([name, f]) => {
    await slot();
    const t = Date.now();
    try { const errs = await f(); assert.deepEqual(errs, []); return `ok    ${name} ${((Date.now() - t) / 1000).toFixed(1)}s`; }
    catch (e) { process.exitCode = 1; return `FAIL  ${name}\n${String(e.stack).split('\n').slice(0, 26).join('\n')}`; }
    finally { done(); }
  }));
  console.log(results.join('\n'));
  await browser.close(); server.close();
})();
