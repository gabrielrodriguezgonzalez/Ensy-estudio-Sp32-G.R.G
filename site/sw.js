// Service worker sencillo para Ensy estudio Sp32 G.R.G: cachea los assets
// estáticos del simulador para uso offline en PWA / APK WebView.
const CACHE = 'ensy-sp32-v8';
const PRECACHE = [
  './',
  './index.html',
  './site.webmanifest',
  './favicon.svg',
  './favicon.ico',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './customizations.css',
  './board-model.js',
  './mobile-nav.js',
  './builder.html',
  './builder.css',
  './builder.js',
  './builder-model.js',
  './accessibility.js',
  './library/styles.css',
  './library/index.js',
  './library/lessons.js',
  './library/scenes.js',
  './library/schematics.js',
  './library/simulations.js',
  './assets/index-DkuYVBNg.js',
  './assets/index-D92WvK9w.css',
  './assets/kit-Dg_2oXBG.js',
  './assets/stage-DEosw14G.js',
  './assets/three.module.js',
  './assets/OrbitControls.js',
  './assets/thumbs-DetSF3Sk.js',
  './assets/same-D3bT92aA.js',
];

self.addEventListener('install', (event) => {
  // `cache: 'reload'` bypasses the HTTP cache so a new cache version always
  // precaches the files currently published, not an older CDN copy.
  event.waitUntil(caches.open(CACHE)
    .then(cache => Promise.all(PRECACHE.map(async (url) => {
      const response = await fetch(new Request(url, { cache: 'reload' }));
      if (!response.ok) throw new Error(`Precache failed: ${url} (${response.status})`);
      await cache.put(url, response);
    })))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
      }
      return response;
    }).catch(() => caches.match('./index.html')))
  );
});
