// Edge cases of the offline shell's one-version-per-page rule: the AI check's
// worker across a service worker restart, a page back from the back/forward
// cache, a deploy that is only partly out, and a Cache Storage that is full
// or missing. sw.js runs in a vm sandbox with a stub network, Cache Storage
// and clients, served from /photo-physics/ as on GitHub Pages (as in
// test/pwa-update.test.js); src/pwa.js runs against a stub page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { shellList, stampOf } from '../scripts/shell-version.js';

const root = new URL('../', import.meta.url);
const swSource = readFileSync(new URL('sw.js', root), 'utf8');
const SCOPE = 'https://example.github.io/photo-physics/';
const keyOf = (r) => (typeof r === 'string' ? r : r.url || String(r)).split('#')[0];
const shellName = (v) => `photo-physics-shell-${v}`;

const unhandled = [];
process.on('unhandledRejection', (e) => { unhandled.push(e); });
const tick = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

// ---------- the sandbox ----------

/**
 * Cache Storage; `fail` makes put, open or keys throw from then on (and
 * match, for the caches whose name it accepts); `hold.keys`, a promise, makes
 * keys wait for it.
 */
function cacheStorage() {
  const fail = { put: null, open: null, keys: null, match: null };
  const hold = { keys: null, asked: 0 };
  const stores = new Map();
  const store = () => {
    const m = new Map();
    return {
      m,
      put: async (req, res) => {
        const body = await res.arrayBuffer();
        if (fail.put && fail.put(m)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        m.set(keyOf(req), { body, headers: [...res.headers] });
      },
      match: async (req, o = {}) => {
        const e = m.get(o.ignoreSearch ? keyOf(req).split('?')[0] : keyOf(req));
        return e ? new Response(e.body.slice(0), { headers: e.headers }) : undefined;
      },
    };
  };
  return {
    stores,
    fail,
    hold,
    open: async (name) => {
      if (fail.open) throw new DOMException('The operation is insecure.', 'SecurityError');
      if (!stores.has(name)) stores.set(name, store());
      return stores.get(name);
    },
    keys: async () => {
      if (fail.keys) throw new DOMException('The operation failed.', 'UnknownError');
      hold.asked++;
      if (hold.keys) await hold.keys;
      return [...stores.keys()];
    },
    delete: async (n) => stores.delete(n),
    has: async (n) => stores.has(n),
    match: async (req, o = {}) => {
      if (fail.match && fail.match(o.cacheName)) throw new DOMException('The operation failed.', 'UnknownError');
      for (const n of (o.cacheName ? [o.cacheName] : [...stores.keys()])) {
        const hit = stores.get(n) && await stores.get(n).match(req, o);
        if (hit) return hit;
      }
      return undefined;
    },
  };
}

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
    const path = new URL(keyOf(req)).pathname.slice('/photo-physics/'.length) || 'index.html';
    net.fetched.push(path);
    const body = (net.override ? net.override(path) : net.release.files).get(path);
    if (!body) return new Response('missing', { status: 404 });
    const res = new Response(body, { headers: { etag: `"${net.release.version}-${path}"` } });
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  return net;
}

