// The second model of the AI check (SigLIP 2 B/16, src/siglip.js): its pixel
// chain against Pillow, the fused score against the research test vectors,
// the files it ships as, how it is loaded and released, and the fallback to
// the first model alone when it does not fit. Fixtures:
// scripts/pil-siglip-fixture.py and scripts/probe-weights.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolveObjectURL } from 'node:buffer';
import { longImage, parseProbe, probeScore, loadSession, modelCached, missingMB, memoryTight, runAiSignal, isOutOfMemory, MODEL, SECOND, RUNTIME, SECOND_HELPERS, SECOND_NOTES, AI_NOTES } from '../src/detector.js';
import * as sgModule from '../src/siglip.js';
import { siglipTensor, fuse, secondModel, SG_CROP, SG_DIM } from '../src/siglip.js';

const { siglipBox, siglipRGB, parseSecond, scoreBoth } = secondModel(SECOND_HELPERS);

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const f32 = (b64) => {
  const b = Buffer.from(b64, 'base64');
  return Float64Array.from({ length: b.length / 4 }, (_, i) => b.readFloatLE(i * 4));
};
const pil = JSON.parse(read('test/fixtures/pil-siglip.json'));
const vectors = JSON.parse(read('test/fixtures/fusion-vectors.json'));
const first = parseProbe(read(MODEL.probe.path).toString('utf8'));
const second = parseSecond(read(SECOND.probe.path).toString('utf8'));

/** The same integer image as synth() in scripts/pil-siglip-fixture.py, as RGBA. */
function synth(w, h) {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        out[(y * w + x) * 4 + c] = (x * x * 31 + y * y * 7 + x * y * 13 + x * 5 + y * 3 + c * 59 + ((Math.floor(x / 7) + Math.floor(y / 5)) % 2) * 120) % 256;
      }
      out[(y * w + x) * 4 + 3] = 255;
    }
  }
  return out;
}

// ---------- pixels ----------

test('the 224 crop and its tensor match Pillow (Lanczos 1024, bilinear 256, floor-centred crop, 0.5/0.5)', () => {
  assert.ok(pil.cases.length >= 4);
  for (const c of pil.cases) {
    const L = longImage(synth(c.w, c.h), c.w, c.h, 4);
    if (c.long) assert.deepEqual([L.w, L.h], c.long, `${c.w}x${c.h} long side`);
    const b = siglipBox(L.w, L.h);
    assert.deepEqual([b.ow, b.oh, b.l, b.t], [...c.resized, ...c.box], `${c.w}x${c.h} geometry`);
    const rgb = siglipRGB(L);
    assert.equal(rgb.length, SG_CROP * SG_CROP * 3);
    assert.equal(sha(rgb), c.rgb_sha256, `${c.w}x${c.h} crop bytes`);
    const x = siglipTensor(rgb);
    assert.equal(x.length, 3 * SG_CROP * SG_CROP);
    for (const [i, v] of Object.entries(c.samples)) assert.ok(Math.abs(x[Number(i)] - v) < 1e-6, `${c.w}x${c.h} value ${i}`);
    assert.equal(sha(Buffer.from(x.buffer, x.byteOffset, x.byteLength)), c.tensor_sha256, `${c.w}x${c.h} tensor, bit for bit`);
  }
});

test('crop geometry follows PREPROCESS_siglip2.md: short side 256, never below 224', () => {
  assert.deepEqual(siglipBox(1024, 768), { ow: 341, oh: 256, l: 58, t: 16 });
  assert.deepEqual(siglipBox(683, 1024), { ow: 256, oh: 384, l: 16, t: 80 });
  assert.deepEqual(siglipBox(100, 100), { ow: 256, oh: 256, l: 16, t: 16 });
  const b = siglipBox(5000, 300);
  assert.ok(b.ow >= 224 && b.oh >= 224);
});

// ---------- scores ----------

test('the fused score reproduces the candidate test vectors from their stored features to 1e-4', () => {
  assert.equal(vectors.vectors.length, 6);
  for (const v of vectors.vectors) {
    const a = probeScore(f32(v.features_first), first);
    const b = probeScore(f32(v.features_second), second);
    assert.equal(f32(v.features_second).length, SG_DIM);
    assert.ok(Math.abs(a - v.first) < 1e-4, `${v.image}: first ${a} vs ${v.first}`);
    assert.ok(Math.abs(b - v.second) < 1e-4, `${v.image}: second ${b} vs ${v.second}`);
    const s = fuse(a, b, second.fusion);
    assert.ok(Math.abs(s - v.score) < 1e-4, `${v.image}: fused ${s} vs ${v.score}`);
    // The int8 model's published second scores fuse to its published fused scores too.
    assert.ok(Math.abs(fuse(v.first, v.int8w.second, second.fusion) - v.int8w.score) < 1e-4, `${v.image}: int8w`);
  }
  const flags = vectors.vectors.map((v) => v.score >= second.threshold);
  assert.ok(flags.includes(true) && flags.includes(false));
});

