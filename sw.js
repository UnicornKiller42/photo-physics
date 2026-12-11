// Service worker: lets Photo Physics open and run with no network.
//
// The app shell (pages, styles, scripts, icons, example thumbnails) is
// precached on install, into a cache named after VERSION. Pages go to the
// network first, so a new push shows up on the next visit, and fall back to
// the cached copy when offline. Everything else in scope, such as the full
// example photos and their saved analyses, is cached the first time it is
// used, in one cache that outlives versions. The AI check's runtime and model
// (about 100 MB) are left alone here: src/detector.js already keeps them in
// its own cache once downloaded, and storing them twice would double the space.
//
// VERSION is a hash of every SHELL file (scripts/shell-version.js), never
// edited by hand: after changing any of them, run
//   node scripts/shell-version.js --write
// and test/pwa-update.test.js checks that it was. So every push that changes
// the app changes this file, the browser installs the new worker, and the old
// version's cache goes once no open page uses it. The install checks the
// files it fetched against VERSION and fails while a deploy is still only
// partly out, to be tried again on the next update check.
//
// One page, one version. A page that has started keeps getting the modules it
// loads later (the analysis, report, metadata, sample and AI modules, and the
// AI check's worker) from the cache of the version it started with, never a
// newer copy from the network or a newer worker's cache. Its version comes
// from the src/version.js it loaded (SHELL_VERSION).

const VERSION = 'aedcd6710d56e2cd';
const PREFIX = 'photo-physics-';
const SHELL_CACHE = `${PREFIX}shell-${VERSION}`;
// Not versioned: full example photos and analyses stay through updates.
const RUNTIME_CACHE = `${PREFIX}runtime`;
// Small notes kept between worker restarts and shared with src/pwa.js.
const META_CACHE = `${PREFIX}meta`;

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
const IN_SHELL = new Set(SHELL);

// Fetched by the AI check, which caches them itself (see above).
const SELF_CACHED = /^(models\/|vendor\/.*\.wasm$)/;

const scope = () => self.registration.scope;
const shellCache = (version) => `${PREFIX}shell-${version}`;

// ---------- the version stamp (the same hash as scripts/shell-version.js) ----------

const VERSION_LINE = /(SHELL_VERSION = ')[^']*(')/;
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

/** The stamp of the SHELL files' bodies, in SHELL order; null where the browser cannot hash. */
async function stampOf(bodies) {
  const subtle = self.crypto && self.crypto.subtle;
  if (!subtle) return null;
  let list = '';
  for (let i = 0; i < SHELL.length; i++) {
    let body = bodies[i];
    if (SHELL[i] === 'src/version.js') {
      body = new TextEncoder().encode(new TextDecoder().decode(body).replace(VERSION_LINE, '$1$2'));
    }
    list += `${hex(await subtle.digest('SHA-256', body))} ${SHELL[i]}\n`;
  }
  return hex(await subtle.digest('SHA-256', new TextEncoder().encode(list))).slice(0, 16);
}

// ---------- notes in Cache Storage ----------

const metaUrl = (key) => new URL(`__meta/${key}`, scope()).href;

async function getMeta(key) {
  try {
    const res = await (await caches.open(META_CACHE)).match(metaUrl(key));
    return res ? await res.json() : null;
  } catch {
    return null;
  }
}

async function setMeta(key, value) {
  try {
    const body = JSON.stringify(value);
    await (await caches.open(META_CACHE)).put(metaUrl(key), new Response(body, { headers: { 'content-type': 'application/json' } }));
  } catch { /* a note lost costs only a little consistency */ }
}

// ---------- install, activate ----------

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    // Skip the HTTP cache so a new version never stores stale files.
    const reqs = SHELL.map((p) => new Request(new URL(p, scope()), { cache: 'reload' }));
    const res = await Promise.all(reqs.map((r) => fetch(r)));
    res.forEach((r, i) => {
      if (!r.ok) throw new TypeError(`${SHELL[i]}: HTTP ${r.status}`);
    });
    // All of one version or nothing: just after a push the server can still
    // hand out some old files beside new ones.
    const bodies = await Promise.all(res.map((r) => r.arrayBuffer()));
    const stamp = await stampOf(bodies);
    if (stamp && stamp !== VERSION) throw new Error(`the files are version ${stamp}, not ${VERSION}`);
    const cache = await caches.open(shellCache(VERSION));
    await Promise.all(reqs.map((r, i) => cache.put(r, new Response(bodies[i], { status: res[i].status, statusText: res[i].statusText, headers: res[i].headers }))));
    // The newest version installed: src/pwa.js reads it, and tidy() keeps its cache.
    await setMeta('latest', VERSION);
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await tidy();
    await self.clients.claim();
  })());
});

// The page asks for this when the person taps "Updated, reload", or by itself
// when it already runs the version this worker brings (src/pwa.js).
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});

// ---------- which version each page runs ----------