/** One service worker instance (a restart is a new one), sharing caches and clients. */
function swInstance(net, caches, clients, source = net.release.files.get('sw.js').toString()) {
  const handlers = {};
  const self = {
    registration: { scope: SCOPE, installing: null },
    location: new URL('sw.js', SCOPE),
    crypto: globalThis.crypto,
    claimed: 0,
    clients: {
      claim: async () => { self.claimed++; },
      matchAll: async () => [...clients.values()],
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
  const get = (path, { client = '', resulting = '', mode = 'no-cors', destination = 'script' } = {}) => run('fetch', {
    clientId: client,
    resultingClientId: resulting,
    request: { url: new URL(path, SCOPE).href, method: 'GET', mode, destination, headers: new Headers() },
  });
  const message = (data, source) => run('message', { data, source: typeof source === 'string' ? { id: source } : source });
  return { run, get, message, self };
}

async function openPage(sw, clients, id) {
  clients.set(id, { id, type: 'window', url: SCOPE });
  await sw.get('', { mode: 'navigate', destination: 'document' });
  for (const p of ['src/app.js', 'src/version.js', 'src/plain.js']) await sw.get(p, { client: id });
}

const text = async (res) => (res ? Buffer.from(await res.arrayBuffer()).toString() : null);
const file = (rel, p) => rel.files.get(p).toString();

/** v1 installed and open in a tab, then v2 pushed and its worker active. */
async function afterPush() {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const r1 = net.release;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  await openPage(sw1, clients, 'tab');
  const r2 = release({ 'src/plain.js': '\n// v2\n', 'src/canvas.js': '\n// v2\n' });
  net.release = r2;
  const sw2 = swInstance(net, caches, clients);
  await sw2.run('install');
  await sw2.run('activate');
  return { net, caches, clients, r1, r2, sw1, sw2 };
}

// ---------- 1. the AI check's worker ----------

test("the AI worker keeps its page's version after the service worker restarts", async () => {
  const { net, caches, clients, r1, sw2 } = await afterPush();
  // The old page starts the AI check; the script fetch names the new worker client.
  assert.equal(await text(await sw2.get('src/detector.js', { client: 'tab', resulting: 'ai', destination: 'worker' })), file(r1, 'src/detector.js'));
  clients.set('ai', { id: 'ai', type: 'worker', url: new URL('src/detector.js', SCOPE).href });
  // The browser stops the idle service worker before the worker's imports come in.
  const sw3 = swInstance(net, caches, clients);
  assert.equal(await text(await sw3.get('src/plain.js', { client: 'ai' })), file(r1, 'src/plain.js'));
  assert.equal(await text(await sw3.get('src/canvas.js', { client: 'ai' })), file(r1, 'src/canvas.js'));
});

test('without resultingClientId, the worker pin is noted at its first request and survives a restart', async () => {
  const { net, caches, clients, r1, sw2 } = await afterPush();
  await sw2.get('src/detector.js', { client: 'tab', destination: 'worker' });
  clients.set('ai', { id: 'ai', type: 'worker', url: new URL('src/detector.js', SCOPE).href });
  assert.equal(await text(await sw2.get('src/canvas.js', { client: 'ai' })), file(r1, 'src/canvas.js'));
  const sw3 = swInstance(net, caches, clients);
  assert.equal(await text(await sw3.get('src/plain.js', { client: 'ai' })), file(r1, 'src/plain.js'));
});

// ---------- 2. back from the back/forward cache ----------

test('a page back from the back/forward cache names its version again, and keeps it', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const r1 = net.release;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  await openPage(sw1, clients, 'old');
  // A push installs v2 (waiting, behind a pill in another tab).
  const r2 = release({ 'src/report.js': '\n// v2\n' });
  net.release = r2;
  const sw2 = swInstance(net, caches, clients);
  await sw2.run('install');

  // The page goes into the back/forward cache: not an open client any more.
  clients.delete('old');
  await openPage(sw1, clients, 'other'); // its navigation tidies up: the pin goes
  // Back again: src/pwa.js names its version.
  clients.set('old', { id: 'old', type: 'window', url: SCOPE });
  await sw1.message({ type: 'pin', version: r1.version }, 'old');
  await sw1.message({ type: 'pin', version: 'not a version' }, 'old'); // ignored

  // v2 takes over; the restored page still gets its own version's modules.
  await sw2.run('activate');
  assert.ok(caches.stores.has(shellName(r1.version)), 'its cache is kept');
  assert.equal(await text(await sw2.get('src/report.js', { client: 'old' })), file(r1, 'src/report.js'));
  assert.equal(await text(await sw2.get('src/report.js', { client: 'other' })), file(r2, 'src/report.js'), 'the tab opened after the push runs v2');
  assert.equal(await text(await sw2.get('src/report.js', { client: 'new' })), file(r2, 'src/report.js'));
});

const listeners = (o) => {
  o.on = {};
  o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
  o.removeEventListener = (t, f) => { o.on[t] = (o.on[t] || []).filter((g) => g !== f); };
  o.fire = (t, e = {}) => { for (const f of [...(o.on[t] || [])]) f(e); };
  return o;
};

/**
 * src/pwa.js on a stub page, as a fresh module instance; `store.has` says
 * whether its version's cache holds its files (`store.empty`: the cache is
 * there, but empty).
 */
async function pwaPage(store) {
  const controller = { sent: [], postMessage(m) { this.sent.push(m); } };
  const reg = listeners({ waiting: null, installing: null, update: async () => {} });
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
  const page = { reloads: 0, controller, bar, container };
  globalThis.location = { reload: () => { page.reloads++; } };
  globalThis.caches = {
    asked: [],
    has: async (name) => {
      if (store.broken) throw new DOMException('The operation is insecure.', 'SecurityError');
      return store.has || !!store.empty;
    },
    match: async (url, o = {}) => {
      globalThis.caches.asked.push(o.cacheName);
      if (store.broken) throw new DOMException('The operation is insecure.', 'SecurityError');
      return store.has && url === new URL('../src/version.js', import.meta.url).href ? new Response('') : undefined;
    },
    open: async () => {
      if (store.broken) throw new DOMException('The operation is insecure.', 'SecurityError');
      return { match: async () => undefined };
    },
  };
  await import(`../src/pwa.js?edges=${Math.random()}`);
  await tick();
  return page;
}
const { SHELL_VERSION } = await import('../src/version.js');

test('restored with its version still cached: it re-pins quietly, no pill', async () => {
  const store = { has: true };
  const p = await pwaPage(store);
  assert.deepEqual(globalThis.caches.asked, [`photo-physics-shell-${SHELL_VERSION}`]);
  window.fire('pageshow', { persisted: false });
  await tick();
  assert.deepEqual(p.controller.sent, [], 'a normal load sends nothing');
  window.fire('pageshow', { persisted: true });
  await tick();
  assert.deepEqual(p.controller.sent, [{ type: 'pin', version: SHELL_VERSION }]);
  assert.equal(p.bar.kids.length, 0);

  // Away again, and this time its version's cache went while it was gone.
  store.has = false;
  window.fire('pageshow', { persisted: true });
  await tick();
  assert.equal(p.bar.kids.length, 1, 'the pill');
  p.bar.kids[0].fire('click');
  assert.equal(p.reloads, 1, 'nothing waits: the tap reloads');
  delete globalThis.caches;
});

test('restored, but its version was never cached (an install that failed): no pill', async () => {
  const p = await pwaPage({ has: false });
  window.fire('pageshow', { persisted: true });
  await tick();
  assert.equal(p.bar.kids.length, 0);
  assert.deepEqual(p.controller.sent, []);
  delete globalThis.caches;
});

test('restored where Cache Storage cannot be read: it re-pins, no pill, nothing unhandled', async () => {
  const p = await pwaPage({ broken: true });
  window.fire('pageshow', { persisted: true });
  document.visibilityState = 'hidden';
  document.fire('visibilitychange');
  await tick();
  assert.deepEqual(p.controller.sent, [{ type: 'pin', version: SHELL_VERSION }]);
  assert.equal(p.bar.kids.length, 0);
  assert.deepEqual(unhandled, []);
  delete globalThis.caches;
});

// ---------- 3. a deploy only partly out ----------

test('a new sw.js beside the old src/version.js is refused whole, and installs once the deploy is out', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const r1 = net.release;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  await openPage(sw1, clients, 'tab');

  // Every file new but src/version.js, whose only change is its stamp line:
  // the stamp leaves that line out, so only the line itself can tell.
  const r2 = release({ 'src/report.js': '\n// v2\n' });
  const lagging = new Map(r2.files);
  lagging.set('src/version.js', r1.files.get('src/version.js'));
  assert.equal(stampOf([...lagging].filter(([p]) => p !== 'sw.js')), r2.version, 'the stamp alone would pass');
  net.release = r2;
  net.override = () => lagging;
  const sw2 = swInstance(net, caches, clients);
  await assert.rejects(sw2.run('install'), /src\/version\.js names/);
  assert.ok(!caches.stores.has(shellName(r2.version)), 'no cache of the new version');
  const latest = await (await caches.match(`${SCOPE}__meta/latest`, { cacheName: 'photo-physics-meta' })).json();
  assert.equal(latest, r1.version, 'the latest note is unchanged');

  // The old worker still serves the open page whole, online and offline.
  assert.equal(await text(await sw1.get('src/report.js', { client: 'tab' })), file(r1, 'src/report.js'));
  net.online = false;
  assert.equal(await text(await sw1.get('src/report.js', { client: 'tab' })), file(r1, 'src/report.js'));
  net.online = true;

  // The deploy settles; the browser's next update check installs it.
  net.override = null;
  const sw3 = swInstance(net, caches, clients);
  await sw3.run('install');
  assert.equal(caches.stores.get(shellName(r2.version)).m.size, shellList().length);
});

