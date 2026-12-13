import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { roundHalfEven, resizeCropRGB, cropBox, preprocess, MODEL, RUNTIME, CROP, loadSession, sharedSession, modelCached, isOutOfMemory, aiError, runAiSignal, AI_NOTES } from '../src/detector.js';
import { AI_ERRORS } from '../src/plain.js';

const root = new URL('../', import.meta.url);
const fixture = JSON.parse(readFileSync(new URL('test/fixtures/pil-bilinear.json', root)));

const toRGBA = (rgb, n) => {
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = rgb[i * 3];
    out[i * 4 + 1] = rgb[i * 3 + 1];
    out[i * 4 + 2] = rgb[i * 3 + 2];
    out[i * 4 + 3] = 255;
  }
  return out;
};

test('rounding follows Python: halves go to the even neighbour', () => {
  assert.deepEqual([0.5, 1.5, 2.5, 3.49, 3.51, 586.5, 587.5].map(roundHalfEven), [0, 2, 2, 3, 4, 586, 588]);
});

test('resize and crop match Pillow BILINEAR byte for byte (down, up and one-axis)', () => {
  for (const c of fixture.cases) {
    const s = c.short / Math.min(c.w, c.h);
    assert.equal(roundHalfEven(c.w * s), c.ow);
    assert.equal(roundHalfEven(c.h * s), c.oh);
    const out = resizeCropRGB(toRGBA(c.rgb, c.w * c.h), c.w, c.h, c.ow, c.oh, c.l, c.t, c.crop, c.crop);
    assert.deepEqual([...out], c.out, `${c.w}x${c.h} -> ${c.ow}x${c.oh}`);
  }
});

test('the crop box follows eval2.py: short side 440, centred 384 crop', () => {
  assert.deepEqual(cropBox(1024, 768), { ow: 587, oh: 440, l: 101, t: 28, size: 384 });
  assert.deepEqual(cropBox(3552, 2648), { ow: 590, oh: 440, l: 103, t: 28, size: 384 });
  assert.deepEqual(cropBox(440, 1000), { ow: 440, oh: 1000, l: 28, t: 308, size: 384 });
});

test('preprocess gives a normalised NCHW tensor in RGB order', () => {
  const w = 500;
  const h = 450;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([255, 0, 128, 255], i * 4);
  const x = preprocess(rgba, w, h);
  assert.equal(x.length, 3 * CROP * CROP);
  const plane = CROP * CROP;
  assert.ok(Math.abs(x[0] - (1 - 0.485) / 0.229) < 1e-5);
  assert.ok(Math.abs(x[plane] - (0 - 0.456) / 0.224) < 1e-5);
  assert.ok(Math.abs(x[2 * plane + 1234] - (Math.fround(128 / 255) - 0.406) / 0.225) < 1e-5);
});

test('the model parts add up to the published model and stay under GitHub limits', () => {
  const h = createHash('sha256');
  let total = 0;
  for (const p of MODEL.parts) {
    const buf = readFileSync(new URL(p, root));
    assert.ok(buf.length < 95e6, `${p} is too large for GitHub`);
    total += buf.length;
    h.update(buf);
  }
  assert.equal(total, MODEL.bytes);
  assert.equal(h.digest('hex'), MODEL.sha256);
  assert.deepEqual(MODEL.sizes, MODEL.parts.map((p) => statSync(new URL(p, root)).size));
  assert.equal(RUNTIME.bytes, statSync(new URL(RUNTIME.wasm, root)).size);
  for (const f of [RUNTIME.module, RUNTIME.wasm]) assert.ok(statSync(new URL(f, root)).size < 95e6);
});

// ---------- loading: failure modes, with fake fetch, caches and runtime ----------

const BASE = 'https://example.test/app/';
const u = (p) => new URL(p, BASE).href;
const bytesOf = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 255);
const PART_A = bytesOf(5, 1);
const PART_B = bytesOf(3, 9);
const WASM = bytesOf(4, 3);
const WHOLE = new Uint8Array([...PART_A, ...PART_B]);
const TINY = {
  model: { parts: ['m/a', 'm/b'], sizes: [5, 3], bytes: 8, sha256: createHash('sha256').update(WHOLE).digest('hex') },
  runtime: { module: 'r/ort.mjs', wasm: 'r/ort.wasm', bytes: 4 },
};
const FILES = { [u('m/a')]: PART_A, [u('m/b')]: PART_B, [u('r/ort.wasm')]: WASM };

