// Android's share target: the manifest asks for photos as a multipart POST to
// ./?share; sw.js keeps the file in a cache of its own and redirects to
// ./?shared, where src/keep.js hands it to loadFile, deletes the entry and
// cleans the address. sw.js runs in a vm sandbox with a fake FormData and
// Cache Storage; the page side runs against a fake window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { takeShared, incoming, SHARE_CACHE } from '../src/keep.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const SCOPE = 'https://example.github.io/photo-physics/';

function cacheStorage() {
  const stores = new Map();
  return {
    stores,
    open: async (name) => {
      if (!stores.has(name)) {
        const m = new Map();
        stores.set(name, {
          m,
          put: async (k, res) => { m.set(String(k), { body: await res.arrayBuffer(), headers: [...res.headers] }); },
          match: async (k) => { const e = m.get(String(k)); return e ? new Response(e.body.slice(0), { headers: e.headers }) : undefined; },
        });
      }
      return stores.get(name);
    },
    delete: async (name) => stores.delete(name),
    keys: async () => [...stores.keys()],
  };
}

function worker(caches) {
  const handlers = {};
  const self = {
    registration: { scope: SCOPE, installing: null },
    location: new URL('sw.js', SCOPE),
    clients: { claim: async () => {}, matchAll: async () => [], get: async () => null },
    skipWaiting: () => {},
    addEventListener: (t, f) => { handlers[t] = f; },
  };
  const sandbox = { self, caches, fetch: async () => { throw new Error('offline'); }, location: self.location, URL, Request, Response, Headers, TextEncoder, TextDecoder, Promise, console };
  vm.createContext(sandbox);
  vm.runInContext(read('sw.js'), sandbox);
  return async (request) => {
    let reply;
    handlers.fetch({ request, clientId: '', resultingClientId: '', waitUntil: () => {}, respondWith: (p) => { reply = p; } });
    return reply && await reply;
  };
}

const post = (form, path = '?share') => ({
  url: new URL(path, SCOPE).href, method: 'POST', mode: 'navigate', headers: new Headers(),
  formData: async () => ({ get: (k) => form[k] ?? null }),
});

test('the manifest asks Android for photos as a multipart POST to ./?share', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.deepEqual(m.share_target, {
    action: './?share', method: 'POST', enctype: 'multipart/form-data',
    params: { files: [{ name: 'photo', accept: ['image/*'] }] },
  });
  for (const h of m.file_handlers) assert.ok(Object.keys(h.accept).every((t) => t.startsWith('image/')));
});

test('sw.js keeps the shared photo and redirects to ./?shared with a 303', async () => {
  const caches = cacheStorage();
  const fetchEvent = worker(caches);
  const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], 'Strand am Mittag.jpg', { type: 'image/jpeg' });
  const res = await fetchEvent(post({ photo }));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), `${SCOPE}?shared`);
  assert.ok(caches.stores.has(SHARE_CACHE), 'its own cache, which no tidy-up deletes');
  // The page takes it: the same bytes, name and type, and the entry is gone.
  const f = await takeShared(caches, SCOPE);
  assert.equal(f.name, 'Strand am Mittag.jpg');
  assert.equal(f.type, 'image/jpeg');
  assert.deepEqual([...new Uint8Array(await f.arrayBuffer())], [0xff, 0xd8, 0xff, 1, 2, 3]);
  assert.ok(!caches.stores.has(SHARE_CACHE));
  assert.equal(await takeShared(caches, SCOPE), null);
});

test('a share with no file, or a form that fails, still redirects and keeps nothing', async () => {
  const caches = cacheStorage();
  const fetchEvent = worker(caches);
  assert.equal((await fetchEvent(post({ photo: 'text' }))).status, 303);
  const broken = { ...post({}), formData: async () => { throw new TypeError('bad body'); } };
  assert.equal((await fetchEvent(broken)).status, 303);
  assert.equal(await takeShared(caches, SCOPE), null);
});

test('other POSTs, and POSTs from elsewhere, are left to the network', async () => {
  const fetchEvent = worker(cacheStorage());
  assert.equal(await fetchEvent(post({}, '?other')), undefined);
  assert.equal(await fetchEvent({ ...post({}), url: 'https://elsewhere.test/?share' }), undefined);
});

function page(search, caches) {
  const opened = [];
  const said = [];
  const urls = [];
  const w = {
    location: { search, pathname: '/photo-physics/', hash: '' },
    history: { state: null, replaceState: (s, t, u) => urls.push(u) },
    caches,
  };
  return { w, opened, said, urls, open: (f) => opened.push(f), say: (t) => said.push(t) };
}

test('the page opens the shared photo with loadFile, then cleans the address', async () => {
  const caches = cacheStorage();
  // As sw.js keeps it, under the app's own folder (src/keep.js resolves it from its own address).
  const res = new Response(new Uint8Array(4), { headers: { 'content-type': 'image/png', 'x-name': 'p.png' } });
  await (await caches.open(SHARE_CACHE)).put(new URL('__share/photo', root).href, res);
  const p = page('?shared', caches);
  await incoming(p.open, p.say, p.w);
  assert.deepEqual(p.urls, ['/photo-physics/']);
  assert.equal(p.opened.length, 1);
  assert.equal(p.opened[0].name, 'p.png');
  assert.deepEqual(p.said, []);
  assert.ok(!caches.stores.has(SHARE_CACHE), 'the entry is deleted');
});

test('a ?shared with nothing kept says so calmly', async () => {
  const p = page('?shared&mode=lines', cacheStorage());
  await incoming(p.open, p.say, p.w);
  assert.deepEqual(p.urls, ['/photo-physics/?mode=lines']);
  assert.deepEqual(p.opened, []);
  assert.match(p.said[0], /^The shared photo could not be opened\./);
});

test('without ?shared nothing is read; a desktop Open with goes to loadFile', async () => {
  let consumer = null;
  const p = page('', { open: () => { throw new Error('not read'); } });
  p.w.launchQueue = { setConsumer: (f) => { consumer = f; } };
  await incoming(p.open, p.say, p.w);
  assert.deepEqual(p.urls, []);
  const file = new File([new Uint8Array(2)], 'desk.jpg', { type: 'image/jpeg' });
  await consumer({ files: [{ getFile: async () => file }] });
  assert.deepEqual(p.opened, [file]);
  await consumer({ files: [] });
  assert.equal(p.opened.length, 1);
});

test('src/app.js loads the handling on demand, only when there is something to hand over', () => {
  const app = read('src/app.js');
  assert.ok(app.includes("if (params.has('shared') || 'launchQueue' in window) loadKeep().then((k) => k.incoming(loadFile, setHint), () => {});"));
  assert.doesNotMatch(app, /^import .*keep\.js/m, 'not a static import');
});
