// Service worker: lets Photo Physics open and run with no network.
//
// The app shell is precached on install into a cache named after VERSION.
// Pages go to the network first, then the cached copy. Other files in scope
// (full example photos, saved analyses) are cached on first use in one cache
// that outlives versions, the AI check's runtime module too (keepAiModule).
// The AI check's models and WebAssembly (about 200 MB) and the C2PA check's
// validator and trust lists are left alone: src/detector.js and src/c2pa.js
// keep them themselves. src/c2pa.js and src/siglip.js are
// precached, so a page or worker gets its own version's copy, never an older
// release's from the unversioned runtime cache.
//
// VERSION is a hash of every SHELL file, never edited by hand: after changing
// any of them, run `node scripts/shell-version.js --write` (test/pwa-update
// checks it). Partly-out deploys, and one version per page (SHELL_VERSION in
// src/version.js): README.md, "Run it locally".

const VERSION = 'c7afebf9859822a7';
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
  'src/c2pa.js',
  'src/canvas.js',
  'src/cards.js',
  'src/compare.js',
  'src/demo.js',
  'src/detector.js',
  'src/examples.js',
  'src/glyphs.js',
  'src/history.js',
  'src/keep.js',
  'src/grain.js',
  'src/lens.js',
  'src/metadata.js',
  'src/perspective.js',
  'src/plain.js',
  'src/pwa.js',
  'src/report.js',
  'src/segments.js',
  'src/sheet.js',
  'src/siglip.js',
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

// Fetched by the AI check and the C2PA check (src/c2pa.js), which cache them themselves.
const SELF_CACHED = /^(models\/|vendor\/(c2pa-|.*\.wasm$))/;

// The AI check's runtime module, which src/detector.js fetches each run and
// does not keep: offline it comes from the runtime cache. The same name and
// path as CACHE_NAME and RUNTIME.module there (test/offline-ai-runtime).
const AI_CACHE = `${PREFIX}ai-v2`;
const AI_MODULE = 'vendor/onnxruntime-web/ort.wasm.bundle.min.mjs';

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

/**
 * Why a set of fetched SHELL bodies is not exactly this version, or null. The
 * stamp leaves out src/version.js's stamp line, so that line is checked by
 * itself: else a stamp-only release would pass with the old src/version.js,
 * and pages from this cache would name, and pin themselves to, the old version.
 */
async function notThisVersion(bodies) {
  const named = (await new Response(bodies[SHELL.indexOf('src/version.js')]).text()).match(/SHELL_VERSION = '([^']+)'/);
  if (named && named[1] !== VERSION) return `src/version.js names ${named[1]}, not ${VERSION}`;
  const stamp = await stampOf(bodies);
  if (stamp && stamp !== VERSION) return `the files are version ${stamp}, not ${VERSION}`;
  return null;
}

/**
 * Whether a cache holds any of the shell. Read without caches.open, which
 * would create a missing cache: an empty one is not "there" (one the browser
 * evicted, recreated by an open on a read path, holds nothing).
 */
async function holdsShell(name, reqs) {
  const hits = await Promise.all(reqs.map((r) => caches.match(r, { cacheName: name })));
  return hits.some(Boolean);
}

/** Stores a whole, checked set of SHELL bodies; leaves no half-written cache behind. */
async function storeShell(reqs, res, bodies) {
  const name = SHELL_CACHE;
  const had = await holdsShell(name, reqs);
  try {
    const cache = await caches.open(name);
    await Promise.all(reqs.map((r, i) => cache.put(r, new Response(bodies[i], { status: res[i].status, statusText: res[i].statusText, headers: res[i].headers }))));
  } catch (err) {
    // Out of space (QuotaExceededError), or no storage at all (some private
    // modes). A cache this call created, or found empty, is dropped again, so
    // no page is ever served part of it; one that held the shell keeps it.
    if (!had) await caches.delete(name).catch(() => {});
    throw err;
  }
}

// ---------- notes in Cache Storage ----------

const metaUrl = (key) => new URL(`__meta/${key}`, scope()).href;

/**
 * A note, or null when there is none; throws when Cache Storage cannot be
 * read, so a caller can tell "no note" from "do not know". A note that is
 * there but does not parse counts as none: waiting would never mend it.
 */
