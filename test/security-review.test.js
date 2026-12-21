// Security review: the AI runtime's integrity check, the app's network
// surface, and hostile analysis files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { loadSession, RUNTIME } from '../src/detector.js';
import { parseAnalysis } from '../src/report.js';
import { AI_ERRORS } from '../src/plain.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const sha = (b) => createHash('sha256').update(b).digest('hex');

test('the pinned SHA-256 of the AI runtime binary matches the vendored file', () => {
  assert.equal(sha(readFileSync(new URL(RUNTIME.wasm, root))), RUNTIME.sha256);
});

// ---------- the runtime binary is checked before use ----------

const BASE = 'https://example.test/app/';
const u = (p) => new URL(p, BASE).href;
const MODEL_BYTES = new Uint8Array([1, 2, 3]);
const WASM = new Uint8Array([9, 8, 7, 6]);
const BAD = new Uint8Array([9, 8, 7, 5]);
const TINY = {
  model: { parts: ['m/a'], sizes: [3], bytes: 3, sha256: sha(MODEL_BYTES) },
  runtime: { module: 'r/ort.mjs', wasm: 'r/ort.wasm', bytes: 4, sha256: sha(WASM) },
};

function fakeCaches(seed = {}) {
  const store = new Map(Object.entries(seed));
  const cache = {
    match: async (url) => (store.has(url) ? new Response(store.get(url).slice()) : undefined),
    put: async (url, res) => { store.set(url, new Uint8Array(await res.arrayBuffer())); },
    delete: async (url) => store.delete(url),
  };
  return { store, has: async () => true, open: async () => cache, delete: async (name = 'photo-physics-ai-v2') => { if (name !== 'photo-physics-ai-v2') return false; store.clear(); return true; } };
}

function setup({ wasm = WASM, cached } = {}) {
  const calls = [];
  const files = { [u('m/a')]: MODEL_BYTES, [u('r/ort.wasm')]: wasm };
  const ort = { env: { wasm: {} }, started: null, InferenceSession: { create: async () => { ort.started = [...ort.env.wasm.wasmBinary]; return {}; } } };
  const caches = fakeCaches(cached ? { [u('r/ort.wasm')]: cached } : {});
  const deps = {
    fetch: async (url) => { calls.push(url); return new Response(files[url].slice()); },
    caches,
    importRuntime: async () => ort,
    digest: async (b) => sha(b),
    threads: 1,
    second: null,
    ...TINY,
  };
  return { deps, calls, ort, caches };
}

test('a runtime binary with the right size but wrong bytes is refused and not kept', async () => {
  const s = setup({ wasm: BAD });
  await assert.rejects(loadSession(BASE, () => {}, s.deps), (err) => {
    assert.equal(err.code, 'incomplete');
    assert.equal(err.message, AI_ERRORS.incomplete);
    return true;
  });
  assert.equal(s.ort.started, null, 'the runtime is never started');
  assert.ok(!s.caches.store.has(u('r/ort.wasm')), 'the bad binary is not left in the cache');
});

test('a damaged cached runtime binary is dropped and downloaded again once', async () => {
  const s = setup({ cached: BAD });
  await loadSession(BASE, () => {}, s.deps);
  assert.deepEqual(s.ort.started, [...WASM]);
  assert.deepEqual(s.calls.filter((c) => c.endsWith('ort.wasm')), [u('r/ort.wasm')]);
  assert.deepEqual([...s.caches.store.get(u('r/ort.wasm'))], [...WASM]);
});

// ---------- network surface ----------

// Absolute URLs that may appear in code: links a person clicks, the address a
// report prints, an XMP namespace and the SVG namespace. None is fetched.
const ALLOWED = [
  'https://commons.wikimedia.org/wiki/File:',
  'https://www.openstreetmap.org/?mlat=', // the map link a person taps on the GPS row
  'https://unicornkiller42.github.io/photo-physics/',
  'http://ns.adobe.com/xap/1.0/',
  'http://ns.adobe.com/xmp/extension/', // extended XMP's segment namespace, an identifier
  'http://ns.google.com/photos/1.0/camera/', // the Google Camera XMP namespace, only compared, never requested
  'http://iptc.org/std/Iptc4xmpExt/2008-02-29/', // the IPTC Extension XMP namespace, only compared, never requested
  'http://www.w3.org/2000/svg',
];

test('no script names a third-party origin it could load from or send to', () => {
  const files = ['sw.js', ...readdirSync(new URL('src/', root)).filter((f) => f.endsWith('.js')).map((f) => `src/${f}`)];
  for (const f of files) {
    for (const m of read(f).matchAll(/https?:\/\/[^\s'"`)]+/g)) {
      assert.ok(ALLOWED.some((a) => m[0].startsWith(a)), `${f}: ${m[0]}`);
    }
  }
});

test('the pages load scripts, styles, icons and the manifest only from their own site', () => {
  for (const page of ['index.html', 'how-it-works.html']) {
    const html = read(page);
    for (const m of html.matchAll(/<(script|link|img|iframe|source|video|audio|embed|object)\b[^>]*>/gi)) {
      const tag = m[0];
      if (/rel="canonical"/.test(tag)) continue;
      const url = (tag.match(/\b(?:src|href|data)="([^"]*)"/) || [])[1];
      if (url === undefined) continue;
      assert.ok(!/^([a-z]+:)?\/\//i.test(url), `${page}: ${tag}`);
    }
    assert.ok(!/<(iframe|object|embed|form)\b/i.test(html), `${page}: no frames, plugins or forms`);
  }
});

// ---------- hostile analysis files ----------

test('an analysis with __proto__ and constructor keys cannot pollute prototypes', () => {
  const text = '{"format":"photo-physics/1","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},'
    + '"image":{"__proto__":{"polluted":1},"name":"x"},'
    + '"shadows":[{"__proto__":{"polluted":1},"shadow":{"x":1,"y":2,"__proto__":{"polluted":1}},"object":{"x":3,"y":4}}],'
    + '"lineGroups":[{"__proto__":{"polluted":1},"name":"A","lines":[]}]}';
  const out = parseAnalysis(JSON.parse(text));
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.getPrototypeOf(out.shadows[0].s), Object.prototype);
  assert.deepEqual(Object.keys(out.shadows[0].s), ['x', 'y']);
  assert.deepEqual(out.image.name, 'x');
});
