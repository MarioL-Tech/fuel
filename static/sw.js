const CACHE_NAME = 'fuel-v158';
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
  '/static/mcp-review.js',
  '/static/vault.js',
  '/static/offline-editor.js',
  '/static/offline-doses.js',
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

function matchesShell(path, response) {
  return response?.status === 200 && !response.redirected && response.headers.get('X-Fuel-Shell') === CACHE_NAME &&
    (path !== '/nutrition-overlay.html' || !!response.headers.get('Content-Security-Policy'));
}

async function installShell() {
  const cache = await caches.open(CACHE_NAME);
  try {
    await cache.addAll(APP_SHELL.map(path => new Request(new URL(path, self.location.origin), {
      cache: 'no-store', credentials: 'omit', redirect: 'error'
    })));
    for (const path of APP_SHELL) {
      const saved = await cache.match(path);
      if (!matchesShell(path, saved)) throw Error('Mixed shell');
    }
  } catch (error) {
    await caches.delete(CACHE_NAME);
    throw error;
  }
}

// Keep existing tabs on their worker until they close. A forced takeover
// could swap scripts underneath a loaded document or interrupt a draft.
self.addEventListener('install', event => event.waitUntil(installShell()));

self.addEventListener('message', event => {
  if (event.data === 'fuel-shell-version') event.ports[0]?.postMessage(CACHE_NAME);
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => /^fuel-v\d+$/.test(key) && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Only fetch-time reads are optional. Installation still requires the
// entire verified shell, and the private offline editor stays cache-only.
async function publicAsset(path) {
  let cache;
  try {
    cache = await caches.open(CACHE_NAME);
    return {cache, saved: await cache.match(path)};
  } catch {
    return {cache};
  }
}

async function remember(cache, path, response) {
  // Storage failure must not discard an already validated online response.
  try { await cache?.put(path, response.clone()); } catch {}
}

// Revalidate the public market once per page load, without caching an API
// response or throwing away a working offline catalog on a proxy error.
async function market(request) {
  const {cache, saved} = await publicAsset(request);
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
    await remember(cache, request, response);
    return response;
  } catch (error) {
    if (saved) return saved;
    throw error;
  }
}

async function shellFile(path) {
  const {cache, saved} = await publicAsset(path);
  if (matchesShell(path, saved)) return saved;
  // Storage eviction is not a reason to run another release's scripts.
  const response = await fetch(path, {cache:'no-store', credentials:'omit', redirect:'error'});
  if (!matchesShell(path, response)) {
    return new Response('Close all Fuel tabs and reopen online. / Alle Fuel-Tabs schließen und online neu öffnen.',
      {status:503, headers:{'Content-Type':'text/plain; charset=utf-8'}});
  }
  await remember(cache, path, response);
  return response;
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
    event.respondWith(shellFile('/nutrition-overlay.html'));
    return;
  }

  if (APP_SHELL.includes(url.pathname) && !url.search) {
    event.respondWith(shellFile(url.pathname));
  }
});