test('the weights file carries the combined threshold and the fusion, and the first file keeps its own', () => {
  assert.equal(second.threshold, 1.9669444561004639);
  assert.equal(second.threshold, vectors.threshold);
  assert.deepEqual(second.fusion, { r4_mean: -6.227026462554932, r4_sd: 3.165022611618042, sg2_mean: -5.956089496612549, sg2_sd: 2.9551453590393066 });
  assert.equal(first.threshold, 1.0080539915256397, 'the first model alone keeps its own threshold');
  // The mean of two standardised scores.
  assert.equal(fuse(1, 4, { r4_mean: 0, r4_sd: 1, sg2_mean: 2, sg2_sd: 2 }), 1);
  assert.throws(() => parseSecond({ ...JSON.parse(read(SECOND.probe.path)), fusion: undefined }), /fusion/);
  assert.throws(() => parseSecond({ ...JSON.parse(read(SECOND.probe.path)), dim: 3 }), /layout/);
  for (const f of ['src/siglip.js', 'src/detector.js', 'src/app.js', 'src/plain.js', 'src/support.js']) {
    assert.doesNotMatch(read(f).toString('utf8'), /1\.966\d*|1\.008\d*/, `${f} hardcodes a threshold`);
  }
});

// ---------- the files ----------

test('the second model parts and weights match SECOND, under GitHub limits, with their licence', () => {
  const h = createHash('sha256');
  let total = 0;
  for (const [i, p] of SECOND.parts.entries()) {
    assert.match(p, /^models\/siglip2-b16-probe\/model\.onnx\.part-[ab]$/);
    const buf = read(p);
    assert.ok(buf.length < 95e6, `${p} is too large for GitHub`);
    assert.equal(buf.length, SECOND.sizes[i]);
    total += buf.length;
    h.update(buf);
  }
  assert.equal(total, SECOND.bytes);
  assert.equal(SECOND.bytes, 96036482);
  assert.equal(h.digest('hex'), SECOND.sha256);
  assert.equal(SECOND.sha256, '805c82f2a75a499ff5644df4f31481f15d5a1096f64fbce80f94f91e20c3b815');
  assert.equal(statSync(new URL(SECOND.probe.path, root)).size, SECOND.probe.bytes);
  assert.equal(sha(read(SECOND.probe.path)), SECOND.probe.sha256);
  assert.equal(JSON.parse(read(SECOND.probe.path)).model_onnx_sha256, SECOND.sha256);
  assert.match(read('models/siglip2-b16-probe/LICENSE').toString('utf8'), /Apache License\s+Version 2\.0/);
});

test("the second model's code is precached with the worker; the model itself is not", () => {
  const sw = read('sw.js').toString('utf8');
  const shell = [...sw.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(shell.includes('src/siglip.js') && shell.includes('src/detector.js'));
  assert.ok(!shell.some((p) => p.startsWith('models/')));
  // Only the worker loads it, from bytes pinned in src/detector.js.
  assert.equal(SECOND.code.path, 'src/siglip.js');
  assert.doesNotMatch(read('src/detector.js').toString('utf8'), /import\('\.\/siglip\.js'\)/);
  for (const f of ['src/app.js', 'src/cards.js', 'src/plain.js', 'src/support.js', 'index.html']) assert.doesNotMatch(read(f).toString('utf8'), /siglip\.js/, f);
});

// ---------- loading, with fake fetch, caches and runtime ----------

const BASE = 'https://example.test/app/';
const u = (p) => new URL(p, BASE).href;
const bytesOf = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 255);
const hash = async (b) => sha(b);

function tiny() {
  const files = {};
  const add = (p, b) => { files[u(p)] = b; return b; };
  const wasm = add('r/w', bytesOf(4, 1));
  const a = add('m/a', bytesOf(5, 2));
  const b = add('m/b', bytesOf(3, 3));
  const c = add('s/a', bytesOf(6, 4));
  const p1 = add('m/p.json', read(MODEL.probe.path));
  const p2 = add('s/p.json', read(SECOND.probe.path));
  return {
    files,
    model: { parts: ['m/a', 'm/b'], sizes: [5, 3], bytes: 8, sha256: sha(new Uint8Array([...a, ...b])), probe: { path: 'm/p.json', bytes: p1.length, sha256: sha(p1) } },
    second: { parts: ['s/a'], sizes: [6], bytes: 6, sha256: sha(c), probe: { path: 's/p.json', bytes: p2.length, sha256: sha(p2) } },
    runtime: { module: 'r/m', wasm: 'r/w', bytes: 4, sha256: sha(wasm) },
  };
}

