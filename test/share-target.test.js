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
    match: async (k, o = {}) => stores.get(o.cacheName)?.match(k),
  };
}

function worker(caches, scope = SCOPE) {
  const handlers = {};
  const self = {
    registration: { scope, installing: null },
    location: new URL('sw.js', scope),
    clients: { claim: async () => {}, matchAll: async () => [], get: async () => null },
    skipWaiting: () => {},
    addEventListener: (t, f) => { handlers[t] = f; },
  };
  const sandbox = { self, caches, fetch: async () => { throw new Error('offline'); }, location: self.location, URL, Request, Response, Headers, TextEncoder, TextDecoder, Promise, console };
  vm.createContext(sandbox);
  vm.runInContext(read('sw.js'), sandbox);
  const fetchEvent = async (request) => {
    let reply;
    handlers.fetch({ request, clientId: '', resultingClientId: '', waitUntil: () => {}, respondWith: (p) => { reply = p; } });
    return reply && await reply;
  };
  fetchEvent.handlers = handlers;
  return fetchEvent;
}

const post = (form, path = '?share', scope = SCOPE) => ({
  url: new URL(path, scope).href, method: 'POST', mode: 'navigate', headers: new Headers(),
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

test('installed under a sub-path, the share stays in its folder; the root\'s ?share is not its own', async () => {
  // GitHub Pages: scope https://example.github.io/photo-physics/.
  const caches = cacheStorage();
  const fetchEvent = worker(caches);
  const photo = new File([new Uint8Array([1, 2])], 'a.png', { type: 'image/png' });
  const res = await fetchEvent(post({ photo }, '/photo-physics/?share'));
  assert.equal(res.headers.get('location'), 'https://example.github.io/photo-physics/?shared');
  const [key] = [...caches.stores.get(SHARE_CACHE).m.keys()];
  assert.equal(key, 'https://example.github.io/photo-physics/__share/photo');
  // src/keep.js finds it from its own address, src/keep.js under the same folder.
  const f = await takeShared(caches, new URL('../', 'https://example.github.io/photo-physics/src/keep.js'));
  assert.equal(f.name, 'a.png');
  // A ?share for the site's root, or another app beside it, is left alone.
  assert.equal(await fetchEvent(post({ photo }, '/?share')), undefined);
  assert.equal(await fetchEvent(post({ photo }, '/other-app/?share')), undefined);
  // At a site's root the same worker redirects to the root.
  const atRoot = worker(cacheStorage(), 'https://photos.example/');
  assert.equal((await atRoot(post({ photo }, '?share', 'https://photos.example/'))).headers.get('location'), 'https://photos.example/?shared');
});

test('a shared file with no type, or application/octet-stream, gets one from its extension', async () => {
  const cases = [
    ['IMG_0420.JPG', '', 'image/jpeg'],
    ['beach.heic', 'application/octet-stream', 'image/heic'],
    ['scan.tif', '', 'image/tiff'],
    ['kept.webp', 'image/webp', 'image/webp'],
    // Nothing to go on: no type, and loadFile lets the browser try, then sniffs the bytes.
    ['Shared photo', '', ''],
    ['blob.bin', 'application/octet-stream', ''],
  ];
  for (const [name, type, want] of cases) {
    const caches = cacheStorage();
    const fetchEvent = worker(caches);
    await fetchEvent(post({ photo: new File([new Uint8Array([0xff, 0xd8, 0xff])], name, { type }) }));
    const f = await takeShared(caches, SCOPE);
    assert.equal(f.type, want, `${name} (${type || 'no type'})`);
    assert.equal(f.name, name);
    assert.deepEqual([...new Uint8Array(await f.arrayBuffer())], [0xff, 0xd8, 0xff]);
  }
});

test('loadFile takes a file with no type and no known extension, so a failed open says why from its bytes', () => {
  const lf = read('src/app.js').match(/^function loadFile\(file\) \{[\s\S]*?\n\}\n/m)[0];
  const hints = [];
  const loads = [];
  const env = {
    hideGallery: () => {}, setHint: (t) => hints.push(t), openError: () => 'refused', opening: () => {},
    IMAGE_EXT: /\.(jpe?g|png|webp|gif|avif|bmp|tiff?|hei[cf])$/i,
    RAW_EXT: /\.dng$/i,
    URL: { createObjectURL: () => 'blob:x' },
    loadImage: (...a) => loads.push(a[1]),
  };
  const loadFile = new Function('env', `with (env) { return ${lf} }`)(env);
  const file = (name, type) => ({ name, type, size: 3, arrayBuffer: async () => new ArrayBuffer(3) });
  loadFile(file('Shared photo', ''));
  loadFile(file('notes.pdf', 'application/pdf'));
  assert.deepEqual(loads, ['Shared photo']);
  assert.deepEqual(hints, ['refused']);
  // loadImage's onerror sniffs the bytes for the reason.
  assert.match(read('src/app.js'), /img\.onerror = async \(\) => \{[\s\S]{0,300}sniffFormat\(b\)/);
});

test('a share POST that is no navigation, or comes from another site, keeps nothing', async () => {
  const photo = new File([new Uint8Array([1])], 'x.jpg', { type: 'image/jpeg' });
  const tries = [
    { ...post({ photo }), mode: 'cors' },
    { ...post({ photo }), mode: 'no-cors' },
    { ...post({ photo }), headers: new Headers({ 'sec-fetch-site': 'cross-site' }) },
  ];
  for (const req of tries) {
    const caches = cacheStorage();
    const res = await worker(caches)(req);
    assert.equal(res.status, 303, 'still sent on to the app');
    assert.equal(res.headers.get('location'), `${SCOPE}?shared`);
    assert.ok(!caches.stores.has(SHARE_CACHE), `nothing kept for ${req.mode} ${req.headers.get('sec-fetch-site')}`);
  }
  // Android's own share opens the app as a navigation, same-origin or with no header.
  for (const site of ['none', 'same-origin']) {
    const caches = cacheStorage();
    await worker(caches)({ ...post({ photo }), headers: new Headers({ 'sec-fetch-site': site }) });
    assert.ok(caches.stores.has(SHARE_CACHE), site);
  }
});

test('a shared photo the page never took goes at the next tidy-up after a few minutes', async () => {
  const activate = async (caches) => {
    const run = worker(caches);
    let p;
    run.handlers.activate({ waitUntil: (x) => { p = x; } });
    await p;
  };
  const put = async (caches, at) => {
    const headers = at === null ? {} : { 'x-at': String(at) };
    await (await caches.open(SHARE_CACHE)).put(`${SCOPE}__share/photo`, new Response(new Uint8Array(2), { headers }));
  };
  const fresh = cacheStorage();
  await put(fresh, Date.now() - 60_000);
  await activate(fresh);
  assert.ok(fresh.stores.has(SHARE_CACHE), 'a minute old: the page may still be opening it');
  for (const at of [Date.now() - 6 * 60_000, null]) {
    const old = cacheStorage();
    await put(old, at);
    await activate(old);
    assert.ok(!old.stores.has(SHARE_CACHE), `gone: ${at === null ? 'no time' : 'six minutes old'}`);
  }
  // sw.js stamps the time on each share.
  const caches = cacheStorage();
  await worker(caches)(post({ photo: new File([new Uint8Array([1])], 'x.jpg', { type: 'image/jpeg' }) }));
  const [, e] = [...caches.stores.get(SHARE_CACHE).m][0];
  assert.ok(Math.abs(Number(new Headers(e.headers).get('x-at')) - Date.now()) < 5000);
});

test('takeShared reads the photo before it deletes the cache', async () => {
  const order = [];
  const res = { headers: new Headers({ 'x-name': 'a.jpg' }), blob: async () => { order.push('read'); return new Blob([new Uint8Array(1)], { type: 'image/jpeg' }); } };
  const cs = { open: async () => ({ match: async () => res }), delete: async () => { order.push('delete'); } };
  const f = await takeShared(cs, SCOPE);
  assert.equal(f.name, 'a.jpg');
  assert.deepEqual(order, ['read', 'delete']);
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