/** A Cache API stand-in: one named cache of url → bytes. `putFails` makes put reject like a full disk. */
function fakeCaches({ putFails = false } = {}) {
  const store = new Map();
  let exists = false;
  const cache = {
    match: async (url) => (store.has(url) ? new Response(store.get(url).slice()) : undefined),
    put: async (url, res) => {
      const b = new Uint8Array(await res.arrayBuffer());
      if (putFails) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      store.set(url, b);
    },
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

/** fetch stand-in. `plan[url]` may be 'reject', 'drop' (stream breaks mid-way), 'short', 'long', a status number or bytes. */
function fakeFetch(plan = {}) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const how = plan[url] ?? FILES[url];
    if (how === 'reject') throw new TypeError('Load failed');
    if (typeof how === 'number') return new Response('', { status: how });
    const full = FILES[url];
    if (how === 'short') return new Response(full.slice(0, full.length - 1));
    if (how === 'long') return new Response(new Uint8Array([...full, 0]));
    if (how === 'drop') {
      let sent = false;
      return new Response(new ReadableStream({
        pull(c) {
          if (!sent) { sent = true; c.enqueue(full.slice(0, 1)); } else c.error(new TypeError('The network connection was lost.'));
        },
      }));
    }
    return new Response(how.slice());
  };
  fn.calls = calls;
  return fn;
}

function fakeOrt({ fail } = {}) {
  const ort = {
    env: { wasm: {} },
    seen: null,
    InferenceSession: {
      create: async (model) => {
        ort.seen = { model: [...model], wasm: [...ort.env.wasm.wasmBinary] };
        if (fail) throw fail;
        return { inputNames: ['x'], outputNames: ['y'] };
      },
    },
  };
  return ort;
}

const sha = async (b) => createHash('sha256').update(b).digest('hex');
const deps = (over = {}) => {
  const ort = over.ort || fakeOrt();
  return { fetch: fakeFetch(), caches: fakeCaches(), importRuntime: async () => ort, digest: sha, threads: 1, second: null, ...TINY, ...over, ort };
};
const load = (d) => loadSession(BASE, () => {}, d);
const rejectsWith = (p, code) => assert.rejects(p, (err) => { assert.equal(err.code, code); assert.equal(err.message, AI_ERRORS[code]); return true; });

test('a full run assembles the model, stores all three files and says nothing extra', async () => {
  const d = deps();
  const r = await load(d);
  assert.deepEqual(d.ort.seen, { model: [...WHOLE], wasm: [...WASM] });
  assert.equal(d.ort.env.wasm.wasmBinary, undefined, 'runtime binary released after start');
  assert.deepEqual({ cached: r.cached, saved: r.saved, note: r.note }, { cached: false, saved: true, note: '' });
  // The three files, and the note that they passed their checks.
  assert.deepEqual([...d.caches.store.keys()].sort(), [...Object.keys(FILES), u('models/checked')].sort());
  const again = await load({ ...d, fetch: fakeFetch() });
  assert.equal(again.cached, true);
});

test('the connection failing before or during a download gives a plain message and stores no partial file', async () => {
  for (const how of ['reject', 'drop']) {
    const d = deps({ fetch: fakeFetch({ [u('m/b')]: how }) });
    await rejectsWith(load(d), 'network');
    assert.ok(!d.caches.store.has(u('m/b')), `${how}: no entry for the broken part`);
    assert.equal(d.caches.store.get(u('m/a'))?.length, 5, `${how}: the finished part is whole`);
    assert.equal(d.ort.seen, null, 'the runtime is never started');
    // Try again: the finished part comes from the cache, only the broken one is fetched.
    const f = fakeFetch();
    await load({ ...d, fetch: f });
    assert.deepEqual(f.calls, [u('m/b')]);
  }
});

test('a download of the wrong size or a server error is refused and not stored', async () => {
  for (const [how, code] of [['short', 'incomplete'], ['long', 'incomplete'], [503, 'http']]) {
    const d = deps({ fetch: fakeFetch({ [u('m/a')]: how }) });
    await rejectsWith(load(d), code);
    assert.ok(!d.caches.store.has(u('m/a')), String(how));
  }
  const d = deps({ fetch: fakeFetch({ [u('r/ort.wasm')]: 'short' }) });
  await rejectsWith(load(d), 'incomplete');
  assert.equal(d.caches.store.size, 0, 'a short runtime is not cached either');
});

test('when storage is full the check still runs from memory, says so, and leaves no half-saved model', async () => {
  const d = deps({ caches: fakeCaches({ putFails: true }) });
  const r = await load(d);
  assert.deepEqual(d.ort.seen.model, [...WHOLE]);
  assert.deepEqual({ saved: r.saved, note: r.note }, { saved: false, note: AI_NOTES.quota });
  assert.equal(d.caches.store.size, 0);
  assert.equal(await modelCached(BASE, { caches: d.caches }), false);
});

