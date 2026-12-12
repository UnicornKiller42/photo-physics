// sw.js run in a sandbox with a stub network and Cache Storage, served from
// the /photo-physics/ path as on GitHub Pages.
//
// sw.js itself changes only with its SHELL list, so most pushes install no
// new worker: the precached shell is kept fresh only by the copies written
// back as files are fetched. A module the page imports only on demand (the
// report, the metadata reader, the sample scene) is not fetched on a visit
// that never uses it, and stayed at the old version next to the new app.js:
// offline, the app then paired new modules with old ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SCOPE = 'https://example.github.io/photo-physics/';
const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const SHELL = [...source.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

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
  const server = { version: 'v1', online: true, fetches: 0 };
  const files = () => Object.fromEntries(SHELL.map((p) => [p, `${p}@${server.version}`]));
  const fetch = async (req) => {
    if (!server.online) throw new TypeError('offline');
    server.fetches++;
    const url = new URL(keyOf(req));
    const path = url.pathname.slice('/photo-physics/'.length) || 'index.html';
    const body = files()[path] ?? `${path}@${server.version}`;
    const res = new Response(body, { headers: { etag: `"${body}"`, 'last-modified': server.version } });
    Object.defineProperty(res, 'type', { value: 'basic' });
    return res;
  };
  const caches = cacheStorage();
  const handlers = {};
  const self = {
    registration: { scope: SCOPE },
    location: new URL('sw.js', SCOPE),
    clients: { claim: async () => {} },
    skipWaiting: () => {},
    addEventListener: (t, f) => { handlers[t] = f; },
  };
  const sandbox = { self, caches, fetch, location: self.location, URL, Request, Response, Promise, console };
  caches.bind(sandbox);
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const pending = [];
  const run = async (type, event) => {
    let reply;
    const e = {
      ...event,
      waitUntil: (p) => { pending.push(p); },
      respondWith: (p) => { reply = p; },
    };
    handlers[type](e);
    const res = reply && await reply;
    while (pending.length) await pending.shift();
    return type === 'fetch' && !reply ? 'left alone' : res;
  };
  const get = (path, mode = 'no-cors') => run('fetch', {
    request: { url: new URL(path, SCOPE).href, method: 'GET', mode, headers: new Headers() },
  });
  return { server, caches, run, get };
}

test('a push: the modules not used on the online visit are fresh offline too', async () => {
  const { server, run, get } = boot();
  await run('install', {});
  await run('activate', {});

  // A push that changes the app but not sw.js: no new worker installs.
  server.version = 'v2';
  // The online visit uses only the page and the modules it starts with.
  assert.equal(await (await get('', 'navigate')).text(), 'index.html@v2');
  assert.equal(await (await get('src/app.js')).text(), 'src/app.js@v2');
  assert.equal(await (await get('src/plain.js')).text(), 'src/plain.js@v2');

  server.online = false;
  for (const p of ['src/report.js', 'src/metadata.js', 'src/demo.js', 'src/auto.js', 'how-it-works.html']) {
    const mode = p.endsWith('.html') ? 'navigate' : 'no-cors';
    assert.equal(await (await get(p, mode)).text(), `${p}@v2`, `${p} offline matches the new app.js`);
  }
});

test('an unchanged shell is not downloaded again', async () => {
  const { run, get, server } = boot();
  await run('install', {});
  await run('activate', {});
  const before = server.fetches;
  await get('', 'navigate');
  await get('src/app.js');
  assert.equal(server.fetches - before, 2, 'only the two files asked for');
});

test('requests the worker leaves alone: other methods, ranges, other origins, the model', async () => {
  const { run } = boot();
  const leaves = async (request) => (await run('fetch', { request })) === 'left alone';
  const h = new Headers();
  assert.ok(await leaves({ url: `${SCOPE}src/app.js`, method: 'POST', mode: 'cors', headers: h }));
  assert.ok(await leaves({ url: `${SCOPE}examples/bollards.jpg`, method: 'GET', mode: 'cors', headers: new Headers({ range: 'bytes=0-1' }) }));
  assert.ok(await leaves({ url: 'https://example.github.io/other-repo/app.js', method: 'GET', mode: 'cors', headers: h }));
  assert.ok(await leaves({ url: 'https://cdn.example.com/x.js', method: 'GET', mode: 'cors', headers: h }));
  assert.ok(await leaves({ url: `${SCOPE}models/commfor-384-probe/model.onnx.part-a`, method: 'GET', mode: 'cors', headers: h }));
  assert.ok(await leaves({ url: `${SCOPE}vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm`, method: 'GET', mode: 'cors', headers: h }));
});
