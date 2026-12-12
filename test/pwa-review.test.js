// Found in review of the offline and update flow.
//
// A page opened before any service worker controlled it (the first visit)
// loads its startup modules straight from the network, so sw.js never sees
// its src/version.js and never pins it. The first install then takes it over
// (clients.claim()). If a later version activates while that page is still
// open, the tidy-up finds no pin and drops the page's version cache, and the
// page's later modules (cards.js, report.js, ...) come from the new version.
// src/pwa.js now names its version when the first worker takes it over.
//
// sw.js runs in a vm sandbox and src/pwa.js on a stub page, as in
// test/pwa-edges.test.js.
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
const tick = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

function cacheStorage() {
  const stores = new Map();
  const store = () => {
    const m = new Map();
    return {
      m,
      put: async (req, res) => { m.set(keyOf(req), { body: await res.arrayBuffer(), headers: [...res.headers] }); },
      match: async (req, o = {}) => {
        const e = m.get(o.ignoreSearch ? keyOf(req).split('?')[0] : keyOf(req));
        return e ? new Response(e.body.slice(0), { headers: e.headers }) : undefined;
      },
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

const repoFiles = () => new Map(shellList().map((p) => [p, readFileSync(new URL(p, root))]));
function release(changes = {}) {
  const files = repoFiles();
  for (const [p, extra] of Object.entries(changes)) files.set(p, Buffer.concat([files.get(p), Buffer.from(extra)]));
  const version = stampOf([...files]);
  files.set('src/version.js', Buffer.from(files.get('src/version.js').toString().replace(/SHELL_VERSION = '[^']*'/, `SHELL_VERSION = '${version}'`)));
  files.set('sw.js', Buffer.from(swSource.replace(/^const VERSION = '[^']*';$/m, `const VERSION = '${version}';`)));
  return { version, files };
}

function network(rel = release()) {
  const net = { release: rel };
  net.fetch = async (req) => {
    const path = new URL(keyOf(req)).pathname.slice('/photo-physics/'.length) || 'index.html';
    const body = net.release.files.get(path);
    if (!body) return new Response('missing', { status: 404 });
    const res = new Response(body, { headers: { etag: `"${net.release.version}-${path}"` } });
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  return net;
}

function swInstance(net, caches, clients) {
  const handlers = {};
  const self = {
    registration: { scope: SCOPE, installing: null },
    location: new URL('sw.js', SCOPE),
    crypto: globalThis.crypto,
    clients: {
      claim: async () => {},
      matchAll: async () => [...clients.values()],
      get: async (id) => clients.get(id),
    },
    skipWaiting: () => {},
    addEventListener: (t, f) => { handlers[t] = f; },
  };
  const sandbox = { self, caches, fetch: net.fetch, location: self.location, URL, Request, Response, Headers, TextEncoder, TextDecoder, Promise, console };
  vm.createContext(sandbox);
  vm.runInContext(net.release.files.get('sw.js').toString(), sandbox);
  const run = async (type, event = {}) => {
    const pending = [];
    let reply;
    handlers[type]({ ...event, waitUntil: (p) => { pending.push(p); }, respondWith: (p) => { reply = p; } });
    const res = reply && await reply;
    while (pending.length) await pending.shift();
    return res;
  };
  const get = (path, { client = '' } = {}) => run('fetch', {
    clientId: client,
    request: { url: new URL(path, SCOPE).href, method: 'GET', mode: 'no-cors', destination: 'script', headers: new Headers() },
  });
  const message = (data, source) => run('message', { data, source });
  return { run, get, message };
}

const listeners = (o) => {
  o.on = {};
  o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
  o.removeEventListener = (t, f) => { o.on[t] = (o.on[t] || []).filter((g) => g !== f); };
  o.fire = (t, e = {}) => { for (const f of [...(o.on[t] || [])]) f(e); };
  return o;
};

/** src/pwa.js on a page that no worker controls yet (a first visit). */
async function firstVisitPage() {
  const reg = listeners({ waiting: null, installing: null, update: async () => {} });
  const container = listeners({ controller: null, register: async () => reg });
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
  const page = { reloads: 0, container, bar };
  globalThis.location = { reload: () => { page.reloads++; } };
  globalThis.caches = {
    has: async () => false,
    match: async () => undefined,
    open: async () => ({ match: async () => undefined }),
  };
  await import(`../src/pwa.js?review=${Math.random()}`);
  await tick();
  return page;
}
const { SHELL_VERSION } = await import('../src/version.js');

/** The first worker takes the page over; what the page posts goes to that worker. */
async function claim(page, sw, id) {
  const sent = [];
  const source = { id, postMessage: (m) => page.container.fire('message', { data: m }) };
  page.container.controller = { postMessage: (m) => { sent.push(sw.message(m, source)); } };
  page.container.fire('controllerchange');
  await tick();
  await Promise.all(sent);
  await tick();
  return sent.length;
}

test('a first-visit page keeps its version for later modules after the next version activates', async () => {
  // The repo's own files are the release the page loaded, without a worker.
  const r1 = release();
  assert.equal(r1.version, SHELL_VERSION, 'src/version.js is stamped');
  const net = network(r1);
  const caches = cacheStorage();
  const clients = new Map([['first', { id: 'first', type: 'window', url: SCOPE }]]);
  const page = await firstVisitPage();

  const sw1 = swInstance(net, caches, clients);
  await sw1.run('install');
  await sw1.run('activate');
  assert.ok(await claim(page, sw1, 'first') > 0, 'the page names its version to the worker that took it over');
  assert.equal(page.bar.kids.length, 0, 'no pill: the worker brings this version');

  // A push; another tab wakes the new worker.
  const r2 = release({ 'src/cards.js': '\n// v2\n' });
  net.release = r2;
  const sw2 = swInstance(net, caches, clients);
  await sw2.run('install');
  await sw2.run('activate');

  assert.ok(caches.stores.has(shellName(r1.version)), "the page's version cache is kept");
  const res = await sw2.get('src/cards.js', { client: 'first' });
  assert.equal(Buffer.from(await res.arrayBuffer()).toString(), r1.files.get('src/cards.js').toString(), 'cards.js of the version the page runs');
  delete globalThis.caches;
});

test('a first-visit page whose first worker brings another version gets the pill', async () => {
  // A push landed between the page load and the install: the page runs the
  // repo's files, the worker and its cache are the next version.
  const r2 = release({ 'src/cards.js': '\n// v2\n' });
  const net = network(r2);
  const caches = cacheStorage();
  const clients = new Map([['first', { id: 'first', type: 'window', url: SCOPE }]]);
  const page = await firstVisitPage();
  const sw = swInstance(net, caches, clients);
  await sw.run('install');
  await sw.run('activate');
  await claim(page, sw, 'first');
  assert.equal(page.bar.kids.length, 1, 'the pill: its later modules can only come from another version');
  delete globalThis.caches;
});
