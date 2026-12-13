// The update pill wakes the newest waiting service worker. A version that
// installs while the pill is already showing replaces the one it was made
// for, which is then redundant and would ignore the message. src/pwa.js runs
// here against a stub service worker container.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const listeners = (o) => {
  o.on = {};
  o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
  o.removeEventListener = (t, f) => { o.on[t] = (o.on[t] || []).filter((g) => g !== f); };
  o.fire = (t, e = {}) => { for (const f of [...(o.on[t] || [])]) f(e); };
  return o;
};

const worker = (name) => listeners({ name, state: 'installing', sent: [], postMessage(m) { this.sent.push(m); } });

test('the pill wakes the newest waiting worker, not the one it was made for', async () => {
  const first = worker('first');
  first.state = 'installed';
  const reg = listeners({ waiting: first, installing: null, update: async () => {} });
  const container = listeners({ controller: {}, register: async () => reg });
  Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker: container }, configurable: true, writable: true });
  globalThis.window = listeners({ isSecureContext: true });
  // Events as the browser runs them: dispatchEvent is false once a listener cancels.
  window.dispatchEvent = (e) => { window.fire(e.type, e); return !e.defaultPrevented; };
  let hold = 0;
  window.addEventListener('pwa-reload', (e) => { if (hold > 0) { hold--; e.preventDefault(); } });
  const bar = { kids: [], append(n) { this.kids.push(n); } };
  globalThis.document = listeners({
    readyState: 'complete',
    visibilityState: 'visible',
    querySelector: (q) => (q === '.topbar .brand' ? bar : null),
    createElement: () => listeners({ disabled: false, setAttribute() {} }),
  });
  let reloads = 0;
  globalThis.location = { reload: () => { reloads++; } };

  await import('../src/pwa.js');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(bar.kids.length, 1, 'an update gets the pill');
  const pill = bar.kids[0];

  // A newer version installs while the pill shows; the first is now redundant.
  const second = worker('second');
  reg.installing = second;
  reg.fire('updatefound');
  second.state = 'installed';
  first.state = 'redundant';
  reg.waiting = second;
  reg.installing = null;
  second.fire('statechange');
  assert.equal(bar.kids.length, 1, 'still one pill');

  // The app holds the first tap (unsaved marks): nothing is woken, the pill stays live.
  hold = 1;
  pill.fire('click');
  assert.deepEqual(second.sent, [], 'a held tap wakes nothing');
  assert.equal(pill.disabled, false);
  container.fire('controllerchange');
  assert.equal(reloads, 0, 'a held tap never reloads');

  pill.fire('click');
  assert.deepEqual(second.sent, [{ type: 'skip-waiting' }]);
  assert.deepEqual(first.sent, []);
  assert.equal(pill.disabled, true);

  // Tapped, but the version it woke was replaced before taking over: the
  // pill comes back for the next one and wakes that.
  const third = worker('third');
  reg.installing = third;
  reg.fire('updatefound');
  third.state = 'installed';
  reg.waiting = third;
  third.fire('statechange');
  assert.equal(pill.disabled, false);
  pill.fire('click');
  assert.deepEqual(third.sent, [{ type: 'skip-waiting' }]);
  assert.equal(second.sent.length, 1);

  container.fire('controllerchange');
  assert.equal(reloads, 1);
});

// ---------------------------------------------------------------------------
// Updates that land whole: the precache list, the version stamp, one version
// per page, and the pill's choices. sw.js runs in a vm sandbox with a stub
// network, Cache Storage and clients, served from /photo-physics/ as on
// GitHub Pages; the hashing is Node's own Web Crypto.
// ---------------------------------------------------------------------------

import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { shellList, shellVersion, recordedVersions, stampOf } from '../scripts/shell-version.js';

const root = new URL('../', import.meta.url);
const readText = (p) => readFileSync(new URL(p, root), 'utf8');
const swSource = readText('sw.js');
const SELF_CACHED = new RegExp(swSource.match(/const SELF_CACHED = \/(.*)\/;/)[1]);

// ---------- 1. the precache list against the import graph ----------