async function readMeta(key) {
  const res = await caches.match(metaUrl(key), { cacheName: META_CACHE });
  if (!res) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

// writeMeta lets a failed write through, for a caller that tries again.
async function writeMeta(key, value) {
  const body = JSON.stringify(value);
  await (await caches.open(META_CACHE)).put(metaUrl(key), new Response(body, { headers: { 'content-type': 'application/json' } }));
}

async function setMeta(key, value) {
  try {
    await writeMeta(key, value);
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
    // A failed install is tried again at the browser's next update check.
    const bodies = await Promise.all(res.map((r) => r.arrayBuffer()));
    const wrong = await notThisVersion(bodies);
    if (wrong) throw new Error(wrong);
    await storeShell(reqs, res, bodies);
    // The newest version installed: src/pwa.js reads it, and tidy() keeps its cache.
    await setMeta('latest', VERSION);
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // A Cache Storage that fails must not keep the pages from being taken over.
    await tidy().catch(() => {});
    await self.clients.claim();
  })());
});

// The page asks for this when the person taps "Updated, reload", or by itself
// when it already runs the version this worker brings (src/pwa.js).
self.addEventListener('message', (event) => {
  const d = event.data;
  if (d && d.type === 'skip-waiting') self.skipWaiting();
  // A page back from the back/forward cache names its version again: pages
  // in that cache are not open clients, so a tidy-up while it was away may
  // have dropped its pin (src/pwa.js).
  else if (d && d.type === 'pin' && typeof d.version === 'string' && /^[0-9a-f]{16}$/.test(d.version) && event.source && event.source.id) {
    event.waitUntil(repin(event.source, d.version).catch(() => {}));
  }
});

/**
 * Pins a restored page, then looks for its version's cache. A tidy-up that
 * ran before the pin landed may have dropped it: the page is told, and shows
 * "Updated, reload" (src/pwa.js), since its later modules could only come
 * from another version now.
 */
async function repin(client, version) {
  await pinWithRetry(client.id, version).catch(() => {});
  if (await caches.has(shellCache(version))) return;
  if (typeof client.postMessage === 'function') client.postMessage({ type: 'lost', version });
}

// A restored page names its version only once, so a pin that fails because
// the pins note could not be read is tried again a little later. Without
// that, the page would stay unpinned and a later tidy-up could drop the
// cache it still loads its modules from. The waits are short, since the
// message event keeps the worker alive only for a while.
const PIN_RETRY_WAITS = [250, 1000];
const wait = (ms) => new Promise((resolve) => {
  if (typeof setTimeout === 'function') setTimeout(resolve, ms);
  else resolve();
});

async function pinWithRetry(id, version) {
  for (let i = 0; ; i++) {
    try {
      return await pin(id, version);
    } catch (err) {
      if (i >= PIN_RETRY_WAITS.length) throw err;
      await wait(PIN_RETRY_WAITS[i]);
    }
  }
}

// ---------- which version each page runs ----------

// Client id to SHELL_VERSION, kept in META_CACHE so a restarted or newer
// worker still knows the pages that were open before it.
//
// A load that fails is not kept: the next call reads the note again. Until a
// load succeeds, pins() rejects, so pin() never writes the note (it would
// overwrite every other page's pin with its own) and tidy() deletes nothing.
let pinsLoaded = null;
function pins() {
  if (!pinsLoaded) {
    const loading = readMeta('pins').then((o) => new Map(Object.entries(o && typeof o === 'object' ? o : {})));
    pinsLoaded = loading;
    loading.catch(() => {
      if (pinsLoaded === loading) pinsLoaded = null;
    });
  }
  return pinsLoaded;
}

async function pin(id, version) {
  const map = await pins();
  if (map.get(id) === version) return;
  const had = map.has(id), before = map.get(id);
  map.set(id, version);
  try {
    await writeMeta('pins', Object.fromEntries(map));
  } catch (err) {
    // Not written: the map goes back as it was, so a retry writes it again
    // instead of finding the pin already there.
    if (map.get(id) === version) {
      if (had) map.set(id, before);
      else map.delete(id);
    }
    throw err;
  }
}

// The AI check's worker is a client of its own. Its script is fetched by the
// page, and the fetch names the worker it starts (resultingClientId): the
// worker is pinned to its page's version right there, in the same note as the
// pages, so a worker restarted by the browser in between still knows it.
// Where resultingClientId is missing, the version is noted by script URL and
// passed on to the worker at its first request (and then noted the same way).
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
      event.waitUntil(pin(id, version).catch(() => {}));
      return version;
    }
  }
  return null;
}