// Client id to SHELL_VERSION, kept in META_CACHE so a restarted or newer
// worker still knows the pages that were open before it.
let pinsLoaded = null;
function pins() {
  if (!pinsLoaded) {
    pinsLoaded = getMeta('pins').then((o) => new Map(Object.entries(o && typeof o === 'object' ? o : {})));
  }
  return pinsLoaded;
}

async function pin(id, version) {
  const map = await pins();
  if (map.get(id) === version) return;
  map.set(id, version);
  await setMeta('pins', Object.fromEntries(map));
}

// The AI check's worker is a client of its own. Its script is fetched by the
// page, so the version is noted here by script URL and passed on to the worker
// at its first request.
const workerScripts = new Map();

async function clientVersion(event) {
  const id = event.clientId;
  if (!id) return null;
  const map = await pins();
  if (map.has(id)) return map.get(id);
  if (workerScripts.size && self.clients && self.clients.get) {
    const client = await self.clients.get(id).catch(() => null);
    if (client && client.type === 'worker' && workerScripts.has(client.url)) {
      const version = workerScripts.get(client.url);
      map.set(id, version);
      return version;
    }
  }
  return null;
}

/** Notes what a response tells about its page's version. */
function learn(event, path, res, version) {
  const req = event.request;
  if (version && req.destination === 'worker') workerScripts.set(req.url, version);
  if (path === 'src/version.js' && event.clientId && !version) {
    event.waitUntil(res.clone().text().then((text) => {
      const m = text.match(/SHELL_VERSION = '([^']+)'/);
      if (m) return pin(event.clientId, m[1]);
    }).catch(() => {}));
  }
}

/** A version's own copy of a shell file, if that version is cached. */
async function fromVersion(version, req) {
  const name = shellCache(version);
  if (!(await caches.has(name))) return undefined;
  return (await caches.open(name)).match(req);
}

/**
 * Drops the shell caches no open page and no installed worker needs, and the
 * per-version runtime caches of older releases. The AI check's cache stays.
 */
async function tidy() {
  if (self.registration.installing) return; // its cache may be half written
  const keep = new Set([SHELL_CACHE]);
  const latest = await getMeta('latest');
  if (typeof latest === 'string') keep.add(shellCache(latest));
  const map = await pins();
  // A page that pins itself while matchAll runs is not in its answer: keep it.
  const known = new Set(map.keys());
  let live = null;
  try {
    live = new Set((await self.clients.matchAll({ includeUncontrolled: true, type: 'all' })).map((c) => c.id));
  } catch { /* cannot tell: keep every pinned version */ }
  let changed = false;
  for (const [id, version] of map) {
    if (!live || live.has(id) || !known.has(id)) keep.add(shellCache(version));
    else {
      map.delete(id);
      changed = true;
    }
  }
  if (changed) await setMeta('pins', Object.fromEntries(map));
  for (const key of await caches.keys()) {
    const oldRuntime = key.startsWith(`${PREFIX}runtime-`);
    const oldShell = key.startsWith(`${PREFIX}shell-`) && !keep.has(key);
    if (oldRuntime || oldShell) await caches.delete(key);
  }
}

// ---------- fetch ----------

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(scope())) return;
  const path = url.pathname.slice(new URL(scope()).pathname.length);
  if (SELF_CACHED.test(path)) return;
  const reply = req.mode === 'navigate' ? page(event, url, path) : asset(event, url, path);
  // A Cache Storage that fails (disk full, a damaged profile) must never stop
  // the site loading: then it is the network's answer, as with no worker.
  event.respondWith(reply.catch(() => fetch(req)));
});

/** Pages: the network first (so a new version shows at once), then the cached copy, then the app itself. */
async function page(event, url, path) {
  const shell = await caches.open(SHELL_CACHE);
  const target = new URL(path === '' ? 'index.html' : path, scope());
  event.waitUntil(tidy().catch(() => {}));
  refillFailed = 0; // a navigation may try a failed refill again
  try {
    // no-cache: ask the server (a cheap 304 when unchanged) rather than reuse
    // the browser's own copy, which GitHub Pages keeps for ten minutes.
    const res = await fetch(url, { cache: 'no-cache' });
    // A navigation may not be answered with a followed redirect; let the
    // browser follow it itself.
    if (res.redirected) return Response.redirect(res.url, 302);
    if (res.ok && res.type === 'basic' && !url.search && IN_SHELL.has(target.href.slice(scope().length))) {
      checkShell(event, await shell.match(target), res);
    }
    return res;
  } catch {
    // A full example photo or a saved analysis opened in a tab of its own.
    return (await caches.match(url.href, { cacheName: RUNTIME_CACHE }))
      || (await shell.match(target, { ignoreSearch: true }))
      || (await shell.match(new URL('index.html', scope())))
      || Response.error();
  }
}

/**
 * Everything else. A shell file for a page whose version is cached comes from
 * that version's cache. Otherwise the network first (non-shell files are kept
 * in the runtime cache), then the cached copy when offline.
 */
