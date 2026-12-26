const CACHE_NAME = 'fuel-v28';
const APP_SHELL = [
  '/nutrition-overlay.html',
  '/manifest.webmanifest',
  '/static/workspace.css',
  '/static/barcode.js',
  '/static/attacks.js',
  '/static/health.js',
  '/static/patterns.js',
  '/static/trackers.js',
  '/static/routines.js',
  '/static/medication.js',
  '/static/sleep.js',
  '/static/photo.js',
  '/static/vision.js',
  '/static/vault.js',
  '/static/offline-editor.js',
  '/static/device.js',
  '/static/connect.js',
  '/static/foods.json',
  '/static/austria.json',
  '/static/food-sources.txt',
  '/static/vendor/htmx.min.js',
  '/static/vendor/alpine.min.js',
  '/static/icons/icon-192.png',
  '/static/icons/icon-512.png',
  '/static/icons/icon-maskable-512.png',
  '/static/icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('fuel-') && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Revalidate the public market once per page load, without caching an API
// response or throwing away a working offline catalog on a proxy error.
async function market(request) {
  const cache = await caches.open(CACHE_NAME);
  const saved = await cache.match(request);
  const tag = saved?.headers.get('ETag');
  try {
    const response = await fetch(request, {
      cache: 'no-store', signal: AbortSignal.timeout(6000),
      headers: tag ? {'If-None-Match': tag} : {}
    });
    if (response.status === 304 && saved) return saved;
    if (response.status !== 200 || response.redirected || !response.headers.get('ETag')) throw Error();
    const data = await response.clone().json();
    if (data.license !== 'ODbL-1.0' || !Object.keys(data.products).length) throw Error();
    await cache.put(request, response.clone());
    return response;
  } catch (error) {
    if (saved) return saved;
    throw error;
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/static/austria.json' && !url.search) {
    event.respondWith(market(request));
    return;
  }

  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/nutrition-overlay.html')) {
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok && !response.redirected) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put('/nutrition-overlay.html', copy)));
        }
        return response;
      }).catch(() => caches.match('/nutrition-overlay.html'))
    );
    return;
  }

  if (url.pathname.startsWith('/static/') || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      caches.match(request).then(cached => cached || fetch(request).then(response => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, copy)));
        }
        return response;
      }))
    );
  }
});
