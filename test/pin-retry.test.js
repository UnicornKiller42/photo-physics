// A page back from the back/forward cache sends its 'pin' message only once.
// When sw.js cannot read the pins note at that moment, it tries the pin again
// after a short wait, so the page does not stay unpinned and its version's
// cache is not tidied away later. sw.js runs in a vm sandbox with a small
// stub Cache Storage and a setTimeout the test controls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const VERSION = source.match(/^const VERSION = '([^']*)';$/m)[1];
const OLD = 'a'.repeat(16);
const SCOPE = 'https://example.github.io/photo-physics/';
const META = 'photo-physics-meta';
const PINS = new URL('__meta/pins', SCOPE).href;
const keyOf = (r) => (typeof r === 'string' ? r : r.url || String(r));

/**
 * Cache Storage whose meta cache fails to read for the next `failReads`
 * matches, and to write for the next `failPuts` puts.
 */
function cacheStorage() {
  const stores = new Map();
  const state = { failReads: 0, metaReads: 0, failPuts: 0 };
  const store = (n) => {
    const m = new Map();
    return {
      m,
      put: async (req, res) => {
        if (n === META && state.failPuts > 0) {
          state.failPuts--;
          throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        }
        m.set(keyOf(req), await res.text());
      },
      match: async (req) => (m.has(keyOf(req)) ? new Response(m.get(keyOf(req))) : undefined),
    };
  };
  return {
    stores,
    state,
    open: async (n) => {
      if (!stores.has(n)) stores.set(n, store(n));
      return stores.get(n);
    },
    has: async (n) => stores.has(n),
    delete: async (n) => stores.delete(n),
    keys: async () => [...stores.keys()],
    match: async (req, o = {}) => {
      if (o.cacheName === META) {
        state.metaReads++;
        if (state.failReads > 0) {
          state.failReads--;
          throw new DOMException('The operation failed.', 'UnknownError');
        }
      }
      const s = stores.get(o.cacheName);
      return s ? s.match(req) : undefined;
    },
  };
}

function worker(caches, live = []) {
  const handlers = {};
  const waits = [];
  const self = {
    registration: { scope: SCOPE, installing: null },
    location: new URL('sw.js', SCOPE),
    clients: { claim: async () => {}, matchAll: async () => live.map((id) => ({ id })), get: async () => undefined },
    skipWaiting: () => {},
    addEventListener: (t, f) => { handlers[t] = f; },
  };
  // Every wait ends at once, but is noted, so the backoff can be checked.
  const setTimeout = (f, ms) => { waits.push(ms); f(); };
  const sandbox = { self, caches, setTimeout, URL, Request, Response, Headers, TextEncoder, TextDecoder, Promise };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const message = async (data, client) => {
    const pending = [];
    handlers.message({ data, source: client, waitUntil: (p) => { pending.push(p); } });
    while (pending.length) await pending.shift();
  };
  const tidy = async () => {
    const pending = [];
    handlers.activate({ waitUntil: (p) => { pending.push(p); } });
    while (pending.length) await pending.shift();
  };
  return { message, tidy, waits };
}

const client = (id) => ({ id, sent: [], postMessage(m) { this.sent.push(m); } });
const pinsNote = async (caches) => {
  const s = caches.stores.get(META);
  return s && s.m.has(PINS) ? JSON.parse(s.m.get(PINS)) : null;
};

async function setup() {
  const caches = cacheStorage();
  // Another page's pin is already noted, and the old version is cached.
  await (await caches.open(META)).put(PINS, new Response(JSON.stringify({ other: VERSION })));
  await (await caches.open(`photo-physics-shell-${OLD}`)).put(`${SCOPE}src/version.js`, new Response('x'));
  return caches;
}

test('a restored page whose pin read fails once is pinned on the retry, and keeps its cache', async () => {
  const caches = await setup();
  const sw = worker(caches, ['other', 'restored']);
  caches.state.failReads = 1;
  const page = client('restored');
  await sw.message({ type: 'pin', version: OLD }, page);

  assert.deepEqual(sw.waits, [250], 'one short wait before the second try');
  assert.deepEqual(await pinsNote(caches), { other: VERSION, restored: OLD }, 'pinned, and the other pin kept');
  assert.deepEqual(page.sent, [], 'its cache is there: nothing lost');

  // A later tidy-up sees the page open and pinned, so its cache stays.
  await sw.tidy();
  assert.ok(caches.stores.has(`photo-physics-shell-${OLD}`), 'the old version cache is kept');
});

test('a pin read that keeps failing is tried three times, never overwrites the note, and throws nothing', async () => {
  const caches = await setup();
  const sw = worker(caches);
  caches.state.failReads = 10;
  const before = caches.state.metaReads;
  const page = client('restored');
  await sw.message({ type: 'pin', version: OLD }, page);

  assert.deepEqual(sw.waits, [250, 1000], 'two waits, the second longer');
  assert.equal(caches.state.metaReads - before, 3, 'three reads of the note');
  caches.state.failReads = 0;
  assert.deepEqual(await pinsNote(caches), { other: VERSION }, 'the note is untouched');
  assert.deepEqual(page.sent, [], 'its cache is still there: no pill');
});

test('a pin whose note write fails once is written on the retry', async () => {
  const caches = await setup();
  const sw = worker(caches, ['other', 'restored']);
  caches.state.failPuts = 1;
  const page = client('restored');
  await sw.message({ type: 'pin', version: OLD }, page);

  assert.equal(caches.state.failPuts, 0, 'the first write failed');
  assert.deepEqual(sw.waits, [250], 'one short wait before the second try');
  assert.deepEqual(await pinsNote(caches), { other: VERSION, restored: OLD }, 'the retry wrote the pin, and the other pin kept');
  assert.deepEqual(page.sent, [], 'its cache is there: nothing lost');
});