/** Notes what a response tells about its page's version. */
function learn(event, path, res, version) {
  const req = event.request;
  if (version && req.destination === 'worker') {
    workerScripts.set(req.url, version);
    if (event.resultingClientId) event.waitUntil(pin(event.resultingClientId, version).catch(() => {}));
  }
  if (path === 'src/version.js' && event.clientId && !version) {
    event.waitUntil(res.clone().text().then((text) => {
      const m = text.match(/SHELL_VERSION = '([^']+)'/);
      if (m) return pin(event.clientId, m[1]);
    }).catch(() => {}));
  }
}

/** A version's own copy of a shell file, if that version is cached. */
async function fromVersion(version, req) {
  // caches.match, not caches.open: never recreate a version's cache.
  return caches.match(req, { cacheName: shellCache(version) });
}

/**
 * Drops the shell caches no open page and no installed worker needs, and the
 * per-version runtime caches of older releases. The AI check's cache stays.
 */
async function tidy() {
  if (self.registration.installing) return; // its cache may be half written
  const keep = new Set([SHELL_CACHE]);
  // Notes that cannot be read throw here: nothing is deleted while it is not
  // known which versions are still needed.
  const latest = await readMeta('latest');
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
    // A shared photo the page never took (it was closed first) goes after a few minutes.
    if (key === `${PREFIX}share`) {
      const res = await (await caches.open(key)).match(new URL('__share/photo', scope()).href);
      if (!(Date.now() - (res?.headers.get('x-at') || 0) < SHARE_MS)) await caches.delete(key);
      continue;
    }
    const oldRuntime = key.startsWith(`${PREFIX}runtime-`);
    let oldShell = key.startsWith(`${PREFIX}shell-`) && !keep.has(key);
    if (oldShell) {
      // A restored page may have pinned itself to this version since keep
      // was built: look at the pins as they are now, right before deleting.
      const now = await pins();
      oldShell = ![...now.values()].some((v) => shellCache(v) === key);
    }
    if (oldRuntime || oldShell) await caches.delete(key);
  }
}

// ---------- fetch ----------

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.search === '?share' && url.href.startsWith(scope())) {
    event.respondWith(shared(req));
    return;
  }
  if (req.method !== 'GET' || req.headers.has('range')) return;
  if (url.origin !== self.location.origin || !url.href.startsWith(scope())) return;
  const path = url.pathname.slice(new URL(scope()).pathname.length);
  if (SELF_CACHED.test(path)) return;
  const reply = req.mode === 'navigate' ? page(event, url, path) : asset(event, url, path);
  // A Cache Storage that fails (disk full, a damaged profile) must never stop
  // the site loading: then it is the network's answer, as with no worker.
  event.respondWith(reply.catch(() => fetch(req)));
});

const SHARE_MS = 5 * 60_000;
const EXT_TYPE = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', gif: 'gif', avif: 'avif', bmp: 'bmp', tif: 'tiff', tiff: 'tiff', heic: 'heic', heif: 'heif' };

/**
 * A photo from Android's share sheet (share_target in manifest.webmanifest):
 * kept in a cache of its own for the page, which opens it and deletes it
 * (takeShared in src/keep.js). The page says so when nothing was kept.
 */
async function shared(req) {
  try {
    // Only Android's share sheet opening the app: a form on another site
    // must not push a picture into it.
    if (req.mode !== 'navigate' || req.headers.get('sec-fetch-site') === 'cross-site') throw 0;
    const f = (await req.formData()).get('photo');
    if (f && typeof f !== 'string') {
      // Some apps share with no type, or application/octet-stream: then the
      // type comes from the name's extension, or stays empty for loadFile in
      // src/app.js, which lets the browser try and says why it failed.
      const ext = EXT_TYPE[/\.(\w+)$/.exec(f.name || '')?.[1].toLowerCase()];
      const type = f.type && f.type !== 'application/octet-stream' ? f.type : ext ? `image/${ext}` : '';
      const headers = { 'x-name': encodeURIComponent(f.name || ''), 'x-at': String(Date.now()) };
      await (await caches.open(`${PREFIX}share`)).put(new URL('__share/photo', scope()).href, new Response(f.slice(0, f.size, type), { headers }));
    }
  } catch { /* the page says it could not open the photo */ }
  return Response.redirect(new URL('./?shared', scope()).href, 303);
}