function fakeCaches({ putFails = () => false } = {}) {
  const store = new Map();
  let exists = false;
  const cache = {
    match: async (url) => (store.has(url) ? new Response(store.get(url).slice()) : undefined),
    put: async (url, res) => {
      const b = new Uint8Array(await res.arrayBuffer());
      if (putFails(url)) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      store.set(url, b);
    },
    delete: async (url) => store.delete(url),
  };
  return { store, has: async () => exists, open: async () => { exists = true; return cache; }, delete: async () => { exists = false; store.clear(); return true; } };
}

function fakeOrt({ failOn, failWith = 'RangeError: Out of memory' } = {}) {
  const ort = {
    env: { wasm: {} },
    created: [],
    InferenceSession: {
      create: async (bytes, opts) => {
        ort.created.push({ bytes: [...bytes], opts });
        if (failOn && failOn(bytes)) throw new Error(failWith);
        return { bytes: [...bytes], inputNames: ['x'], release: async () => {} };
      },
    },
  };
  return ort;
}

function setup(over = {}) {
  const t = tiny();
  const ort = over.ort || fakeOrt();
  const calls = [];
  let digests = 0;
  const deps = {
    fetch: async (url) => { calls.push(url); if (over.fail?.[url]) throw new TypeError('Load failed'); return new Response(t.files[url].slice()); },
    caches: fakeCaches(), importRuntime: async () => ort, digest: async (b) => { digests++; return hash(b); }, threads: 1,
    model: t.model, second: t.second, runtime: t.runtime, importSecond: async () => sgModule,
    ...over,
  };
  return { t, ort, calls, deps, digests: () => digests, run: () => loadSession(BASE, () => {}, deps) };
}

test('with storage, both models are checked and stored, but only the first is started until the second runs', async () => {
  const s = setup();
  const r = await s.run();
  assert.equal(s.ort.created.length, 1, 'one session at load');
  assert.deepEqual(s.ort.created[0].bytes, [...s.t.files[u('m/a')], ...s.t.files[u('m/b')]]);
  assert.equal(s.ort.created[0].opts.enableCpuMemArena, false, 'no memory arena');
  assert.ok(s.deps.caches.store.has(u('s/a')) && s.deps.caches.store.has(u('s/p.json')));
  assert.deepEqual({ saved: r.saved, cached: r.cached, failed: r.second.failed, session: r.second.session }, { saved: true, cached: false, failed: '', session: null });
  assert.equal(r.second.probe.threshold, second.threshold);
  const files = { model: s.t.model, runtime: s.t.runtime, second: s.t.second };
  assert.equal(await modelCached(BASE, { caches: s.deps.caches }, files), true);
  // Without the second model's files it is not cached: running would download it.
  assert.equal(await modelCached(BASE, { caches: s.deps.caches }, { ...files, second: { ...s.t.second, sha256: 'other' } }), false);
  // Read back from the cache without hashing again, then started.
  const before = s.digests();
  const fetched = s.calls.length;
  const seen = [];
  const sess = await r.reopen('second', (p) => seen.push(p.stage));
  assert.deepEqual(sess.bytes, [...s.t.files[u('s/a')]]);
  assert.equal(s.digests(), before, 'a copy checked by this worker is not hashed again');
  assert.equal(s.calls.length, fetched, 'nothing downloaded');
  assert.ok(seen.includes('model') && seen.includes('prepare'));
});

test('without storage and with memory to spare, both sessions start at load; a second that does not fit leaves the first alone', async () => {
  const both = setup({ caches: undefined, tight: false });
  const r = await both.run();
  assert.equal(both.ort.created.length, 2);
  assert.ok(r.second.session, 'kept started, as it could not be read back');
  assert.equal(r.saved, false);

  const ort = fakeOrt({ failOn: (b) => b.length === 6 });
  const tight = setup({ caches: undefined, tight: false, ort, importRuntime: async () => ort });
  const t = await tight.run();
  assert.ok(t.session);
  assert.deepEqual({ failed: t.second.failed, here: t.second.here, session: t.second.session }, { failed: 'memory', here: true, session: null });

  // A page that saw the second fail asks a fresh worker to skip it: never started.
  const ort2 = fakeOrt();
  const skip = setup({ caches: undefined, tight: false, ort: ort2, importRuntime: async () => ort2, skip: 'memory' });
  const k = await skip.run();
  assert.equal(ort2.created.length, 1);
  assert.deepEqual({ failed: k.second.failed, here: k.second.here }, { failed: 'memory', here: false });
});

