// sw.js run in a sandbox with a stub network and Cache Storage, served from
// the /photo-physics/ path as on GitHub Pages.
//
// src/c2pa.js used to stay out of the precache and be cached on first use in
// the runtime cache, which outlives versions. After an update that changed
// how src/metadata.js calls it (cancelChecks came in a later release), a page
// offline got the older release's src/c2pa.js from that cache next to its new
// src/metadata.js; online, a page left on the old version got the newer one.
// It now comes from the page's own version, like every other module.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SCOPE = 'https://example.github.io/photo-physics/';
const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const VERSION = source.match(/^const VERSION = '([^']*)';$/m)[1];

const keyOf = (r) => (typeof r === 'string' ? r : r.url || String(r)).split('#')[0];

function cacheStorage() {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) {
      const m = new Map();
      stores.set(name, {
        m,
        put: async (req, res) => { m.set(keyOf(req), { body: await res.clone().text(), headers: [...res.headers] }); },
        match: async (req, o = {}) => {
          const k = o.ignoreSearch ? keyOf(req).split('?')[0] : keyOf(req);
          return m.has(k) ? new Response(m.get(k).body, { headers: m.get(k).headers }) : undefined;
        },
        addAll: async (reqs) => {
          for (const r of reqs) {
            const res = await sandbox.fetch(r);
            if (!res.ok) throw new TypeError('addAll');
            m.set(keyOf(r), { body: await res.text(), headers: [...res.headers] });
          }
        },
      });
    }
    return stores.get(name);
  };
  let sandbox;
  return {
    stores,
    bind(s) { sandbox = s; },
    open,
    keys: async () => [...stores.keys()],
    delete: async (n) => stores.delete(n),
    has: async (n) => stores.has(n),
    match: async (req, o = {}) => {
      const names = o.cacheName ? [o.cacheName] : [...stores.keys()];
      for (const n of names) {
        if (!stores.has(n)) continue;
        const hit = await stores.get(n).match(req, o);
        if (hit) return hit;
      }
      return undefined;
    },
  };
}

function boot() {
  const server = { release: 'new', online: true };
  const fetch = async (req) => {
    if (!server.online) throw new TypeError('offline');
    const path = new URL(keyOf(req)).pathname.slice('/photo-physics/'.length) || 'index.html';
    // src/version.js names the worker's version while the worker's release is out.
    const body = path === 'src/version.js' && server.release === 'new'
      ? `export const SHELL_VERSION = '${VERSION}';` : `${path}@${server.release}`;
    const res = new Response(body, { headers: { etag: `"${body}"` } });
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  const caches = cacheStorage();
  const handlers = {};
  const self = {
    registration: { scope: SCOPE },
    location: new URL('sw.js', SCOPE),
    clients: { claim: async () => {}, matchAll: async () => [] },
    skipWaiting: () => {},
    addEventListener: (t, f) => { handlers[t] = f; },
  };
  const sandbox = { self, caches, fetch, location: self.location, URL, Request, Response, Headers, Promise, TextEncoder, TextDecoder, console };
  caches.bind(sandbox);
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const run = async (type, event) => {
    const pending = [];
    let reply;
    handlers[type]({ ...event, waitUntil: (p) => { pending.push(p); }, respondWith: (p) => { reply = p; } });
    const res = reply && await reply;
    while (pending.length) await pending.shift();
    return res;
  };
  const get = (path, clientId) => run('fetch', {
    clientId,
    request: { url: new URL(path, SCOPE).href, method: 'GET', mode: 'no-cors', destination: 'script', headers: new Headers() },
  });
  return { server, caches, run, get };
}

async function installed() {
  const b = boot();
  // An older release's page checked a file with credentials: its src/c2pa.js
  // went into the runtime cache.
  await (await b.caches.open('photo-physics-runtime')).put(new URL('src/c2pa.js', SCOPE).href, new Response('src/c2pa.js@old'));
  await b.run('install', {});
  await b.run('activate', {});
  return b;
}

test('offline, src/c2pa.js is the page\'s own release, not an older copy from the runtime cache', async () => {
  const { server, get } = await installed();
  server.online = false;
  await get('src/version.js', 'page');
  assert.equal(await (await get('src/metadata.js', 'page')).text(), 'src/metadata.js@new');
  assert.equal(await (await get('src/c2pa.js', 'page')).text(), 'src/c2pa.js@new');
});

test('a page left on its version after a deploy gets that version\'s src/c2pa.js, as with its other modules', async () => {
  const { server, get } = await installed();
  await get('src/version.js', 'page');
  server.release = 'later';
  assert.equal(await (await get('src/metadata.js', 'page')).text(), 'src/metadata.js@new');
  assert.equal(await (await get('src/c2pa.js', 'page')).text(), 'src/c2pa.js@new');
});