test('without the Cache API the check still runs and says why it will download again', async () => {
  const d = deps({ caches: undefined });
  const r = await load(d);
  assert.deepEqual(d.ort.seen.model, [...WHOLE]);
  assert.deepEqual({ saved: r.saved, note: r.note }, { saved: false, note: AI_NOTES.nocache });
  const throwing = { open: async () => { throw new DOMException('denied', 'SecurityError'); } };
  assert.equal((await load(deps({ caches: throwing }))).note, AI_NOTES.nocache);
  assert.equal(await modelCached(BASE, {}), false);
});

test('a cached file of the wrong size is deleted and downloaded again', async () => {
  for (const [url, bad] of [[u('m/a'), PART_A.slice(0, 4)], [u('m/b'), new Uint8Array(9)], [u('r/ort.wasm'), WASM.slice(0, 2)]]) {
    const d = deps();
    await load(d);
    d.caches.store.set(url, bad);
    const f = fakeFetch();
    const r = await load({ ...d, fetch: f, ort: fakeOrt() });
    assert.deepEqual(f.calls, [url]);
    assert.equal(r.cached, false);
    assert.deepEqual([...d.caches.store.get(url)], [...FILES[url]]);
  }
});

test('cached parts of the right size but wrong bytes are thrown away and fetched once more', async () => {
  const d = deps();
  await load(d);
  d.caches.store.set(u('m/b'), new Uint8Array(3));
  const f = fakeFetch();
  const ort = fakeOrt();
  await load({ ...d, fetch: f, ort, importRuntime: async () => ort });
  assert.deepEqual(f.calls, [u('m/a'), u('m/b')]);
  assert.deepEqual(ort.seen.model, [...WHOLE]);
  // A download that is itself wrong is not retried in a loop.
  const bad = deps({ fetch: fakeFetch({ [u('m/b')]: new Uint8Array(3) }) });
  await rejectsWith(load(bad), 'incomplete');
  assert.ok(!bad.caches.store.has(u('m/a')) && !bad.caches.store.has(u('m/b')));
});

test('the runtime failing to start or running out of memory gives a plain message and releases the buffers', async () => {
  for (const [fail, code] of [
    [new Error('no available backend found. ERR: [wasm] RangeError: Out of memory'), 'memory'],
    [new Error('Aborted(OOM)'), 'memory'],
    [new Error("no available backend found. ERR: [wasm] TypeError: WebAssembly.instantiate(): expected magic word"), 'runtime'],
  ]) {
    const ort = fakeOrt({ fail });
    const d = deps({ ort, importRuntime: async () => ort });
    await rejectsWith(load(d), code);
    assert.equal(ort.env.wasm.wasmBinary, undefined);
    assert.equal(d.caches.store.size, 4, 'the good downloads and their check stay stored for the next try');
  }
  await rejectsWith(load(deps({ importRuntime: async () => { throw new TypeError('Importing a module script failed.'); } })), 'network');
});

test('a second request during a download waits for it instead of downloading again', async () => {
  const d = deps();
  const one = sharedSession(BASE, () => {}, d);
  const two = sharedSession(BASE, () => {}, d);
  assert.equal(one.fresh, true);
  assert.equal(two.fresh, false);
  assert.equal(one.ready, two.ready);
  await two.ready;
  assert.equal(d.fetch.calls.length, 3, 'each file fetched once');
});

test('memory errors are recognised and unknown codes fall back to a plain message', () => {
  for (const m of ['Out of memory', 'RangeError: Array buffer allocation failed', 'Cannot enlarge memory arrays', 'Aborted(OOM)']) assert.ok(isOutOfMemory(new Error(m)), m);
  for (const m of ['Load failed', 'room for doubt']) assert.ok(!isOutOfMemory(new Error(m)), m);
  assert.deepEqual([aiError('network').message, aiError('network').code], [AI_ERRORS.network, 'network']);
  assert.deepEqual([aiError('toString').message, aiError('nope').code], [AI_ERRORS.failed, 'failed']);
});

test('a worker that cannot start rejects with the plain message, and the next check still runs', async () => {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'Worker');
  const saved = globalThis.Worker;
  try {
    globalThis.Worker = class { constructor() { throw new Error('Load failed'); } };
    await assert.rejects(runAiSignal(new Blob([])), (err) => err.code === 'failed' && err.message === AI_ERRORS.failed);
    globalThis.Worker = class {
      postMessage({ id }) { queueMicrotask(() => this.onmessage({ data: { id, type: 'result', score: 0.25 } })); }
      terminate() {}
    };
    assert.equal((await runAiSignal(new Blob([]))).score, 0.25);
  } finally {
    if (had) globalThis.Worker = saved;
    else delete globalThis.Worker;
  }
});
