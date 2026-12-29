// Keeps a complete copy of the app on the device so it works with no internet.
const CACHE = 'sharp-__VERSION__';
const FILES = ['__FILES__'];
// Instrument sounds, kept from the first time each is used. Their names change when they do, so a stored one is never stale.
const BAND = 'sharp-sounds', SOUNDS = ['__SOUNDS__'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    // Unchanged files (the piano is 5 MB) are carried over, not downloaded again.
    await Promise.all(FILES.map(async (f) => {
      const old = /\/(piano|assets)\//.test(f) && (await caches.match(f));
      return old ? c.put(f, old) : c.add(new Request(f, { cache: 'no-cache' }));
    }));
    await self.skipWaiting();
  }));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('sharp-') && k !== CACHE && k !== BAND) await caches.delete(k);
    const band = await caches.open(BAND), now = new Set(SOUNDS.map((f) => new URL(f, location.href).href));
    for (const r of await band.keys()) if (!now.has(r.url)) await band.delete(r);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('./', { ignoreSearch: true })));
    return;
  }
  const keep = /\/sounds\/.*\.snd$/.test(url.pathname);
  e.respondWith(caches.match(e.request).then(async (r) => {
    if (r) return r;
    const got = await fetch(e.request);
    if (keep && got.ok) { const copy = got.clone(); e.waitUntil(caches.open(BAND).then((c) => c.put(e.request, copy)).catch(() => {})); }
    return got;
  }));
});
