// Review of the detector's caching: when may the page call the model "cached"
// and run it on its own, without asking first about the download?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadSession, modelCached, MODEL, RUNTIME } from '../src/detector.js';

const BASE = 'https://example.test/app/';
const u = (p) => new URL(p, BASE).href;
const sha = async (b) => createHash('sha256').update(b).digest('hex');
const bytesOf = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 255);

// Tiny stand-ins under the real file names, as a cache would hold them.
const [PA, PB] = MODEL.parts;
const W = RUNTIME.wasm;

function release(seed) {
  const a = bytesOf(5, seed);
  const b = bytesOf(3, seed + 1);
  const wasm = bytesOf(4, seed + 2);
  const whole = new Uint8Array([...a, ...b]);
  return {
    model: { parts: [PA, PB], sizes: [5, 3], bytes: 8, sha256: createHash('sha256').update(whole).digest('hex') },
    runtime: { module: 'r/ort.mjs', wasm: W, bytes: 4, sha256: createHash('sha256').update(wasm).digest('hex') },
    files: { [u(PA)]: a, [u(PB)]: b, [u(W)]: wasm },
  };
}

function fakeCaches() {
  const store = new Map();
  let exists = false;
  const cache = {
    match: async (url) => (store.has(url) ? new Response(store.get(url).slice()) : undefined),
    put: async (url, res) => { store.set(url, new Uint8Array(await res.arrayBuffer())); },
    delete: async (url) => store.delete(url),
  };
  return {
    store,
    has: async () => exists,
    open: async () => { exists = true; return cache; },
    // One named cache: deleting an earlier release's cache leaves it alone.
    delete: async (name = 'photo-physics-ai-v2') => { if (name !== 'photo-physics-ai-v2') return false; const had = exists; exists = false; store.clear(); return had; },
  };
}

function fakeFetch(files) {
  const calls = [];
  const fn = async (url) => { calls.push(url); return new Response(files[url].slice()); };
  fn.calls = calls;
  return fn;
}

const ort = () => ({ env: { wasm: {} }, InferenceSession: { create: async () => ({ inputNames: ['x'], outputNames: ['y'] }) } });
const deps = (rel, caches, over = {}) => ({
  fetch: fakeFetch(rel.files), caches, importRuntime: async () => ort(), digest: sha,
  model: rel.model, runtime: rel.runtime, second: null, ...over,
});
const cachedFor = (rel, caches) => modelCached(BASE, { caches }, { model: rel.model, runtime: rel.runtime });

test('a model cached for an older release does not count as cached, so nothing downloads unasked', async () => {
  const old = release(1);
  const next = release(40);
  const caches = fakeCaches();
  await loadSession(BASE, () => {}, deps(old, caches));
  assert.equal(await cachedFor(old, caches), true);
  // Same file names, new bytes: running now would download them again.
  assert.equal(await cachedFor(next, caches), false);
  const f = fakeFetch(next.files);
  await loadSession(BASE, () => {}, deps(next, caches, { fetch: f }));
  assert.equal(f.calls.length, 3, 'the update did download');
  assert.equal(await cachedFor(next, caches), true);
});

test('files stored by a download that was never checked do not count as cached', async () => {
  const rel = release(7);
  const caches = fakeCaches();
  // The tab is closed while the files are being hashed: they are stored, not verified.
  let hashing;
  const stalled = new Promise((resolve) => { hashing = resolve; });
  let n = 0;
  const digest = (b) => (++n === 1 ? sha(b) : (hashing(), new Promise(() => {})));
  loadSession(BASE, () => {}, deps(rel, caches, { digest }));
  await stalled;
  assert.ok(caches.store.has(u(PA)) && caches.store.has(u(PB)));
  assert.equal(await cachedFor(rel, caches), false);
});

test('files cached before this check existed count once a run has checked them, with no download', async () => {
  const rel = release(3);
  const caches = fakeCaches();
  await loadSession(BASE, () => {}, deps(rel, caches));
  // A cache from an earlier version of the app: the same files, no record of the check.
  for (const k of [...caches.store.keys()]) if (!(k in rel.files)) caches.store.delete(k);
  assert.equal(await cachedFor(rel, caches), false);
  const f = fakeFetch(rel.files);
  const r = await loadSession(BASE, () => {}, deps(rel, caches, { fetch: f }));
  assert.deepEqual([f.calls.length, r.cached], [0, true]);
  assert.equal(await cachedFor(rel, caches), true);
});

test("downloads ask the server first instead of reusing the browser's ten-minute copy", async () => {
  const rel = release(5);
  const saved = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => { seen.push(init?.cache); return new Response(rel.files[url].slice()); };
  try {
    await loadSession(BASE, () => {}, { caches: undefined, importRuntime: async () => ort(), digest: sha, model: rel.model, runtime: rel.runtime, second: null });
  } finally {
    globalThis.fetch = saved;
  }
  assert.deepEqual(seen, ['no-cache', 'no-cache', 'no-cache']);
});
