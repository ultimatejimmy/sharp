// Keeps a complete copy of the app on the device so it works with no internet.
const CACHE = 'sharp-__VERSION__';
const FILES = ['__FILES__'];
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
    for (const k of await caches.keys()) if (k.startsWith('sharp-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('./', { ignoreSearch: true })));
    return;
  }
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});