// ---------- one photo through both models ----------

const OUT = (n, v) => ({ data: new Float32Array(n).fill(v), dispose() {} });
const Tensor = class { constructor(type, data, dims) { Object.assign(this, { type, data, dims }); } dispose() {} };

/** A first-model probe that reads only the centre logit, and a second-model probe that reads feature 0. */
function probes() {
  const p1 = { threshold: 1, intercept: 0, mean: new Float64Array(2306), scale: new Float64Array(2306).fill(1), coef: new Float64Array(2306) };
  p1.coef[1152] = 1;
  const p2 = { threshold: 2, intercept: 0, mean: new Float64Array(SG_DIM), scale: new Float64Array(SG_DIM).fill(1), coef: new Float64Array(SG_DIM), fusion: { r4_mean: 0, r4_sd: 1, sg2_mean: 0, sg2_sd: 1 } };
  p2.coef[0] = 1;
  return { p1, p2 };
}

/** A worker's shared load with logging sessions: the first model's logit is 3, the second's feature 0 is 5. */
function shared({ saved = true, tight = true, reopenFails, runFails, failed = '' } = {}) {
  const log = [];
  const { p1, p2 } = probes();
  const mk = (which) => ({
    inputNames: ['pixel_values'],
    run: async (feeds) => {
      log.push(`run ${which}`);
      const d = feeds.pixel_values.dims;
      if (which === 'first') { assert.deepEqual(d, [1, 3, 384, 384]); return { logits: OUT(1, 3), cls6: OUT(384, 0), cls9: OUT(384, 0), cls12: OUT(384, 0) }; }
      assert.deepEqual(d, [1, 3, 224, 224]);
      if (runFails) throw runFails;
      return { features: OUT(SG_DIM, 5) };
    },
    release: async () => { log.push(`release ${which}`); },
  });
  const s = {
    ort: { Tensor }, probe: p1, saved, tight, session: mk('first'),
    second: { sg: null, probe: p2, session: saved ? null : mk('second'), failed, here: false },
    reopen: async (which) => {
      log.push(`open ${which}`);
      if (which === 'second' && reopenFails) throw reopenFails;
      return mk(which);
    },
  };
  return { s, log };
}

const views = () => Array.from({ length: 5 }, () => new Uint8Array(384 * 384 * 3));
const crop = () => new Uint8Array(224 * 224 * 3);

test('on a device short of memory the first model is released before the second starts, and the scores are fused', async () => {
  const { s, log } = shared();
  const seen = [];
  const r = await scoreBoth(s, views(), crop(), () => {}, (k) => seen.push(k));
  assert.deepEqual(log, ['run first', 'run first', 'run first', 'run first', 'run first', 'release first', 'open second', 'run second', 'release second']);
  assert.equal(s.session, null);
  assert.equal(s.second.session, null);
  assert.deepEqual({ score: r.score, threshold: r.threshold, flagged: r.flagged, logit: r.logit }, { score: 4, threshold: 2, flagged: true, logit: 3 });
  assert.deepEqual(r.parts, { first: 3, second: 5 });
  assert.equal(r.onlyFirst, undefined);
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 5, 6]);
  // The next photo reads the first model back.
  log.length = 0;
  await scoreBoth(s, views(), crop(), () => {});
  assert.deepEqual(log.slice(0, 2), ['open first', 'run first']);
});

test('with memory to spare both sessions stay started between photos, with no reload', async () => {
  const { s, log } = shared({ tight: false });
  const r = await scoreBoth(s, views(), crop(), () => {});
  assert.equal(r.score, 4);
  assert.deepEqual(log, ['run first', 'run first', 'run first', 'run first', 'run first', 'open second', 'run second']);
  assert.ok(s.session && s.second.session, 'both kept');
  log.length = 0;
  await scoreBoth(s, views(), crop(), () => {});
  assert.ok(!log.some((l) => l.startsWith('release') || l.startsWith('open')), 'the next photo reloads nothing');
});

test('without storage both sessions stay started between photos', async () => {
  const { s, log } = shared({ saved: false });
  await scoreBoth(s, views(), crop(), () => {});
  assert.ok(!log.some((l) => l.startsWith('release') || l.startsWith('open')));
  assert.ok(s.session && s.second.session);
});

