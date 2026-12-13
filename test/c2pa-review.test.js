// Review fixes for running the C2PA check: workers freed on a time-out or a
// newer photo, a stalled download given up, and results that never read
// worse (or better) than the validator said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mapResult, describe, validate, cancelChecks, checkCredentials } from '../src/c2pa.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const BASE = 'https://example.test/app/';
const MOD = new TextEncoder().encode('export const ok = 1;');
const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const TR = new TextEncoder().encode(JSON.stringify({ lists: { official: { pem: 'A' }, tsa: { pem: 'B' }, interim: { pem: 'C' } } }));
const served = { 'v/m.js': MOD, 'v/w.wasm': WASM, 'v/t.json': TR };
const TINY = {
  lib: { module: 'v/m.js', moduleBytes: MOD.length, moduleSha256: sha(MOD), wasm: 'v/w.wasm', wasmBytes: WASM.length, wasmSha256: sha(WASM) },
  trust: { path: 'v/t.json', bytes: TR.length, sha256: sha(TR) },
};

function store({ state = 'Valid', failure = [] } = {}) {
  return {
    active_manifest: 'urn:x',
    manifests: { 'urn:x': { claim_generator_info: [{ name: 'Gen' }], signature_info: { issuer: 'Signer Co' }, assertions: [] } },
    validation_state: state,
    validation_results: { activeManifest: { success: [], informational: [], failure: failure.map((code) => ({ code })) } },
  };
}

/**
 * A stand-in for the library: `make` says how createC2pa behaves, `passes`
 * gives what each Reader pass returns (a store, or an Error to throw), and
 * `instances` records every instance and whether it was disposed.
 */
function fakeLib({ make = async (inst) => inst, passes = [store()] } = {}) {
  const lib = { instances: [], passes: 0 };
  lib.createC2pa = async () => {
    const inst = { disposed: false, dispose() { this.disposed = true; } };
    lib.instances.push(inst);
    return make(inst);
  };
  lib.Context = class { constructor(s) { this.s = s; } };
  lib.Reader = {
    fromBlob: async () => {
      const p = passes[Math.min(lib.passes++, passes.length - 1)];
      return {
        manifestStore: async () => {
          if (p instanceof Error) throw p;
          return typeof p === 'function' ? p() : p;
        },
        free: async () => {},
      };
    },
  };
  return lib;
}

function deps(lib, extra = {}) {
  return {
    base: BASE,
    fresh: true,
    caches: undefined,
    fetch: async (u) => new Response(served[u.slice(BASE.length)].slice()),
    digest: async (b) => sha(b),
    importModule: async () => lib,
    compile: async () => ({ module: true }),
    ...TINY,
    ...extra,
  };
}

const BYTES = new Uint8Array([1, 2, 3]);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('1: a worker that starts only after the time limit is disposed as soon as it exists', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const lib = fakeLib({ make: async (inst) => { await gate; return inst; } });
  const r = await validate(BYTES, 'jpeg', deps(lib, { limit: 0.02 }));
  assert.equal(r.state, 'error');
  assert.equal(r.reason, 'failed');
  assert.equal(lib.instances.length, 1);
  assert.equal(lib.instances[0].disposed, false, 'not made yet');
  release();
  await tick(5);
  assert.equal(lib.instances[0].disposed, true, 'the late worker is let go');
  assert.equal(lib.passes, 0, 'and never used');
});

test('1: a worker that times out mid-read is disposed, and so is every finished one', async () => {
  const slow = fakeLib({ passes: [() => new Promise(() => {})] });
  assert.equal((await validate(BYTES, 'jpeg', deps(slow, { limit: 0.02 }))).reason, 'failed');
  assert.equal(slow.instances[0].disposed, true);
  const ok = fakeLib();
  assert.equal((await validate(BYTES, 'jpeg', deps(ok))).state, 'valid-untrusted');
  assert.equal(ok.instances[0].disposed, true);
});

test('2: a stalled download is given up, the next file downloads again, and the words say not verified', async () => {
  const lib = fakeLib();
  let calls = 0;
  let aborted = false;
  const stalled = deps(lib, {
    stall: 0.03,
    fetch: (u, signal) => {
      calls++;
      signal?.addEventListener('abort', () => { aborted = true; });
      return new Promise(() => {}); // never answers
    },
  });
  const r = await validate(BYTES, 'jpeg', stalled);
  assert.equal(r.state, 'error');
  assert.equal(r.reason, 'offline');
  assert.equal(calls, 1);
  assert.ok(aborted, 'the stalled request is aborted');
  const d = describe(r);
  assert.equal(d.row, 'C2PA, not verified');
  assert.match(d.finding.text, /not verified\. The signature check needs a one-time download/);
  // The shared download was reset: the next file tries again, and works.
  const r2 = await validate(BYTES, 'jpeg', deps(lib, { fresh: false }));
  assert.equal(r2.state, 'valid-untrusted');
});

test('2: a slow download that keeps arriving is not cut off; a body that stops is', async () => {
  const lib = fakeLib();
  const trickle = (bytes, stopAfter = Infinity) => new Response(new ReadableStream({
    async pull(c) {
      if (!bytes.length) return c.close();
      if (stopAfter-- <= 0) return new Promise(() => {});
      await tick(15);
      c.enqueue(bytes.slice(0, 1));
      bytes = bytes.slice(1);
    },
  }));
  // 15 ms per byte against a 200 ms stall limit: wide enough for a busy machine.
  const slow = deps(lib, { stall: 0.2, fetch: async (u) => trickle(served[u.slice(BASE.length)]) });
  assert.equal((await validate(BYTES, 'jpeg', slow)).state, 'valid-untrusted', 'each byte resets the clock');
  const cut = deps(lib, { stall: 0.2, fetch: async (u) => trickle(served[u.slice(BASE.length)], 3) });
  assert.equal((await validate(BYTES, 'jpeg', cut)).reason, 'offline');
});

