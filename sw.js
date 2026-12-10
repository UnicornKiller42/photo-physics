// Service worker: lets Photo Physics open and run with no network.
//
// The app shell (pages, styles, scripts, icons, example thumbnails) is
// precached on install. Requests go to the network first, so every push shows
// up at once, and fall back to the cached copy when offline. Everything else
// in scope, such as the full example photos and their saved analyses, is
// cached the first time it is used. The AI check's runtime and model (about 100 MB) are left
// alone here: src/detector.js already keeps them in its own cache once
// downloaded, and storing them twice would double the space.
//
// Bump VERSION when the SHELL list changes. test/pwa.test.js checks that
// every SHELL entry exists.

const VERSION = '2026-12-11.1';
const PREFIX = 'photo-physics-';
const SHELL_CACHE = `${PREFIX}shell-${VERSION}`;
const RUNTIME_CACHE = `${PREFIX}runtime-${VERSION}`;

// Paths relative to this file.
const SHELL = [
  'index.html',
  'how-it-works.html',
  'style.css',
  'doc.css',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'src/app.js',
  'src/auto.js',
  'src/canvas.js',
  'src/demo.js',
  'src/detector.js',
  'src/examples.js',
  'src/glyphs.js',
  'src/history.js',
  'src/grain.js',
  'src/lens.js',
  'src/metadata.js',
  'src/perspective.js',
  'src/plain.js',
  'src/pwa.js',
  'src/report.js',
  'src/segments.js',
  'src/sheet.js',
  'src/snap.js',
  'src/solver.js',
  'src/spring.js',
  'src/support.js',
  'src/vanish.js',
  'src/version.js',
  'examples/thumbs/beaune-crate.jpg',
  'examples/thumbs/beaune.jpg',
  'examples/thumbs/bollards-doctored.jpg',
  'examples/thumbs/bollards.jpg',
  'examples/thumbs/generated-lake.jpg',
  'examples/thumbs/generated-tailor.jpg',
  'examples/thumbs/tsov-er.jpg',
];

// Fetched by the AI check, which caches them itself (see above).
const SELF_CACHED = /^(models\/|vendor\/.*\.wasm$)/;

const scope = () => self.registration.scope;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // Skip the HTTP cache so a new version never stores stale files.
    await cache.addAll(SHELL.map((p) => new Request(new URL(p, scope()), { cache: 'reload' })));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, RUNTIME_CACHE]);
    for (const key of await caches.keys()) {
      // Only this worker's own caches; the AI check's cache stays.
      if ((key.startsWith(`${PREFIX}shell-`) || key.startsWith(`${PREFIX}runtime-`)) && !keep.has(key)) {
        await caches.delete(key);
      }
    }
    await self.clients.claim();
  })());
});

// The page asks for this when the person taps "Updated, reload".
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(scope())) return;
  const path = url.pathname.slice(new URL(scope()).pathname.length);
  if (SELF_CACHED.test(path)) return;
  event.respondWith(req.mode === 'navigate' ? page(event, url, path) : asset(event));
});

/** Pages: the network first (so a new version shows at once), then the cached copy, then the app itself. */
async function page(event, url, path) {
  const shell = await caches.open(SHELL_CACHE);
  const target = new URL(path === '' ? 'index.html' : path, scope());
  try {
    // no-cache: ask the server (a cheap 304 when unchanged) rather than reuse
    // the browser's own copy, which GitHub Pages keeps for ten minutes.
    const res = await fetch(url, { cache: 'no-cache' });
    // A navigation may not be answered with a followed redirect; let the
    // browser follow it itself, and keep it out of the shell.
    if (res.redirected) return Response.redirect(res.url, 302);
    if (res.ok && res.type === 'basic' && !url.search) {
      if (pushed(await shell.match(target), res)) event.waitUntil(refreshShell());
      shell.put(target, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    return (await shell.match(target, { ignoreSearch: true }))
      || (await shell.match(new URL('index.html', scope())))
      || Response.error();
  }
}

/** Everything else: the network first (refreshing the copy), then the shell or runtime cache when offline. */
async function asset(event) {
  const req = event.request;
  try {
    const own = new URL(req.url).origin === location.origin;
    const res = await fetch(req, own ? { cache: 'no-cache' } : undefined);
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      const inShell = await caches.match(req, { cacheName: SHELL_CACHE });
      if (pushed(inShell, res)) event.waitUntil(refreshShell());
      const name = inShell ? SHELL_CACHE : RUNTIME_CACHE;
      event.waitUntil(caches.open(name).then((c) => c.put(req, copy)).catch(() => {}));
    }
    return res;
  } catch (err) {
    const hit = (await caches.match(req, { cacheName: SHELL_CACHE }))
      || (await caches.match(req, { cacheName: RUNTIME_CACHE }));
    if (hit) return hit;
    throw err;
  }
}

// sw.js changes only with the SHELL list, so most pushes install no new
// worker and the shell is kept fresh only by the copies written back above.
// A module the visit never imports (src/report.js, src/demo.js, ...) would
// then stay old beside the new src/app.js and break the app offline. So a
// shell file that comes back different from its cached copy fetches the
// whole shell again (a cheap 304 for each file that did not change), and
// stores it only once every file arrived.
const validator = (res) => res.headers.get('etag') || res.headers.get('last-modified');

function pushed(cached, res) {
  if (!cached) return false;
  const was = validator(cached);
  const now = validator(res);
  return !!(was && now && was !== now);
}

let refreshing = null;
function refreshShell() {
  if (!refreshing) {
    refreshing = (async () => {
      const reqs = SHELL.map((p) => new Request(new URL(p, scope()), { cache: 'no-cache' }));
      const fresh = await Promise.all(reqs.map((r) => fetch(r)));
      if (!fresh.every((r) => r.ok && r.type === 'basic')) return;
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(reqs.map((r, i) => cache.put(r, fresh[i])));
    })().catch(() => {}).then(() => { refreshing = null; });
  }
  return refreshing;
}