/** Pages: the network first (so a new version shows at once), then the cached copy, then the app itself. */
async function page(event, url, path) {
  // caches.match with cacheName, never caches.open: an open would recreate an
  // evicted cache empty, and an empty cache would then pass for this version's.
  const shell = { match: (req, o = {}) => caches.match(req, { ...o, cacheName: SHELL_CACHE }) };
  const target = new URL(path === '' ? 'index.html' : path, scope());
  event.waitUntil(tidy().catch(() => {}));
  event.waitUntil(keepAiModule().catch(() => {}));
  refillFailed = 0; // a navigation may try a failed refill again
  try {
    // no-cache: ask the server (a cheap 304 when unchanged) rather than reuse
    // the browser's own copy, which GitHub Pages keeps for ten minutes.
    const res = await fetch(url, { cache: 'no-cache' });
    // A navigation may not be answered with a followed redirect; let the
    // browser follow it itself.
    if (res.redirected) return Response.redirect(res.url, 302);
    // A proxy or captive gateway with no uplink, or a server outage, answers
    // 502, 503 or 504 instead of failing: that is offline too, so the cached
    // copy wins when there is one.
    if (res.status >= 500) return (await pageCopy(url, shell, target).catch(() => undefined)) || res;
    if (res.ok && res.type === 'basic' && !url.search && IN_SHELL.has(target.href.slice(scope().length))) {
      checkShell(event, await shell.match(target).catch(() => undefined), res);
    }
    return res;
  } catch {
    return (await pageCopy(url, shell, target)) || Response.error();
  }
}

/**
 * A runtime module fetched before this worker took the page over (Check now
 * pressed during the very first visit) never passed through it, so the AI
 * check would fail offline with its models stored. Once the AI check has
 * stored anything, a page load with a network fetches the module if missing.
 */
async function keepAiModule() {
  if (!(await caches.has(AI_CACHE))) return;
  const url = new URL(AI_MODULE, scope()).href;
  if (await caches.match(url, { cacheName: RUNTIME_CACHE })) return;
  const res = await fetch(url, { cache: 'no-cache' });
  if (res.ok && res.type === 'basic') await (await caches.open(RUNTIME_CACHE)).put(url, res);
}

/** The cached copy of a page, or undefined. */
async function pageCopy(url, shell, target) {
  // A full example photo or a saved analysis opened in a tab of its own.
  return (await caches.match(url.href, { cacheName: RUNTIME_CACHE }))
    || (await shell.match(target, { ignoreSearch: true }))
    || (await shell.match(new URL('index.html', scope())));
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
    // A gateway or server error is no file: the cached copy, as offline.
    if (res.status >= 500) {
      const hit = await assetCopy(req, shellFile).catch(() => undefined);
      if (hit && shellFile) learn(event, path, hit, version);
      return hit || res;
    }
    if (res.ok && res.type === 'basic') {
      if (shellFile) {
        // Never written into a version's cache one file at a time: that is
        // how a cache ends up half one version, half another.
        // A failing Cache Storage must not cost a second download of the file.
        checkShell(event, await caches.match(req, { cacheName: SHELL_CACHE }).catch(() => undefined), res);
        learn(event, path, res, version);
      } else {
        const copy = res.clone();
        event.waitUntil(caches.open(RUNTIME_CACHE).then((c) => c.put(req, copy)).catch(() => {}));
      }
    }
    return res;
  } catch (err) {
    const hit = await assetCopy(req, shellFile);
    if (hit) {
      if (shellFile) learn(event, path, hit, version);
      return hit;
    }
    throw err;
  }
}

/** This version's cached copy of a file, or undefined. */
async function assetCopy(req, shellFile) {
  return (shellFile && await caches.match(req, { cacheName: SHELL_CACHE }))
    || (await caches.match(req, { cacheName: RUNTIME_CACHE }));
}

// ---------- shell files that changed on the server ----------

// Every push that changes a shell file changes VERSION, so a new worker
// brings the new files. A shell file with a new ETag fetches the whole shell
// again (a cheap 304 per unchanged file) and stores it only once every file
// arrived and the set is exactly this version: a redeploy of the same files.
// Any other set (a deploy still on its way, or a forgotten stamp, which
// test/pwa-update.test.js catches) is never written into this version's
// cache. Without crypto.subtle only src/version.js's own line is checked. A
// new VERSION brings its own cache; this one stays for the pages running it.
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
      // Stored only when every file is exactly this version, as at install.
      // Just after a push the server can hand out new files beside an old
      // sw.js and src/version.js (or the reverse) for a while: those are not
      // this version's, and the pages pinned to it must never get them.
      const bodies = await Promise.all(fresh.map((r) => r.arrayBuffer()));
      if (await notThisVersion(bodies)) return;
      await storeShell(reqs, fresh, bodies);
      stored = true;
    })().catch(() => {}).then(() => {
      if (whole && !stored) refillFailed = Date.now();
      refreshing = null;
    });
  }
  return refreshing;
}