test('3: a new check, or a new photo, stops the one under way and frees its worker', async () => {
  const hang = fakeLib({ passes: [() => new Promise(() => {})] });
  const first = validate(BYTES, 'jpeg', deps(hang));
  await tick(5);
  assert.equal(hang.instances.length, 1);
  const ok = fakeLib();
  const second = validate(BYTES, 'jpeg', deps(ok));
  const r1 = await first;
  assert.equal(r1.state, 'error');
  assert.equal(r1.reason, 'cancelled');
  assert.equal(hang.instances[0].disposed, true, 'one WebAssembly instance at a time');
  assert.equal((await second).state, 'valid-untrusted');
  // cancelChecks (a new photo with no credentials) stops it too.
  const again = fakeLib({ passes: [() => new Promise(() => {})] });
  const third = validate(BYTES, 'jpeg', deps(again));
  await tick(5);
  cancelChecks();
  assert.equal((await third).reason, 'cancelled');
  assert.equal(again.instances[0].disposed, true);
});

test('3: a cancelled check leaves no words and keeps the bytes for a later try', async () => {
  const hang = fakeLib({ passes: [() => new Promise(() => {})] });
  const c = { generator: 'Gen' };
  Object.defineProperty(c, 'source', { value: BYTES, writable: true, configurable: true });
  const p = checkCredentials(c, 'jpeg', deps(hang));
  await tick(5);
  cancelChecks();
  assert.equal(await p, null);
  assert.equal(c.check, undefined);
  assert.equal(c.source, BYTES);
});

test('3: a new photo stops the check in src/metadata.js and app.js asks for it on every new file', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const meta = read('src/metadata.js');
  assert.match(meta, /export function stopCredentials\(\) \{\n {2}checking = null;\n {2}c2paMod\?\.cancelChecks\(\);/);
  const app = read('src/app.js');
  assert.match(app, /const fileRun = \+\+state\.fileRun;\n {4}metaMod\.stopCredentials\?\.\(\);/);
});

test('4: Invalid with no failure listed is not verified, never signed and intact', () => {
  const r = mapResult(store({ state: 'Invalid', failure: [] }));
  assert.equal(r.state, 'error');
  assert.equal(r.reason, 'codes');
  assert.match(describe(r).finding.text, /not verified\. The signature check couldn't confirm them \(no reason given\)/);
  // Soft codes with Invalid still read as signed and intact; Trusted with codes is never trusted.
  assert.equal(mapResult(store({ state: 'Invalid', failure: ['signingCredential.expired'] })).state, 'valid-untrusted');
  assert.equal(mapResult(store({ state: 'Trusted', failure: ['timeStamp.untrusted'] })).state, 'valid-untrusted');
  assert.equal(mapResult(store({ state: 'Trusted' })).state, 'trusted');
});

test('5: when the interim second pass throws, the first pass stands', async () => {
  const lib = fakeLib({ passes: [store({ failure: ['signingCredential.untrusted'] }), new Error('second pass broke')] });
  const r = await validate(BYTES, 'jpeg', deps(lib));
  assert.equal(lib.passes, 2);
  assert.equal(r.state, 'valid-untrusted');
  assert.deepEqual(r.codes, ['signingCredential.untrusted']);
  // And a second pass that finds the signer on the interim list still says so.
  const interim = fakeLib({ passes: [store({ failure: ['signingCredential.untrusted'] }), store({ state: 'Trusted' })] });
  assert.equal((await validate(BYTES, 'jpeg', deps(interim))).state, 'interim');
});

test('6: a cut-off file whose fingerprint fails is a note that says why, not changed after signing', async () => {
  for (const code of ['assertion.dataHash.mismatch', 'assertion.bmffHash.mismatch']) {
    const r = mapResult(store({ state: 'Invalid', failure: [code] }), { truncated: true });
    assert.equal(r.state, 'cut-off');
    const d = describe(r);
    assert.equal(d.finding.status, 'info');
    assert.match(d.finding.text, /The file is cut off, so its credentials can't match it/);
    assert.doesNotMatch(d.finding.text, /changed after signing|Lead/);
    assert.equal(d.covers, false);
  }
  // Whole files keep the lead; a cut-off file with a broken signature is still broken.
  assert.equal(mapResult(store({ state: 'Invalid', failure: ['assertion.dataHash.mismatch'] })).state, 'changed');
  assert.equal(mapResult(store({ state: 'Invalid', failure: ['assertion.dataHash.mismatch', 'claimSignature.mismatch'] }), { truncated: true }).state, 'broken');
  // Other failures on a cut-off file are unchanged.
  assert.equal(mapResult(store({ state: 'Invalid', failure: ['general.error'] }), { truncated: true }).state, 'error');
  // validate passes it through.
  const lib = fakeLib({ passes: [store({ state: 'Invalid', failure: ['assertion.dataHash.mismatch'] })] });
  assert.equal((await validate(BYTES, 'jpeg', deps(lib, { truncated: true }))).state, 'cut-off');
});
