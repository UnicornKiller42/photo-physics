// A proxy or gateway with no uplink (hotel or office Wi-Fi), or a server
// outage, answers 502, 503 or 504 instead of failing the request. sw.js
// treated that answer as the page, so the installed app showed the error page
// although its whole shell was cached. A server error now falls back to the
// cached copy, as a failed request does. sw.js runs in a sandbox, as in
// offline-shell-versions.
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
  const server = { version: 'v1', online: true, fetches: 0, status: 200 };
  const files = () => Object.fromEntries(SHELL.map((p) => [p, `${p}@${server.version}`]));
  const fetch = async (req) => {
    if (!server.online) throw new TypeError('offline');
    server.fetches++;
    const url = new URL(keyOf(req));
    const path = url.pathname.slice('/photo-physics/'.length) || 'index.html';
    const body = files()[path] ?? `${path}@${server.version}`;
    const res = server.status === 200
      ? new Response(body, { headers: { etag: `"${body}"`, 'last-modified': server.version } })
      : new Response('Gateway Timeout', { status: server.status });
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


for (const status of [502, 503, 504]) {
  test(`a ${status} for the page or a module gives the cached copy`, async () => {
    const { server, run, get } = boot();
    await run('install', {});
    await run('activate', {});
    server.status = status;
    assert.equal(await (await get('', 'navigate')).text(), 'index.html@v1');
    assert.equal(await (await get('how-it-works.html', 'navigate')).text(), 'how-it-works.html@v1');
    assert.equal(await (await get('src/app.js')).text(), 'src/app.js@v1');
  });
}

test('a server error with nothing cached is passed on as it is', async () => {
  const { server, run, get } = boot();
  await run('install', {});
  await run('activate', {});
  server.status = 503;
  assert.equal((await get('examples/full/none.jpg')).status, 503);
});

test('a 404 is still the answer, not the cached app', async () => {
  const { server, run, get } = boot();
  await run('install', {});
  await run('activate', {});
  server.status = 404;
  assert.equal((await get('', 'navigate')).status, 404);
});