test("when the second model does not fit, the first model's score stands against its own threshold, and says so", async () => {
  for (const [how, opts] of [
    ['start', { reopenFails: Object.assign(new Error(SECOND_NOTES.memory), { code: 'memory' }) }],
    ['run', { runFails: new RangeError('Aborted(OOM)') }],
  ]) {
    const { s, log } = shared(opts);
    const r = await scoreBoth(s, views(), crop(), () => {});
    assert.deepEqual({ score: r.score, threshold: r.threshold, flagged: r.flagged }, { score: 3, threshold: 1, flagged: true }, how);
    assert.deepEqual({ onlyFirst: r.onlyFirst, restart: r.restart, note: r.note }, { onlyFirst: 'memory', restart: true, note: SECOND_NOTES.memory }, how);
    assert.match(r.note, /^Only the first of the two models ran/);
    if (how === 'run') assert.ok(log.includes('release second'), 'the failed session is released');
    // This worker does not try again.
    log.length = 0;
    const again = await scoreBoth(s, views(), crop(), () => {});
    assert.equal(again.onlyFirst, 'memory');
    assert.ok(!log.includes('open second'));
  }
  // A model that cannot start for another reason says that instead.
  const { s } = shared({ reopenFails: Object.assign(new Error('x'), { code: 'runtime' }) });
  assert.equal((await scoreBoth(s, views(), crop(), () => {})).note, SECOND_NOTES.runtime);
});

test('a broken download of the second model is an error, not a quiet fallback', async () => {
  const { s } = shared({ reopenFails: Object.assign(new Error('net'), { code: 'network' }) });
  await assert.rejects(scoreBoth(s, views(), crop(), () => {}), (err) => err.code === 'network');
});

test('a worker told to skip the second model runs the first alone and needs no restart', async () => {
  const { s, log } = shared({ failed: 'memory' });
  const r = await scoreBoth(s, views(), crop(), () => {});
  assert.deepEqual({ score: r.score, threshold: r.threshold, onlyFirst: r.onlyFirst, restart: r.restart }, { score: 3, threshold: 1, onlyFirst: 'memory', restart: false });
  assert.ok(!log.includes('open second') && !log.includes('release first'));
});

test('the page tells each worker whether memory is short, and a laptop keeps both models', async () => {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'Worker');
  const saved = globalThis.Worker;
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const posted = [];
  try {
    globalThis.Worker = class {
      postMessage(m) { posted.push(m); queueMicrotask(() => this.onmessage({ data: { id: m.id, type: 'result', score: 0, threshold: 1, flagged: false, restart: true } })); }
      terminate() {}
    };
    for (const [n, tight] of [[{ userAgent: 'iPhone', maxTouchPoints: 5 }, true], [{ userAgent: 'Windows', deviceMemory: 16 }, false], [{ userAgent: 'Android', deviceMemory: 2 }, true]]) {
      Object.defineProperty(globalThis, 'navigator', { value: n, configurable: true });
      await runAiSignal(new Blob([]));
      assert.equal(posted.at(-1).tight, tight, n.userAgent);
    }
  } finally {
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
    if (had) globalThis.Worker = saved;
    else delete globalThis.Worker;
  }
  // The worker passes it on: a load reports it for src/siglip.js.
  const loose = setup({ tight: false });
  assert.equal((await loose.run()).tight, false);
  assert.equal((await setup().run()).tight, true, 'short of memory unless told otherwise');
});

test('after the second model failed, the page starts a fresh worker that skips it', async () => {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'Worker');
  const saved = globalThis.Worker;
  const made = [];
  try {
    globalThis.Worker = class {
      constructor() { this.posted = []; this.ended = false; made.push(this); }
      postMessage(m) {
        this.posted.push(m);
        const first = made.length === 1;
        queueMicrotask(() => this.onmessage({ data: { id: m.id, type: 'result', score: 3, threshold: 1, flagged: true, ...(first ? { onlyFirst: 'memory', restart: true } : {}) } }));
      }
      terminate() { this.ended = true; }
    };
    const a = await runAiSignal(new Blob([]));
    assert.equal(a.onlyFirst, 'memory');
    assert.equal(made[0].posted[0].skip, '');
    assert.equal(made[0].ended, true, 'the worker the failure happened in is ended');
    await runAiSignal(new Blob([]));
    assert.equal(made.length, 2);
    assert.equal(made[1].posted[0].skip, 'memory');
    assert.equal(made[1].ended, false);
  } finally {
    if (had) globalThis.Worker = saved;
    else delete globalThis.Worker;
  }
});

// ---------- follow-ups: memory, pinned code, partial downloads ----------

