// Keeps a complete copy of the app on the device so it works with no internet.
const CACHE = 'sharp-6893edc780d9';
const FILES = ["./","./assets/edwin-bold-BmDWSQYt.woff2","./assets/edwin-italic-BU2U07ZF.woff2","./assets/edwin-roman-Brj4myxB.woff2","./assets/esm-BNQ8aOUD.js","./assets/fredoka-latin-600-normal-BEd2Q0bz.woff2","./assets/index-CPOWNInK.js","./assets/index-D3nfhXHf.css","./assets/leland-D8r1VLOj.woff2","./assets/mp3-BxzrsqzD.wasm","./assets/mp3-sWYevwZU.js","./assets/open-CXaGpxcP.js","./assets/pdf-Dr9oyZCB.js","./features.html","./fonts/LICENSE.txt","./icon-192.png","./icon-512.png","./icon.svg","./index.html","./manifest.webmanifest","./piano/A0.ogg","./piano/A1.ogg","./piano/A2.ogg","./piano/A3.ogg","./piano/A4.ogg","./piano/A5.ogg","./piano/A6.ogg","./piano/A7.ogg","./piano/C1.ogg","./piano/C2.ogg","./piano/C3.ogg","./piano/C4.ogg","./piano/C5.ogg","./piano/C6.ogg","./piano/C7.ogg","./piano/C8.ogg","./piano/Ds1.ogg","./piano/Ds2.ogg","./piano/Ds3.ogg","./piano/Ds4.ogg","./piano/Ds5.ogg","./piano/Ds6.ogg","./piano/Ds7.ogg","./piano/Fs1.ogg","./piano/Fs2.ogg","./piano/Fs3.ogg","./piano/Fs4.ogg","./piano/Fs5.ogg","./piano/Fs6.ogg","./piano/Fs7.ogg","./privacy.html"];
// Instrument sounds, kept from the first time each is used. Their names change when they do, so a stored one is never stale.
const BAND = 'sharp-sounds', SOUNDS = ["./sounds/accordion.961005ed.snd","./sounds/acoustic-bass.cbaa2238.snd","./sounds/alto-sax.a41733d8.snd","./sounds/bagpipe.a0d9ebb8.snd","./sounds/banjo.b3b2eb8d.snd","./sounds/bari-sax.6a7d47c6.snd","./sounds/bass.69da0017.snd","./sounds/bassoon.b52a1020.snd","./sounds/bells.3ee47b90.snd","./sounds/brass.d3b5a2fc.snd","./sounds/celesta.1f224bb5.snd","./sounds/cello.dd1066ae.snd","./sounds/choir.32974d67.snd","./sounds/clarinet.d8161743.snd","./sounds/contrabass.d0173cf8.snd","./sounds/distortion.2741540a.snd","./sounds/drawbar.6ea0c5f0.snd","./sounds/drums.27e4b484.snd","./sounds/e-piano.2d4541f0.snd","./sounds/electric.fbf83188.snd","./sounds/english-horn.45281ea3.snd","./sounds/flute.8c78d748.snd","./sounds/glockenspiel.5734f835.snd","./sounds/harmonica.b67570d9.snd","./sounds/harp.c3dff528.snd","./sounds/harpsichord.fb77b20a.snd","./sounds/horn.8ffd12cf.snd","./sounds/jazz.01a967eb.snd","./sounds/kalimba.b5bdb91d.snd","./sounds/marimba.a36bacf6.snd","./sounds/music-box.2c3c79ac.snd","./sounds/nylon.b8081931.snd","./sounds/oboe.b20d9ca5.snd","./sounds/oohs.6fdc64ee.snd","./sounds/organ.567f515c.snd","./sounds/overdrive.7c894b96.snd","./sounds/pan-flute.ab0bc506.snd","./sounds/piccolo.23cfd117.snd","./sounds/pizzicato.7cb32fbe.snd","./sounds/recorder.52018bdc.snd","./sounds/reed-organ.ede4e0f8.snd","./sounds/rock-organ.167d3e09.snd","./sounds/sitar.88c55d9d.snd","./sounds/soprano-sax.87b7b2d1.snd","./sounds/space.b02b60ca.snd","./sounds/steel.8f54fe20.snd","./sounds/strings.2f10b1c6.snd","./sounds/synth-lead.ed92df1b.snd","./sounds/synth-pad.2a408bfa.snd","./sounds/taiko.a721ffe5.snd","./sounds/tenor-sax.1c788141.snd","./sounds/timpani.c6566e68.snd","./sounds/trombone.5a396d87.snd","./sounds/trumpet.e661b5dd.snd","./sounds/tuba.ba0bc3af.snd","./sounds/vibraphone.476c3f0f.snd","./sounds/viola.96441480.snd","./sounds/violin.f5373c58.snd","./sounds/xylophone.93c6a273.snd"];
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