test("new files beside the old sw.js and src/version.js never go into the old version's cache", async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const r1 = net.release;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  await openPage(sw1, clients, 'tab');

  const r2 = release({ 'src/report.js': '\n// v2\n' });
  const lagging = new Map(r2.files);
  lagging.set('sw.js', r1.files.get('sw.js'));
  lagging.set('src/version.js', r1.files.get('src/version.js'));
  net.release = r2; // new ETags: the navigation sees a changed index.html
  net.override = () => lagging;
  const before = net.fetched.length;
  await sw1.get('', { mode: 'navigate', destination: 'document' });
  assert.ok(net.fetched.length - before > shellList().length, 'the whole shell was fetched again');

  const cached = await caches.match(new URL('src/report.js', SCOPE).href, { cacheName: shellName(r1.version) });
  assert.equal(await text(cached), file(r1, 'src/report.js'), 'the old cache is still one whole version');
  assert.equal(await text(await sw1.get('src/report.js', { client: 'tab' })), file(r1, 'src/report.js'));
});

// ---------- 4. a full or missing Cache Storage ----------

test('an install that runs out of space leaves no half-written cache', async () => {
  const net = network();
  const caches = cacheStorage();
  caches.fail.put = (m) => m.size >= 5; // room for five files
  const sw = swInstance(net, caches, new Map());
  await assert.rejects(sw.run('install'), (e) => e.name === 'QuotaExceededError');
  assert.ok(!caches.stores.has(shellName(net.release.version)));

  const caches2 = cacheStorage();
  caches2.fail.open = true; // no Cache Storage at all
  await assert.rejects(swInstance(net, caches2, new Map()).run('install'));
  assert.deepEqual([...caches2.stores.keys()], []);
});

