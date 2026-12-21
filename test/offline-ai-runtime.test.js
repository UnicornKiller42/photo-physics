// What the page can load at runtime, against what sw.js keeps for offline
// use. Every module, page, stylesheet, icon and thumbnail is precached
// (test/pwa.test.js); full example photos and analyses are cached on first
// use (README.md, "Install, offline use and browsers"); the models, the
// WebAssembly files and the C2PA validator are kept by src/detector.js and
// src/c2pa.js. The AI runtime module is the one file src/detector.js fetches
// on every run without keeping it: fetched before the worker took the page
// over, it was never cached, and the AI check failed offline with its models
// stored. A page load with a network now fetches it. sw.js runs in a
// sandbox, as in offline-server-error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { RUNTIME, CACHE_NAME, MODEL, SECOND } from '../src/detector.js';
import { LIB, TRUST } from '../src/c2pa.js';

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


const SELF_CACHED = new RegExp(source.match(/const SELF_CACHED = \/(.*)\/;/)[1]);
const swConst = (name) => source.match(new RegExp(`const ${name} = [\`']([^\`']+)[\`']`))[1].replace('${PREFIX}', 'photo-physics-');

test('sw.js names the AI cache and runtime module src/detector.js uses', () => {
  assert.equal(swConst('AI_CACHE'), CACHE_NAME);
  assert.equal(swConst('AI_MODULE'), RUNTIME.module);
  // Left to the runtime cache, not to src/detector.js, which does not keep it.
  assert.ok(!SELF_CACHED.test(RUNTIME.module));
});

test('every file the AI and C2PA checks fetch is kept by someone', () => {
  const kept = [RUNTIME.wasm, ...MODEL.parts, MODEL.probe.path, ...SECOND.parts, SECOND.probe.path, LIB.module, LIB.wasm, TRUST.path];
  for (const p of kept) assert.ok(SELF_CACHED.test(p), `${p} is kept by its check, so sw.js leaves it alone`);
  assert.ok(SHELL.includes(SECOND.code.path), `${SECOND.code.path} is precached`);
});

test('after Check now on a first visit, the next load with a network keeps the runtime module', async () => {
  const { server, caches, run, get } = boot();
  await run('install', {});
  await run('activate', {});
  // The AI check stored its files; the module went past the worker.
  await caches.open(CACHE_NAME);
  await get('', 'navigate');
  server.online = false;
  assert.equal(await (await get(RUNTIME.module)).text(), `${RUNTIME.module}@v1`);
});

test('without the AI check, no page load fetches the runtime module', async () => {
  const { server, caches, run, get } = boot();
  await run('install', {});
  await run('activate', {});
  const before = server.fetches;
  await get('', 'navigate');
  assert.equal(server.fetches, before + 1);
  assert.ok(!(await caches.match(new URL(RUNTIME.module, SCOPE).href)));
});