test('memory is short on iPhone and iPad, or at most 4 GB reported; otherwise both models stay loaded', () => {
  assert.equal(memoryTight({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }), true);
  assert.equal(memoryTight({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }), true, 'iPadOS asks for the desktop site');
  assert.equal(memoryTight({ userAgent: 'Mozilla/5.0 (Linux; Android 14)', deviceMemory: 4 }), true);
  assert.equal(memoryTight({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', deviceMemory: 8 }), false);
  assert.equal(memoryTight({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }), false, 'Safari on a Mac reports no memory');
  assert.equal(memoryTight(null), true);
});

test('src/siglip.js is imported only from the bytes pinned in src/detector.js; any other copy leaves the first model alone', async () => {
  const body = read('src/siglip.js');
  assert.equal(SECOND.code.bytes, body.length, 'run node scripts/shell-version.js --write');
  assert.equal(SECOND.code.sha256, sha(body), 'run node scripts/shell-version.js --write');
  assert.doesNotMatch(body.toString('utf8'), /^\s*import\s/m, 'it imports nothing: the helpers come as arguments');
  const run = async (served) => {
    const imported = [];
    const t = tiny();
    t.files[u('src/siglip.js')] = served;
    t.second.code = SECOND.code;
    const deps = {
      fetch: async (url) => new Response(t.files[url].slice()), caches: undefined, tight: false, digest: hash, threads: 1,
      model: t.model, second: t.second, runtime: t.runtime,
      URL: { createObjectURL: (b) => URL.createObjectURL(b), revokeObjectURL: (x) => URL.revokeObjectURL(x) },
      importRuntime: async (src) => {
        if (!src.startsWith('blob:')) return fakeOrt();
        imported.push(await resolveObjectURL(src).text());
        return sgModule;
      },
    };
    const r = await loadSession(BASE, () => {}, deps);
    return { r, imported };
  };
  const ok = await run(body);
  assert.equal(ok.imported.length, 1);
  assert.equal(ok.imported[0], body.toString('utf8'), 'imported exactly as pinned, unchanged');
  assert.equal(ok.r.second.probe.threshold, second.threshold);
  assert.equal(ok.r.second.failed, '');
  // A copy from another release (newer or older) is never run, and the first model runs alone.
  for (const other of [Buffer.concat([body.subarray(0, body.length - 1), Buffer.from(' ')]), Buffer.concat([body, Buffer.from('\n')])]) {
    const r = await run(other);
    assert.equal(r.imported.length, 0);
    assert.ok(r.r.session, 'the first model still started');
    assert.deepEqual({ failed: r.r.second.failed, sg: r.r.second.sg }, { failed: 'runtime', sg: null });
  }
});

test('the consent text asks only for what is new when the first model and runtime are already here', async () => {
  // Kept files by size only, so the test holds no 200 MB.
  const kept = new Map();
  const caches = { has: async () => kept.size > 0, open: async () => ({ match: async (url) => (kept.has(url) ? new Response(null, { headers: { 'x-size': `${kept.get(url)}` } }) : undefined) }) };
  const keep = (M) => (M.parts || [M.wasm]).forEach((p, i) => kept.set(u(p), (M.sizes || [M.bytes])[i]));
  const files = { model: MODEL, runtime: RUNTIME, second: SECOND };
  assert.equal(await missingMB(BASE, { caches }, files), null, 'nothing here: the full size applies');
  keep(RUNTIME);
  keep(MODEL);
  assert.equal(await missingMB(BASE, { caches }, files), Math.round(SECOND.bytes / 1e6));
  assert.equal(await missingMB(BASE, { caches }, files), 96);
  for (const p of SECOND.parts) kept.set(u(p), 1);
  assert.equal(await missingMB(BASE, { caches }, files), 96, 'copies of the wrong size count as missing');
  keep(SECOND);
  assert.equal(await missingMB(BASE, { caches }, files), 0, 'all here: nothing more to download');
  assert.equal(await missingMB(BASE, {}, files), null);
  const app = read('src/app.js').toString('utf8');
  assert.match(app, /ai\.more \? `about \$\{ai\.more\} MB more` : 'about 200 MB once'/);
  assert.match(app, /label: ai\.dataAsk \|\| `Check now, \$\{aiSize\(\)\}`/);
  assert.match(app, /d\.missingMB\(\)/);
  const { plainCard } = await import('../src/cards.js');
  assert.equal(plainCard('ai', [{ check: 'ai', key: 'off', status: 'info' }], { aiMore: 96 }).summary, 'Not checked. Needs about 96 MB more to download.');
});

// ---------- review fixes: falling back instead of failing ----------

test('a second model that cannot be set up leaves the first to run alone; only a broken download is an error', async () => {
  // Its probe damaged in the download, its module failing to load, or weights of another layout.
  const bad = (t) => { t.files[u('s/p.json')] = Buffer.from(t.files[u('s/p.json')]).fill(32, 0, 10); };
  const cases = [
    ['probe', { prep: bad, why: 'damaged' }],
    ['module', { importSecond: async () => { throw new SyntaxError('Unexpected token'); } }],
    ['parse', { prep: (t) => { t.second.probe = t.model.probe; } }],
    ['model', { prep: (t) => { t.files[u('s/a')] = new Uint8Array(6); }, why: 'damaged' }],
  ];
  // A damaged download is named as such (and fetched again next check); the rest couldn't start.
  for (const [what, { prep, why = 'runtime', ...over }] of cases) {
    const s = setup(over);
    prep?.(s.t);
    const r = await s.run();
    assert.ok(r.session, `${what}: the first model started`);
    assert.deepEqual({ failed: r.second.failed, sg: r.second.sg, here: r.second.here }, { failed: why, sg: null, here: false }, what);
    // Not recorded as checked, so the page does not take it for cached (a
    // fresh page side: this one has seen a worker with a loaded model).
    const { modelCached: cachedNow } = await import('../src/detector.js?cached');
    assert.equal(await cachedNow(BASE, { caches: s.deps.caches }, { model: s.t.model, runtime: s.t.runtime, second: s.t.second }), false, what);
  }
  for (const url of [u('s/p.json'), u('s/a')]) {
    const s = setup({ fail: { [url]: true } });
    await assert.rejects(s.run(), (err) => err.code === 'network', url);
  }
});

test('short of memory with nowhere to keep it, the second model is never downloaded or started, and storage is named as the reason', async () => {
  const s = setup({ caches: undefined, tight: true });
  const r = await s.run();
  assert.equal(s.ort.created.length, 1);
  assert.equal(r.second.failed, 'storage');
  assert.ok(!s.calls.some((c) => c.includes('/s/')), 'nothing of the second model fetched');
});

test('a worker told to skip the second model does not load, hash or download any of it', async () => {
  const s = setup({ skip: 'memory' });
  const r = await s.run();
  assert.ok(!s.calls.some((c) => c.includes('/s/')));
  assert.deepEqual({ failed: r.second.failed, sg: r.second.sg, session: r.second.session }, { failed: 'memory', sg: null, session: null });
});

test('when storage gives out after the second model was stored, it is marked unavailable, not downloaded again mid-run', async () => {
  const s = setup({ caches: fakeCaches({ putFails: (url) => url === u('m/b') }) });
  const r = await s.run();
  assert.equal(r.saved, false);
  assert.equal(r.second.failed, 'storage');
  assert.equal(s.ort.created.length, 1, 'the second is not started from a copy that is gone');
  assert.equal(s.deps.caches.store.size, 0, 'half a release is not kept');
  assert.match(SECOND_NOTES.storage, /^Only the first of the two models ran/);
});

test('short of memory, storage that gives out while the second model downloads names storage as the reason', async () => {
  const s = setup({ caches: fakeCaches({ putFails: (url) => url === u('s/a') }), tight: true });
  const r = await s.run();
  assert.deepEqual({ saved: r.saved, failed: r.second.failed }, { saved: false, failed: 'storage' });
  assert.equal(s.ort.created.length, 1, 'only the first model started');
});

test('fake worker: when the cache is evicted and refuses the model again, a device short of memory runs the first model alone and stops downloading', async () => {
  const ort = fakeOrt();
  ort.Tensor = Tensor;
  const create = ort.InferenceSession.create;
  ort.InferenceSession.create = async (b, o) => ({
    ...(await create(b, o)),
    run: async (feeds) => (feeds.x.dims[2] === 384 ? { logits: OUT(1, 3), cls6: OUT(384, 0), cls9: OUT(384, 0), cls12: OUT(384, 0) } : { features: OUT(SG_DIM, 5) }),
  });
  let full = false;
  const caches = fakeCaches({ putFails: () => full });
  const w = setup({ caches, tight: true, ort, importRuntime: async () => ort });
  const s = await w.run();
  const photo = () => scoreBoth(s, views(), crop(), () => {});
  const one = await photo();
  assert.equal(one.onlyFirst, undefined, 'both models ran on the first photo');
  assert.equal(s.saved, true);
  // The browser evicts the cache mid-session, and storage is now full.
  caches.store.clear();
  full = true;
  const fetched = w.calls.length;
  const two = await photo();
  assert.ok(w.calls.length > fetched, 'the first model was downloaded once more');
  assert.deepEqual({ onlyFirst: two.onlyFirst, note: two.note, restart: two.restart }, { onlyFirst: 'storage', note: SECOND_NOTES.storage, restart: false });
  assert.deepEqual({ saved: s.saved, note: s.note }, { saved: false, note: AI_NOTES.quota });
  assert.ok(s.session, 'the first model stays started');
  // Later photos download nothing and start nothing.
  const calls = w.calls.length;
  const created = ort.created.length;
  for (let i = 0; i < 2; i++) assert.equal((await photo()).onlyFirst, 'storage');
  assert.deepEqual({ calls: w.calls.length, created: ort.created.length }, { calls, created });
});

test('memory errors include bad_alloc, a maximum memory size and aborts; an abort while both start fails the check cleanly', async () => {
  for (const m of ['std::bad_alloc', 'RangeError: WebAssembly.Memory.grow(): Maximum memory size exceeded', 'Aborted(). Build with -sASSERTIONS for more info.']) assert.ok(isOutOfMemory(new Error(m)), m);
  const ort = fakeOrt({ failOn: (b) => b.length === 6, failWith: 'Aborted(OOM)' });
  const s = setup({ caches: undefined, tight: false, ort, importRuntime: async () => ort });
  await assert.rejects(s.run(), (err) => err.code === 'memory' && err.onlyFirst === 'memory');
});

test('scoreBoth hands the first result over just before the second model starts', async () => {
  const { s } = shared();
  const got = [];
  await scoreBoth(s, views(), crop(), () => {}, () => {}, (r) => got.push(r.score));
  assert.deepEqual(got, [3]);
});

/** A fake worker that answers each request with `script(m, w)`. */
function fakeWorkers(script) {
  const made = [];
  globalThis.Worker = class {
    constructor() { this.posted = []; this.ended = false; made.push(this); }
    postMessage(m) { this.posted.push(m); queueMicrotask(() => script(m, this)); }
    terminate() { this.ended = true; }
  };
  return made;
}

function fakeSession(start = {}) {
  const map = new Map(Object.entries(start));
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
}

async function withPage(store, fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'Worker');
  const saved = globalThis.Worker;
  const hadStore = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { value: store, configurable: true });
  try {
    // A fresh copy of the page side, as after a reload.
    const det = await import(`../src/detector.js?page=${Math.random()}`);
    await fn(det);
  } finally {
    if (hadStore) Object.defineProperty(globalThis, 'sessionStorage', hadStore);
    else delete globalThis.sessionStorage;
    if (had) globalThis.Worker = saved;
    else delete globalThis.Worker;
  }
}

const FIRST = { score: 3, threshold: 1, flagged: true, logit: 3, cached: true, saved: true, note: '', timings: { load: 1, infer: 2 } };

test('a worker that dies while the second model runs gives the first result alone, and the next run skips the second', async () => {
  const store = fakeSession();
  await withPage(store, async (det) => {
    const made = fakeWorkers((m, w) => {
      if (made.length === 1) {
        w.onmessage({ data: { id: m.id, type: 'progress', stage: 'infer', loaded: 5, total: 6, second: true, first: FIRST } });
        assert.equal(store.getItem('photo-physics-ai-second'), '1', 'flagged before the second starts');
        w.onerror({ message: 'Script error.' });
      } else w.onmessage({ data: { id: m.id, type: 'result', ...FIRST, onlyFirst: 'memory' } });
    });
    const r = await det.runAiSignal(new Blob([]));
    assert.deepEqual({ score: r.score, threshold: r.threshold, onlyFirst: r.onlyFirst, note: r.note }, { score: 3, threshold: 1, onlyFirst: 'memory', note: SECOND_NOTES.memory });
    assert.equal(made[0].ended, true);
    await det.runAiSignal(new Blob([]));
    assert.equal(made[1].posted[0].skip, 'memory');
  });
  // The tab reloads (iOS ended it): the flag is still there, so the auto-run runs the first model alone.
  await withPage(store, async (det) => {
    const made = fakeWorkers((m, w) => w.onmessage({ data: { id: m.id, type: 'result', ...FIRST, onlyFirst: 'memory', note: SECOND_NOTES.memory } }));
    const r = await det.runAiSignal(new Blob([]));
    assert.equal(made[0].posted[0].skip, 'memory');
    assert.equal(r.note, SECOND_NOTES.memory);
  });
});

test('a result from both models clears the flag; a worker that dies before the second starts is an error as before', async () => {
  const store = fakeSession();
  await withPage(store, async (det) => {
    fakeWorkers((m, w) => {
      w.onmessage({ data: { id: m.id, type: 'progress', stage: 'infer', loaded: 5, total: 6, second: true, first: FIRST } });
      w.onmessage({ data: { id: m.id, type: 'result', score: 4, threshold: 2, flagged: true, parts: { first: 3, second: 5 }, restart: true } });
    });
    const r = await det.runAiSignal(new Blob([]));
    assert.equal(r.score, 4);
    assert.equal(store.getItem('photo-physics-ai-second'), null);
  });
  await withPage(store, async (det) => {
    fakeWorkers((m, w) => w.onerror({ message: 'Script error.' }));
    await assert.rejects(det.runAiSignal(new Blob([])), (err) => err.code === 'failed');
    assert.equal(store.getItem('photo-physics-ai-second'), null);
  });
});