test('with every write failing, the page and its files come from the network, and nothing is unhandled', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const r1 = net.release;
  const sw = swInstance(net, caches, clients);
  await sw.run('install');
  await sw.run('activate');
  caches.fail.put = () => true;
  caches.fail.keys = true;

  assert.equal(await text(await sw.get('', { mode: 'navigate', destination: 'document' })), file(r1, 'index.html'));
  await openPage(sw, clients, 'tab');
  net.release.files.set('examples/beaune.json', Buffer.from('{"saved":true}'));
  assert.equal(await text(await sw.get('examples/beaune.json', { client: 'tab', destination: '' })), '{"saved":true}');
  // A shell file lost from the cache: the refill fails to write, and keeps what was there.
  const name = shellName(r1.version);
  caches.stores.get(name).m.delete(new URL('src/report.js', SCOPE).href);
  const before = net.fetched.length;
  assert.equal(await text(await sw.get('src/report.js', { client: 'tab' })), file(r1, 'src/report.js'));
  assert.ok(caches.stores.has(name), 'the cache it had stays');
  assert.equal(caches.stores.get(name).m.size, shellList().length - 1);
  assert.ok(net.fetched.length - before <= shellList().length + 2, 'one download of the file, one refill try');

  // A new worker activating on a broken Cache Storage still takes the pages over.
  const sw2 = swInstance(net, caches, clients);
  await sw2.run('activate');
  assert.equal(sw2.self.claimed, 1);
  await tick();
  assert.deepEqual(unhandled, []);
});

