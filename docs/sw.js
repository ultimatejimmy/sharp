// Keeps a complete copy of the app on the device so it works with no internet.
const CACHE = 'sharp-7a85f9eaca78';
const FILES = ["./","./assets/fredoka-latin-600-normal-BEd2Q0bz.woff2","./assets/index-DPbUx9uV.js","./assets/index-b23Vclcl.css","./assets/open-sf-HGXHx.js","./icon-192.png","./icon-512.png","./icon.svg","./index.html","./manifest.webmanifest","./piano/A0.ogg","./piano/A1.ogg","./piano/A2.ogg","./piano/A3.ogg","./piano/A4.ogg","./piano/A5.ogg","./piano/A6.ogg","./piano/A7.ogg","./piano/C1.ogg","./piano/C2.ogg","./piano/C3.ogg","./piano/C4.ogg","./piano/C5.ogg","./piano/C6.ogg","./piano/C7.ogg","./piano/C8.ogg","./piano/Ds1.ogg","./piano/Ds2.ogg","./piano/Ds3.ogg","./piano/Ds4.ogg","./piano/Ds5.ogg","./piano/Ds6.ogg","./piano/Ds7.ogg","./piano/Fs1.ogg","./piano/Fs2.ogg","./piano/Fs3.ogg","./piano/Fs4.ogg","./piano/Fs5.ogg","./piano/Fs6.ogg","./piano/Fs7.ogg"];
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
