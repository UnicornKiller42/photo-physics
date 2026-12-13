// The runtime module is checked like the wasm and the model: its size and
// SHA-256 are pinned, and it is imported from exactly the bytes that passed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolveObjectURL } from 'node:buffer';
import { loadSession, RUNTIME } from '../src/detector.js';

const root = new URL('../', import.meta.url);
const BASE = 'https://example.test/app/';
const u = (p) => new URL(p, BASE).href;
const hash = (b) => createHash('sha256').update(b).digest('hex');
const sha = async (b) => hash(b);
const bytesOf = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 255);

const MODULE = new TextEncoder().encode('export const ok = 1;\n');
const WASM = bytesOf(4, 3);
const WHOLE = bytesOf(8, 5);

function setup(served = MODULE, over = {}) {
  const files = { [u('r/ort.mjs')]: served, [u('r/ort.wasm')]: WASM, [u('m/a')]: WHOLE };
  const calls = [];
  const fetch = async (url) => { calls.push(url); return new Response(files[url].slice()); };
  const made = [];
  const revoked = [];
  const URLs = {
    createObjectURL: (blob) => { const s = URL.createObjectURL(blob); made.push(s); return s; },
    revokeObjectURL: (s) => { revoked.push(s); URL.revokeObjectURL(s); },
  };
  const imported = [];
  const importRuntime = async (src) => {
    // Read what the blob URL holds while it is still live.
    const blob = resolveObjectURL(src);
    imported.push({ src, bytes: blob ? new Uint8Array(await blob.arrayBuffer()) : null });
    return { env: { wasm: {} }, InferenceSession: { create: async () => ({ inputNames: ['x'], outputNames: ['y'] }) } };
  };
  const deps = {
    fetch, caches: undefined, importRuntime, URL: URLs, digest: sha, threads: 1, second: null,
    model: { parts: ['m/a'], sizes: [8], bytes: 8, sha256: hash(WHOLE) },
    runtime: { module: 'r/ort.mjs', wasm: 'r/ort.wasm', bytes: 4, sha256: hash(WASM), moduleBytes: MODULE.length, moduleSha256: hash(MODULE) },
    ...over,
  };
  return { deps, calls, made, revoked, imported, run: () => loadSession(BASE, () => {}, deps) };
}

const refused = (p) => assert.rejects(p, (err) => { assert.equal(err.code, 'incomplete'); return true; });

test('the pinned size and hash are those of the vendored runtime module', () => {
  const buf = readFileSync(new URL(RUNTIME.module, root));
  assert.equal(RUNTIME.moduleBytes, buf.length);
  assert.equal(RUNTIME.moduleSha256, hash(buf));
});

test('a module of the wrong length is refused and never imported', async () => {
  for (const served of [MODULE.subarray(0, MODULE.length - 1), new Uint8Array([...MODULE, 32])]) {
    const s = setup(served);
    await refused(s.run());
    assert.equal(s.imported.length, 0);
    assert.equal(s.made.length, 0, 'no blob URL made');
    assert.ok(!s.calls.includes(u('r/ort.wasm')), 'nothing else downloads');
  }
});

test('a module of the right length but wrong hash is refused and never imported', async () => {
  const bad = MODULE.slice();
  bad[0] ^= 1;
  const s = setup(bad);
  await refused(s.run());
  assert.equal(s.imported.length, 0);
  assert.equal(s.made.length, 0);
});

test('a good module is imported from exactly the checked bytes, and its blob URL revoked', async () => {
  const s = setup();
  const r = await s.run();
  assert.ok(r.session);
  assert.equal(s.imported.length, 1);
  assert.match(s.imported[0].src, /^blob:/);
  assert.deepEqual([...s.imported[0].bytes], [...MODULE]);
  assert.deepEqual(s.revoked, s.made);
  assert.equal(resolveObjectURL(s.made[0]), undefined, 'the blob URL no longer resolves');
  assert.equal(s.calls.filter((c) => c === u('r/ort.mjs')).length, 1, 'fetched once');
});

test('a module that fails to import still has its blob URL revoked', async () => {
  const s = setup(MODULE, {});
  s.deps.importRuntime = async () => { throw new TypeError('Importing a module script failed.'); };
  await assert.rejects(s.run(), (err) => err.code === 'network');
  assert.equal(s.made.length, 1);
  assert.deepEqual(s.revoked, s.made);
});

test('a module the server will not send gives the plain http error', async () => {
  const s = setup();
  s.deps.fetch = async () => new Response('gone', { status: 404 });
  await assert.rejects(s.run(), (err) => err.code === 'http');
  assert.equal(s.imported.length, 0);
});

test('without SubtleCrypto (plain http) the module size is still checked', async () => {
  const s = setup(MODULE.subarray(1), { digest: async () => null });
  await refused(s.run());
  const ok = setup(MODULE, { digest: async () => null });
  await ok.run();
  assert.equal(ok.imported.length, 1);
});