// ---------- 5. found in review ----------

const metaNote = async (caches, key) => {
  const res = await caches.match(`${SCOPE}__meta/${key}`, { cacheName: 'photo-physics-meta' });
  return res ? res.json() : null;
};

test('an evicted shell cache is never recreated empty, and a refill out of space leaves nothing half filled', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const r1 = net.release;
  const name = shellName(r1.version);
  const sw = swInstance(net, caches, clients);
  await sw.run('install');
  await sw.run('activate');
  await openPage(sw, clients, 'tab');

  // Evicted under storage pressure. Offline, nothing reads it back into being.
  caches.stores.delete(name);
  net.online = false;
  await sw.get('', { mode: 'navigate', destination: 'document' });
  await assert.rejects(sw.get('src/report.js', { client: 'tab' }), /offline/, 'nothing cached: the network\'s answer');
  assert.ok(!caches.stores.has(name), 'reads never create the cache');
  net.online = true;

  // Online, the refill runs out of space part way: no half-filled cache stays.
  caches.fail.put = (m) => m.size >= 5;
  await sw.get('', { mode: 'navigate', destination: 'document' });
  assert.ok(!caches.stores.has(name), 'the partial refill is dropped');

  // An empty cache of that name (left by anything else) is not "had" either.
  await caches.open(name);
  await sw.get('', { mode: 'navigate', destination: 'document' });
  assert.ok(!caches.stores.has(name), 'an empty cache counts as none');

  // With room again, the next navigation fills it whole.
  caches.fail.put = null;
  await sw.get('', { mode: 'navigate', destination: 'document' });
  assert.equal(caches.stores.get(name).m.size, shellList().length);
});

test('a restored page whose version cache is there but empty gets the pill', async () => {
  const store = { has: true };
  const p = await pwaPage(store);
  assert.deepEqual(globalThis.caches.asked, [`photo-physics-shell-${SHELL_VERSION}`]);
  store.has = false;
  store.empty = true; // evicted, then recreated empty
  window.fire('pageshow', { persisted: true });
  await tick();
  assert.equal(p.bar.kids.length, 1, 'the pill');
  assert.deepEqual(p.controller.sent, []);
  delete globalThis.caches;
});

/** v1 open in a tab that then went into the back/forward cache; v2 installed, not yet active. */
async function restoredAfterPush() {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const r1 = net.release;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  await openPage(sw1, clients, 'old');
  const r2 = release({ 'src/report.js': '\n// v2\n' });
  net.release = r2;
  const sw2 = swInstance(net, caches, clients);
  await sw2.run('install');
  clients.delete('old'); // in the back/forward cache: not an open client
  return { net, caches, clients, r1, r2, sw1, sw2 };
}
const pageClient = (id) => ({ id, sent: [], postMessage(m) { this.sent.push(m); } });

test('a page that re-pins while a tidy-up is deleting keeps its version cache', async () => {
  const { caches, clients, r1, sw2 } = await restoredAfterPush();
  let open;
  caches.hold.keys = new Promise((r) => { open = r; });
  const asked = caches.hold.asked;
  const activating = sw2.run('activate'); // tidies up: the pin of 'old' goes
  for (let i = 0; caches.hold.asked === asked && i < 200; i++) await new Promise((r) => setImmediate(r));
  assert.ok(caches.hold.asked > asked, 'the tidy-up is listing the caches');

  // Restored right then: src/pwa.js names its version.
  clients.set('old', { id: 'old', type: 'window', url: SCOPE });
  const old = pageClient('old');
  await sw2.message({ type: 'pin', version: r1.version }, old);
  caches.hold.keys = null;
  open();
  await activating;

  assert.ok(caches.stores.has(shellName(r1.version)), 'its cache is kept');
  assert.deepEqual(old.sent, [], 'nothing lost');
  assert.equal(await text(await sw2.get('src/report.js', { client: 'old' })), file(r1, 'src/report.js'));
});