async function asset(event, url, path) {
  const req = event.request;
  const shellFile = IN_SHELL.has(path) && !url.search;
  const version = shellFile ? await clientVersion(event).catch(() => null) : null;
  if (version) {
    const hit = await fromVersion(version, req).catch(() => undefined);
    if (hit) {
      learn(event, path, hit, version);
      return hit;
    }
  }
  try {
    const res = await fetch(req, url.origin === location.origin ? { cache: 'no-cache' } : undefined);
    if (res.ok && res.type === 'basic') {
      if (shellFile) {
        // Never written into a version's cache one file at a time: that is
        // how a cache ends up half one version, half another.
        checkShell(event, await caches.match(req, { cacheName: SHELL_CACHE }), res);
        learn(event, path, res, version);
      } else {
        const copy = res.clone();
        event.waitUntil(caches.open(RUNTIME_CACHE).then((c) => c.put(req, copy)).catch(() => {}));
      }
    }
    return res;
  } catch (err) {
    const hit = (shellFile && await caches.match(req, { cacheName: SHELL_CACHE }))
      || (await caches.match(req, { cacheName: RUNTIME_CACHE }));
    if (hit) {
      if (shellFile) learn(event, path, hit, version);
      return hit;
    }
    throw err;
  }
}

// ---------- a push without a new stamp ----------

// Every push that changes a shell file should change VERSION, so a new worker
// brings the new files. If the stamp was forgotten, sw.js stays the same, no
// new worker comes, and a module the visit never imports (src/report.js,
// src/demo.js, ...) would stay old beside the new src/app.js and break the
// app offline. So a shell file that comes back different from its cached
// copy fetches the whole shell again (a cheap 304 for each file that did not
// change), and stores it only once every file arrived. When the server's
// sw.js has a new VERSION instead, the new worker brings its own cache, and
// this version's cache is left as it is for the pages that still run it.
const validator = (res) => res.headers.get('etag') || res.headers.get('last-modified');

function pushed(cached, res) {
  if (!cached) return false;
  const was = validator(cached);
  const now = validator(res);
  return !!(was && now && was !== now);
}

/** A shell file just fetched, against this version's cached copy of it. */
function checkShell(event, cached, res) {
  if (!cached) event.waitUntil(refill());
  else if (pushed(cached, res)) event.waitUntil(refreshShell());
}

// This version's cache can go while it is still active: evicted under storage
// pressure, cleared with part of the site data. Then nothing would fill it
// again before the next version installs, and offline stays broken. So a
// shell file missing from it refetches the whole shell, stored only if every
// file is this version, as at install. One attempt at a time; after a failed
// one, the next waits a while, or for the next navigation.
const REFILL_PAUSE = 5 * 60 * 1000;
let refillFailed = 0;
function refill() {
  if (refillFailed && Date.now() - refillFailed < REFILL_PAUSE) return Promise.resolve();
  return refreshShell(true);
}

let newWorker = false;
async function newWorkerComing() {
  if (newWorker) return true;
  try {
    const res = await fetch(new Request(self.location.href, { cache: 'no-cache' }));
    const m = res.ok ? (await res.text()).match(/^const VERSION = '([^']*)';$/m) : null;
    newWorker = !!(m && m[1] !== VERSION);
  } catch { /* cannot tell: refresh as before */ }
  return newWorker;
}

let refreshing = null;
function refreshShell(whole = false) {
  if (!refreshing) {
    let stored = false;
    refreshing = (async () => {
      if (await newWorkerComing()) return;
      const reqs = SHELL.map((p) => new Request(new URL(p, scope()), { cache: 'no-cache' }));
      const fresh = await Promise.all(reqs.map((r) => fetch(r)));
      if (!fresh.every((r) => r.ok && r.type === 'basic')) return;
      if (whole) {
        // A refill: this version's files exactly, checked as the install does.
        const bodies = await Promise.all(fresh.map((r) => r.arrayBuffer()));
        const stamp = await stampOf(bodies);
        if (stamp && stamp !== VERSION) return;
        const cache = await caches.open(SHELL_CACHE);
        await Promise.all(reqs.map((r, i) => cache.put(r, new Response(bodies[i], { status: fresh[i].status, statusText: fresh[i].statusText, headers: fresh[i].headers }))));
        stored = true;
        return;
      }
      // The new files name another version (the server's sw.js is just
      // behind): a new worker is coming, and these are not this version's.
      const named = (await fresh[SHELL.indexOf('src/version.js')].clone().text()).match(/SHELL_VERSION = '([^']+)'/);
      if (named && named[1] !== VERSION) return;
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(reqs.map((r, i) => cache.put(r, fresh[i])));
    })().catch(() => {}).then(() => {
      if (whole && !stored) refillFailed = Date.now();
      refreshing = null;
    });
  }
  return refreshing;
}