const local = (ref) => ref && !/^(?:data:|https?:|#|mailto:|\/\/)/.test(ref);
const resolve = (from, ref) => new URL(ref, new URL(from, 'file:///')).pathname.slice(1);

/** What a file pulls in when it is loaded, as repo paths. */
function refsOf(path) {
  const text = readText(path);
  const out = [];
  if (path.endsWith('.html')) {
    for (const m of text.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g)) out.push(m[1]);
    for (const m of text.matchAll(/<link\b[^>]*\brel="(?:modulepreload|stylesheet|manifest|icon|apple-touch-icon)"[^>]*\bhref="([^"]+)"/g)) out.push(m[1]);
  } else if (path.endsWith('.js')) {
    for (const m of text.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+'(\.[^']+)'/gm)) out.push(m[1]);
    for (const m of text.matchAll(/^\s*import\s+'(\.[^']+)'/gm)) out.push(m[1]);
    for (const m of text.matchAll(/\bimport\(\s*'(\.[^']+)'\s*\)/g)) out.push(m[1]);
    // Workers and other files named next to the module: new URL('./x.js', import.meta.url).
    for (const m of text.matchAll(/new URL\(\s*'(\.[^']+\.[a-z]+)'\s*,\s*import\.meta\.url\s*\)/g)) out.push(m[1]);
  } else if (path.endsWith('.css')) {
    for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) out.push(m[1]);
  } else if (path.endsWith('.webmanifest')) {
    for (const i of JSON.parse(text).icons || []) out.push(i.src);
  }
  return out.filter(local).map((r) => resolve(path, r.split(/[?#]/)[0]));
}

function reachable() {
  const seen = new Set();
  const walk = (p) => {
    if (seen.has(p)) return;
    seen.add(p);
    if (existsSync(new URL(p, root)) && /\.(?:html|js|css|webmanifest)$/.test(p)) for (const q of refsOf(p)) walk(q);
  };
  walk('index.html');
  walk('how-it-works.html');
  return seen;
}

test('every file the pages load, at startup or later, is precached or cached by its own rule', () => {
  const shell = new Set(shellList());
  const reached = reachable();
  // The walk finds the startup modules, the import() ones, the AI worker and the manifest icons.
  for (const p of ['src/app.js', 'src/pwa.js', 'src/report.js', 'src/vanish.js', 'src/detector.js', 'manifest.webmanifest', 'icons/icon-maskable-512.png', 'doc.css']) {
    assert.ok(reached.has(p), `the walk reaches ${p}`);
  }
  for (const p of reached) {
    assert.ok(existsSync(new URL(p, root)), `${p} is loaded but does not exist`);
    if (p === 'sw.js') continue; // the worker itself; the browser keeps it
    // src/c2pa.js loads only for a file with content credentials, and
    // src/siglip.js only in the AI check's worker; both are cached on first
    // use (see ON_DEMAND in test/pwa.test.js).
    if (p === 'src/c2pa.js' || p === 'src/siglip.js') { assert.ok(!shell.has(p)); continue; }
    assert.ok(shell.has(p) || SELF_CACHED.test(p), `${p} is loaded by the app but not precached in sw.js's SHELL list`);
  }
});

test('every precached file exists, once', () => {
  const shell = shellList();
  for (const p of shell) assert.ok(existsSync(new URL(p, root)), `sw.js precaches ${p}, which does not exist`);
  assert.equal(new Set(shell).size, shell.length);
});

// ---------- 2. the version stamp ----------

test('the version stamp matches the precached files (run node scripts/shell-version.js --write)', () => {
  const now = shellVersion();
  const rec = recordedVersions();
  assert.match(now, /^[0-9a-f]{16}$/);
  assert.equal(rec.sw, now, `sw.js VERSION is ${rec.sw} but the precached files are ${now}: run node scripts/shell-version.js --write`);
  assert.equal(rec.page, now, `src/version.js SHELL_VERSION is ${rec.page} but the precached files are ${now}: run node scripts/shell-version.js --write`);
});

test('the stamp changes with any precached file, but not with the stamp line itself', () => {
  const files = shellList().map((p) => [p, readFileSync(new URL(p, root))]);
  const base = stampOf(files);
  for (const i of [0, files.findIndex(([p]) => p === 'src/report.js'), files.findIndex(([p]) => p === 'icons/icon-192.png')]) {
    const changed = files.map(([p, b], j) => [p, j === i ? Buffer.concat([b, Buffer.from(' ')]) : b]);
    assert.notEqual(stampOf(changed), base, `a change to ${files[i][0]} changes the stamp`);
  }
  const v = files.findIndex(([p]) => p === 'src/version.js');
  const restamped = files.map(([p, b], j) => [p, j === v ? Buffer.from(b.toString().replace(/SHELL_VERSION = '[^']*'/, "SHELL_VERSION = 'something-else'")) : b]);
  assert.equal(stampOf(restamped), base);
});

// ---------- the sandbox ----------

const SCOPE = 'https://example.github.io/photo-physics/';
const keyOf = (r) => (typeof r === 'string' ? r : r.url || String(r)).split('#')[0];

function cacheStorage() {
  const stores = new Map();
  const store = () => {
    const m = new Map();
    const get = (req, o = {}) => {
      const k = o.ignoreSearch ? keyOf(req).split('?')[0] : keyOf(req);
      const e = m.get(k);
      return e ? new Response(e.body.slice(0), { headers: e.headers }) : undefined;
    };
    return {
      m,
      put: async (req, res) => { m.set(keyOf(req), { body: await res.arrayBuffer(), headers: [...res.headers] }); },
      match: async (req, o) => get(req, o),
    };
  };
  return {
    stores,
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, store());
      return stores.get(name);
    },
    keys: async () => [...stores.keys()],
    delete: async (n) => stores.delete(n),
    has: async (n) => stores.has(n),
    match: async (req, o = {}) => {
      for (const n of (o.cacheName ? [o.cacheName] : [...stores.keys()])) {
        const hit = stores.get(n) && await stores.get(n).match(req, o);
        if (hit) return hit;
      }
      return undefined;
    },
  };
}

// The repo's files, with some changed: a "release" the stub server hands out.
const repoFiles = () => new Map(shellList().map((p) => [p, readFileSync(new URL(p, root))]));
function release(changes = {}) {
  const files = repoFiles();
  for (const [p, extra] of Object.entries(changes)) files.set(p, Buffer.concat([files.get(p), Buffer.from(extra)]));
  const version = stampOf([...files]);
  files.set('src/version.js', Buffer.from(files.get('src/version.js').toString().replace(/SHELL_VERSION = '[^']*'/, `SHELL_VERSION = '${version}'`)));
  files.set('sw.js', Buffer.from(swSource.replace(/^const VERSION = '[^']*';$/m, `const VERSION = '${version}';`)));
  return { version, files };
}

function network() {
  const net = { release: release(), online: true, fetched: [], override: null };
  net.fetch = async (req) => {
    if (!net.online) throw new TypeError('offline');
    const url = new URL(keyOf(req));
    const path = url.pathname.slice('/photo-physics/'.length) || 'index.html';
    net.fetched.push(path);
    const files = net.override ? net.override(path) : net.release.files;
    const body = files.get(path);
    if (!body) return new Response('missing', { status: 404 });
    const res = new Response(body, { headers: { etag: `"${net.release.version}-${path}"` } });
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  return net;
}

/** One service worker instance, from the given sw.js text, sharing caches and clients. */
function swInstance(net, caches, clients, source = net.release.files.get('sw.js').toString(), hooks = {}) {
  const handlers = {};
  const self = {
    registration: { scope: SCOPE, installing: null },
    location: new URL('sw.js', SCOPE),
    crypto: globalThis.crypto,
    clients: {
      claim: async () => {},
      matchAll: () => (hooks.matchAll ? hooks.matchAll() : Promise.resolve([...clients.values()])),
      get: async (id) => clients.get(id),
    },
    skipWaiting: () => {},
    addEventListener: (t, f) => { handlers[t] = f; },
  };
  const sandbox = { self, caches, fetch: net.fetch, location: self.location, URL, Request, Response, Headers, TextEncoder, TextDecoder, Promise, console };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const run = async (type, event = {}) => {
    const pending = [];
    let reply;
    handlers[type]({ ...event, waitUntil: (p) => { pending.push(p); }, respondWith: (p) => { reply = p; } });
    const res = reply && await reply;
    while (pending.length) await pending.shift();
    return res;
  };
  const get = (path, { client = '', mode = 'no-cors', destination = 'script' } = {}) => run('fetch', {
    clientId: client,
    request: { url: new URL(path, SCOPE).href, method: 'GET', mode, destination, headers: new Headers() },
  });
  return { run, get };
}

/** A page: opened by navigation, then its startup modules (version.js among them). */
async function openPage(sw, clients, id) {
  clients.set(id, { id, type: 'window', url: SCOPE });
  const html = await (await sw.get('', { mode: 'navigate', destination: 'document' })).text();
  for (const p of ['src/app.js', 'src/version.js', 'src/plain.js']) await sw.get(p, { client: id });
  return html;
}

const text = async (res) => (res ? Buffer.from(await res.arrayBuffer()).toString() : null);

// ---------- 2b. the install takes one whole version or nothing ----------

test('the install stores the shell only when the files are the version sw.js names', async () => {
  const net = network();
  const caches = cacheStorage();
  const sw = swInstance(net, caches, new Map());
  await sw.run('install');
  const v = net.release.version;
  assert.ok(caches.stores.has(`photo-physics-shell-${v}`), 'a whole release installs');
  assert.equal(caches.stores.get(`photo-physics-shell-${v}`).m.size, shellList().length);

  // Just after a push: the new sw.js, but one file still old on the server.
  const next = release({ 'src/report.js': '\n// v2\n' });
  const mixed = new Map(next.files);
  mixed.set('src/report.js', net.release.files.get('src/report.js'));
  net.release = next;
  net.override = () => mixed;
  const caches2 = cacheStorage();
  const sw2 = swInstance(net, caches2, new Map());
  await assert.rejects(sw2.run('install'), /not [0-9a-f]{16}/);
  assert.ok(!caches2.stores.has(`photo-physics-shell-${next.version}`), 'nothing half one version is kept');
});

// ---------- 3. one version per page ----------

test('a page keeps its version for modules it loads later, through a push and a new worker', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const v1 = net.release.version;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');

  await openPage(sw1, clients, 'old-tab');

  // A push: report.js and plain.js change, and so does the stamp.
  const r2 = release({ 'src/report.js': '\n// v2\n', 'src/plain.js': '\n// v2\n' });
  net.release = r2;
  const want = (p, rel) => rel.files.get(p).toString();
  const v1files = release();

  // Online, the old page's late import is its own version, not the server's.
  assert.equal(await text(await sw1.get('src/report.js', { client: 'old-tab' })), want('src/report.js', v1files));
  // A new page gets the new version from the network.
  await openPage(sw1, clients, 'new-tab');
  assert.equal(await text(await sw1.get('src/report.js', { client: 'new-tab' })), want('src/report.js', r2));
  // The old worker leaves its own cache alone: a new worker is coming.
  assert.equal(await text(await caches.match(new URL('src/report.js', SCOPE).href, { cacheName: `photo-physics-shell-${v1}` })), want('src/report.js', v1files));

  // The new worker installs and takes over (another tab tapped the pill).
  const sw2 = swInstance(net, caches, clients);
  await sw2.run('install');
  await sw2.run('activate');
  assert.ok(caches.stores.has(`photo-physics-shell-${v1}`), 'the old version stays while a page runs it');
  assert.equal(await text(await sw2.get('src/plain.js', { client: 'old-tab' })), want('src/plain.js', v1files), 'old page, new worker: still its own version');
  assert.equal(await text(await sw2.get('src/plain.js', { client: 'new-tab' })), want('src/plain.js', r2));

  // The AI check's worker, started by the old page, gets the old page's modules too.
  await sw2.get('src/detector.js', { client: 'old-tab', destination: 'worker' });
  clients.set('ai-worker', { id: 'ai-worker', type: 'worker', url: new URL('src/detector.js', SCOPE).href });
  assert.equal(await text(await sw2.get('src/plain.js', { client: 'ai-worker' })), want('src/plain.js', v1files));

  // Offline, each page still gets its own version.
  net.online = false;
  assert.equal(await text(await sw2.get('src/report.js', { client: 'old-tab' })), want('src/report.js', v1files));
  assert.equal(await text(await sw2.get('src/report.js', { client: 'new-tab' })), want('src/report.js', r2));
  net.online = true;

  // The old page closes: the next tidy-up drops its version's cache.
  clients.delete('old-tab');
  clients.delete('ai-worker');
  await sw2.get('', { mode: 'navigate', destination: 'document' });
  assert.ok(!caches.stores.has(`photo-physics-shell-${v1}`), 'no page runs the old version: its cache goes');
  assert.ok(caches.stores.has(`photo-physics-shell-${r2.version}`));
});

test('a new worker learns the open pages from the note the old one kept', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const v1files = net.release.files;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  await openPage(sw1, clients, 'tab');
  net.release = release({ 'src/demo.js': '\n// v2\n' });
  // A fresh worker instance (as after the browser stopped the old one).
  const sw2 = swInstance(net, caches, clients);
  await sw2.run('install');
  await sw2.run('activate');
  assert.equal(await text(await sw2.get('src/demo.js', { client: 'tab' })), v1files.get('src/demo.js').toString());
});

test('the runtime cache outlives versions; old per-version runtime caches go', async () => {
  const net = network();
  const caches = cacheStorage();
  await caches.open('photo-physics-runtime-2026-12-01.1');
  await caches.open('photo-physics-ai-v2');
  const sw = swInstance(net, caches, new Map());
  await sw.run('install');
  await sw.run('activate');
  assert.ok(!caches.stores.has('photo-physics-runtime-2026-12-01.1'));
  assert.ok(caches.stores.has('photo-physics-ai-v2'), "the AI check's own cache stays");
  net.release.files.set('examples/beaune.json', Buffer.from('{}'));
  await sw.get('examples/beaune.json', { destination: '' });
  assert.ok(caches.stores.get('photo-physics-runtime').m.size === 1);
  assert.ok(!swSource.match(/RUNTIME_CACHE = .*VERSION/), 'not named after VERSION');
});

// ---------- 5. the model is never precached ----------

test('the AI model and runtime are not precached and pass by the worker untouched', async () => {
  for (const p of shellList()) assert.ok(!/^(models|vendor)\//.test(p), `${p} must not be precached`);
  const net = network();
  const sw = swInstance(net, cacheStorage(), new Map());
  for (const p of ['models/commfor-384-probe/model.onnx.part-a', 'vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm']) {
    assert.equal(await sw.get(p, { client: 'x', destination: '' }), undefined, `${p} is left to src/detector.js`);
  }
  assert.ok(!net.fetched.some((p) => p.startsWith('models/')));
});

// ---------- 4. the pill ----------

/** src/pwa.js on a stub page, as a fresh module instance. */
async function pwaPage({ controller = {}, waiting = null, installing = null, installed = null } = {}) {
  const reg = listeners({ waiting, installing, update: async () => {} });
  const container = listeners({ controller, register: async () => reg });
  Object.defineProperty(globalThis, 'navigator', { value: { serviceWorker: container }, configurable: true, writable: true });
  globalThis.window = listeners({ isSecureContext: true });
  window.dispatchEvent = (e) => { window.fire(e.type, e); return !e.defaultPrevented; };
  const bar = { kids: [], append(n) { this.kids.push(n); } };
  globalThis.document = listeners({
    readyState: 'complete',
    visibilityState: 'visible',
    querySelector: (q) => (q === '.topbar .brand' ? bar : null),
    createElement: () => listeners({ disabled: false, setAttribute() {} }),
  });
  const page = { reloads: 0, reg, container, bar };
  globalThis.location = { reload: () => { page.reloads++; } };
  globalThis.caches = {
    open: async () => ({ match: async () => (installed ? new Response(JSON.stringify(installed)) : undefined) }),
  };
  await import(`../src/pwa.js?page=${Math.random()}`);
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  return page;
}
const settle = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0)); };
const { SHELL_VERSION } = await import('../src/version.js');

test('a page that already runs the waiting version wakes it quietly: no pill, no reload', async () => {
  const w = worker('w');
  w.state = 'installed';
  const p = await pwaPage({ waiting: w, installed: SHELL_VERSION });
  assert.equal(p.bar.kids.length, 0, 'no pill');
  assert.deepEqual(w.sent, [{ type: 'skip-waiting' }]);
  p.container.fire('controllerchange');
  await settle();
  assert.equal(p.reloads, 0, 'never reloaded under the person');
  assert.equal(p.bar.kids.length, 0);
  delete globalThis.caches;
});

test('an older page gets the pill, and only a tap reloads it', async () => {
  const w = worker('w');
  w.state = 'installed';
  const p = await pwaPage({ waiting: w, installed: 'f'.repeat(16) });
  assert.equal(p.bar.kids.length, 1, 'the pill');
  assert.deepEqual(w.sent, [], 'nothing woken without a tap');
  p.bar.kids[0].fire('click');
  assert.deepEqual(w.sent, [{ type: 'skip-waiting' }]);
  p.container.fire('controllerchange');
  p.container.fire('controllerchange');
  assert.equal(p.reloads, 1, 'one reload, however many controller changes');
  delete globalThis.caches;
});

test('the first install taking the page over is not an update', async () => {
  const p = await pwaPage({ controller: null, installed: 'f'.repeat(16) });
  p.container.fire('controllerchange');
  await settle();
  assert.equal(p.bar.kids.length, 0);
  assert.equal(p.reloads, 0);
  delete globalThis.caches;
});

test('another tab woke a newer version: this page gets the pill, not a reload', async () => {
  const p = await pwaPage({ installed: 'f'.repeat(16) });
  p.container.fire('controllerchange');
  await settle();
  assert.equal(p.bar.kids.length, 1);
  assert.equal(p.reloads, 0);
  p.bar.kids[0].fire('click');
  assert.equal(p.reloads, 1, 'nothing waits: the tap reloads');
  delete globalThis.caches;
});

// ---------- 6. found in review ----------

test('an update already installing when the page registers still gets its pill', async () => {
  // The browser checks for a new sw.js on the navigation itself, so the new
  // worker is often installing before the page's load event registers, and
  // its updatefound has already fired.
  const w = worker('w');
  const p = await pwaPage({ installing: w, installed: 'f'.repeat(16) });
  assert.equal(p.bar.kids.length, 0, 'nothing yet: it is still installing');
  w.state = 'installed';
  p.reg.waiting = w;
  p.reg.installing = null;
  w.fire('statechange');
  await settle();
  assert.equal(p.bar.kids.length, 1, 'the pill, once it waits');
  delete globalThis.caches;

  // And a page that already runs that version wakes it quietly.
  const q = worker('q');
  const p2 = await pwaPage({ installing: q, installed: SHELL_VERSION });
  q.state = 'installed';
  p2.reg.waiting = q;
  p2.reg.installing = null;
  q.fire('statechange');
  await settle();
  assert.deepEqual(q.sent, [{ type: 'skip-waiting' }]);
  assert.equal(p2.bar.kids.length, 0);
  delete globalThis.caches;
});

test('a broken Cache Storage never stops the site loading online', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const sw = swInstance(net, caches, clients);
  await sw.run('install');
  await sw.run('activate');
  await openPage(sw, clients, 'tab');
  // The browser's cache backend fails from now on (disk full, a corrupt profile).
  const broken = async () => { throw new Error('UnknownError'); };
  caches.open = broken;
  caches.match = broken;
  caches.has = broken;
  caches.keys = broken;
  const page = await sw.get('', { mode: 'navigate', destination: 'document' });
  assert.equal(await text(page), net.release.files.get('index.html').toString(), 'the page still comes from the network');
  const mod = await sw.get('src/report.js', { client: 'tab' });
  assert.equal(await text(mod), net.release.files.get('src/report.js').toString(), 'and so do its modules');
});

test("a push whose sw.js the server still has old is not written into the old version's cache", async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const v1files = net.release.files;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  await openPage(sw1, clients, 'old-tab');

  // Mid-deploy: every file is the new release except sw.js, still the old one.
  const r2 = release({ 'src/report.js': '\n// v2\n' });
  const lagging = new Map(r2.files);
  lagging.set('sw.js', v1files.get('sw.js'));
  net.release = r2;
  net.override = () => lagging;
  await sw1.get('', { mode: 'navigate', destination: 'document' });

  assert.equal(await text(await sw1.get('src/report.js', { client: 'old-tab' })), v1files.get('src/report.js').toString(), 'the old page keeps its own version');
  net.online = false;
  assert.equal(await text(await sw1.get('src/report.js')), v1files.get('src/report.js').toString(), "offline, this worker's cache is still one whole version");
});

test('a page that pins its version while a tidy-up runs keeps its pin', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  let gate;
  let asked = false;
  const hooks = {};
  const sw1 = swInstance(net, caches, clients, undefined, hooks);
  await sw1.run('install');
  await sw1.run('activate');

  // A tidy-up (another tab's navigation) asks which pages are open...
  hooks.matchAll = async () => {
    const snapshot = [...clients.values()];
    asked = true;
    await new Promise((r) => { gate = r; });
    return snapshot;
  };
  const nav = sw1.get('', { mode: 'navigate', destination: 'document' });
  for (let i = 0; !asked && i < 200; i++) await new Promise((r) => setImmediate(r));
  assert.ok(asked, 'the navigation tidies up');
  // ...and a tab restored at the same moment starts before the answer comes.
  clients.set('restored', { id: 'restored', type: 'window', url: SCOPE });
  await sw1.get('src/version.js', { client: 'restored' });
  gate();
  await nav;
  hooks.matchAll = null;

  // A new version takes over; the restored tab still gets its own modules.
  const v1files = net.release.files;
  net.release = release({ 'src/report.js': '\n// v2\n' });
  const sw2 = swInstance(net, caches, clients);
  await sw2.run('install');
  await sw2.run('activate');
  assert.equal(await text(await sw2.get('src/report.js', { client: 'restored' })), v1files.get('src/report.js').toString());
});

// ---------- 7. offline after the shell cache went ----------

test("a shell cache the browser dropped is refilled whole, once, from this version's files", async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const v = net.release.version;
  const name = `photo-physics-shell-${v}`;
  const sw = swInstance(net, caches, clients);
  await sw.run('install');
  await sw.run('activate');
  await openPage(sw, clients, 'tab');

  // Evicted under storage pressure: the next navigation online fills it again.
  caches.stores.delete(name);
  await sw.get('', { mode: 'navigate', destination: 'document' });
  assert.equal(caches.stores.get(name).m.size, shellList().length, 'the whole shell is back');

  // One file of it lost: the next request for that file refills it.
  caches.stores.get(name).m.delete(new URL('src/report.js', SCOPE).href);
  await sw.get('src/report.js', { client: 'tab' });
  assert.equal(caches.stores.get(name).m.size, shellList().length);

  net.online = false;
  assert.equal(await text(await sw.get('src/report.js', { client: 'tab' })), net.release.files.get('src/report.js').toString());
  assert.equal(await text(await sw.get('how-it-works.html', { mode: 'navigate', destination: 'document' })), net.release.files.get('how-it-works.html').toString());
});

test('a refill never stores files of another version, and does not retry on every request', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const v1files = net.release.files;
  const name = `photo-physics-shell-${net.release.version}`;
  const sw = swInstance(net, caches, clients);
  await sw.run('install');
  await sw.run('activate');
  await openPage(sw, clients, 'tab');
  caches.stores.delete(name);

  // Mid-deploy: new files, the server's sw.js still this version.
  const r2 = release({ 'src/report.js': '\n// v2\n' });
  const lagging = new Map(r2.files);
  lagging.set('sw.js', v1files.get('sw.js'));
  net.release = r2;
  net.override = () => lagging;
  await sw.get('src/report.js', { client: 'tab' });
  const kept = caches.stores.get(name);
  assert.ok(!kept || kept.m.size === 0, 'nothing of the other version is written');

  // The failed attempt is not repeated by the next requests...
  let before = net.fetched.length;
  await sw.get('src/plain.js', { client: 'tab' });
  await sw.get('src/app.js', { client: 'tab' });
  assert.equal(net.fetched.length - before, 2, 'only the two files asked for');

  // ...but a navigation tries again, and with this version's files it succeeds.
  net.override = null;
  net.release = release();
  before = net.fetched.length;
  await sw.get('', { mode: 'navigate', destination: 'document' });
  assert.ok(net.fetched.length - before > shellList().length, 'the navigation retried');
  assert.equal(caches.stores.get(name).m.size, shellList().length);
});

test('an offline navigation to a file kept in the runtime cache gets that file, not the app', async () => {
  const net = network();
  const caches = cacheStorage();
  const sw = swInstance(net, caches, new Map());
  await sw.run('install');
  await sw.run('activate');
  net.release.files.set('examples/beaune.jpg', Buffer.from('JPEG-BYTES'));
  net.release.files.set('examples/beaune.json', Buffer.from('{"saved":true}'));
  await sw.get('examples/beaune.jpg', { client: 'tab', destination: 'image' });
  await sw.get('examples/beaune.json', { client: 'tab', destination: '' });
  net.online = false;
  assert.equal(await text(await sw.get('examples/beaune.jpg', { mode: 'navigate', destination: 'document' })), 'JPEG-BYTES');
  assert.equal(await text(await sw.get('examples/beaune.json', { mode: 'navigate', destination: 'document' })), '{"saved":true}');
  // Anything else still falls back to the app.
  assert.equal(await text(await sw.get('somewhere', { mode: 'navigate', destination: 'document' })), net.release.files.get('index.html').toString());
});