test('a page that re-pins just after its cache went is told, and shows the pill', async () => {
  const { caches, clients, r1, sw2 } = await restoredAfterPush();
  await sw2.run('activate');
  assert.ok(!caches.stores.has(shellName(r1.version)), 'no open page ran v1: its cache went');

  clients.set('old', { id: 'old', type: 'window', url: SCOPE });
  const old = pageClient('old');
  await sw2.message({ type: 'pin', version: r1.version }, old);
  assert.deepEqual(JSON.parse(JSON.stringify(old.sent)), [{ type: 'lost', version: r1.version }]);
  // A pin message with no way to answer is still taken, and nothing throws.
  await sw2.message({ type: 'pin', version: r1.version }, 'old');

  // src/pwa.js: 'lost' for its own version shows the pill, for another nothing.
  const p = await pwaPage({ has: true });
  p.container.fire('message', { data: { type: 'lost', version: 'f'.repeat(16) } });
  p.container.fire('message', { data: { type: 'other' } });
  assert.equal(p.bar.kids.length, 0);
  p.container.fire('message', { data: { type: 'lost', version: SHELL_VERSION } });
  assert.equal(p.bar.kids.length, 1, 'the pill');
  p.bar.kids[0].fire('click');
  assert.equal(p.reloads, 1, 'nothing waits: the tap reloads');
  delete globalThis.caches;
  await tick();
  assert.deepEqual(unhandled, []);
});

test("a failed read of the pins note never wipes other pages' pins, and is tried again", async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const r1 = net.release;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  await openPage(sw1, clients, 'a');
  assert.deepEqual(await metaNote(caches, 'pins'), { a: r1.version });

  // A restarted worker whose first read of the note fails.
  const sw2 = swInstance(net, caches, clients);
  caches.fail.match = (n) => n === 'photo-physics-meta';
  clients.set('b', { id: 'b', type: 'window', url: SCOPE });
  await sw2.message({ type: 'pin', version: r1.version }, 'b');
  caches.fail.match = null;
  assert.deepEqual(await metaNote(caches, 'pins'), { a: r1.version }, 'the note is not overwritten while unknown');

  // The next pin reads the note again, and adds to it.
  clients.set('c', { id: 'c', type: 'window', url: SCOPE });
  await sw2.message({ type: 'pin', version: r1.version }, 'c');
  assert.deepEqual(await metaNote(caches, 'pins'), { a: r1.version, c: r1.version });
});

test('a tidy-up that cannot read the notes deletes nothing', async () => {
  const net = network();
  const caches = cacheStorage();
  const clients = new Map();
  const r1 = net.release;
  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  await openPage(sw1, clients, 'tab');
  await caches.open('photo-physics-runtime-2026-12-01.1');
  net.release = release({ 'src/report.js': '\n// v2\n' });
  const sw2 = swInstance(net, caches, clients);
  await sw2.run('install');

  // A fresh worker activates while the notes cannot be read.
  const sw3 = swInstance(net, caches, clients);
  caches.fail.match = (n) => n === 'photo-physics-meta';
  await sw3.run('activate');
  assert.equal(sw3.self.claimed, 1, 'it still takes the pages over');
  assert.ok(caches.stores.has(shellName(r1.version)), "the open page's version stays");
  assert.ok(caches.stores.has('photo-physics-runtime-2026-12-01.1'), 'nothing at all is deleted');

  // Readable again: the next tidy-up keeps what the open page needs.
  caches.fail.match = null;
  await sw3.get('', { mode: 'navigate', destination: 'document' });
  assert.ok(caches.stores.has(shellName(r1.version)));
  assert.ok(!caches.stores.has('photo-physics-runtime-2026-12-01.1'));
  assert.equal(await text(await sw3.get('src/report.js', { client: 'tab' })), file(r1, 'src/report.js'));
});
