// Opt-in end-to-end check of the AI check's worker side with the real
// onnxruntime-web module and wasm, the real model and probe files, and real
// photos whose research scores are known. Skipped unless AI_E2E=1:
//
//   nice -n 15 env AI_E2E=1 node --test --test-concurrency=1 test/e2e-real.test.js
//
// Each scenario runs in a child process of its own (this same file, with
// AI_E2E_CHILD set), so its peak memory is its own. The child stands in for
// the browser's module worker: src/detector.js is imported with a
// WorkerGlobalScope shim, so it installs its real message handler, and the
// handler is driven with the same message the page sends ({id, blob, base,
// skip, tight}, blob = the photo file). Shimmed browser pieces:
//  - fetch: serves the repo's files from disk at their real sizes, in 1 MiB
//    chunks, under https://photo-physics.localhost/, optionally damaging one;
//  - caches: an in-memory CacheStorage (open, has, match, put, delete, keys)
//    with an optional quota, past which put() rejects as browsers do;
//  - Blob and URL.createObjectURL: a blob: URL becomes a temporary .mjs file
//    (removed on revoke), so the checked-bytes imports of the runtime and of
//    src/siglip.js run for real; the runtime is imported through a thin
//    wrapper that counts live sessions (and can make the second one fail);
//  - createImageBitmap and OffscreenCanvas: the photo is decoded by Pillow
//    (research/venv, as in the research scoring) to RGBA, and drawn over the
//    white fill at native size with source-over, as pixels() asks.
//
// Expected scores: research/r9x_rescore_onnx.json test_vectors (int8w fused
// score, the shipped second model) and research/r9_final.json (the first
// model's own score, r4). The research folder is found next to the repo's
// parent folder, or at $PHOTO_SETS/research, or at $AI_E2E_RESEARCH.
// Temporary files go under $AI_E2E_TMP (default: the system temp folder).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const BASE = 'https://photo-physics.localhost/';
const RESEARCH = process.env.AI_E2E_RESEARCH
  || (process.env.PHOTO_SETS ? join(process.env.PHOTO_SETS, 'research') : resolve(ROOT, '../../research'));
// Two AI images and two photos from evalset2 (q90 natives, no EXIF rotation):
// 1920 × 1080 and 1920 × 1440 take the Lanczos step, 1024 × 768 does not,
// 1280 × 1920 is portrait.
const IMAGES = ['ai-e4bdfe087a', 'ai-49da5a04b1', 'real-e1e0051a8e', 'real-e7d03aecf6'];
const SECOND_PART_A = 'models/siglip2-b16-probe/model.onnx.part-a';
const SECOND_PART_B = 'models/siglip2-b16-probe/model.onnx.part-b';
const TOL = 0.02;


// ---------------------------------------------------------------- parent

function defineTest() {
  test('AI check end to end with the real runtime, models and photos (AI_E2E=1)', { skip: process.env.AI_E2E !== '1', timeout: 40 * 60e3 }, async (t) => {
    const { MODEL, SECOND, AI_NOTES, SECOND_NOTES, CACHE_NAME } = await import('../src/detector.js');
    assert.ok(existsSync(join(RESEARCH, 'r9_final.json')), `research folder not found at ${RESEARCH} (set AI_E2E_RESEARCH)`);
    const r9 = JSON.parse(readFileSync(join(RESEARCH, 'r9_final.json'), 'utf8'));
    const rx = JSON.parse(readFileSync(join(RESEARCH, 'r9x_rescore_onnx.json'), 'utf8'));
    const fusedThr = JSON.parse(readFileSync(join(ROOT, SECOND.probe.path), 'utf8')).threshold;
    const firstThr = JSON.parse(readFileSync(join(ROOT, MODEL.probe.path), 'utf8')).threshold;
    assert.equal(fusedThr, rx.threshold, 'the shipped threshold is the research one');
    const want = {};
    for (const name of IMAGES) {
      const v = rx.test_vectors.find((x) => x.image === `evalset2/q90/${name}-native.jpg`);
      assert.ok(v, `${name} has a research test vector`);
      const r4 = r9.evalset2.r4.scores[name];
      assert.ok(Number.isFinite(r4), `${name} has a research first-model score`);
      want[name] = { fused: v.int8w.score, r4, file: join(RESEARCH, 'evalset2', 'q90', `${name}-native.jpg`) };
    }

    const tmp = mkdtempSync(join(process.env.AI_E2E_TMP || tmpdir(), 'pp-e2e-'));
    t.after(() => rmSync(tmp, { recursive: true, force: true }));
    // Decode once with Pillow, as the research scoring did.
    const py = join(RESEARCH, 'venv', 'bin', 'python');
    const args = ['-I', '-c', [
      'import sys', 'from PIL import Image',
      'for s, d in zip(sys.argv[1::2], sys.argv[2::2]):',
      '    im = Image.open(s); im.load(); im = im.convert("RGBA")',
      '    open(d, "wb").write(im.tobytes()); print(im.width, im.height)',
    ].join('\n')];
    for (const name of IMAGES) args.push(want[name].file, join(tmp, `${name}.rgba`));
    const sizes = execFileSync(py, args, { encoding: 'utf8' }).trim().split('\n').map((l) => l.split(' ').map(Number));
    const images = IMAGES.map((name, i) => ({ name, file: want[name].file, rgba: join(tmp, `${name}.rgba`), w: sizes[i][0], h: sizes[i][1] }));

    const run = (name, cfg) => runChild({ name, tmp, images, ...cfg });
    const fusedOk = (step, name) => {
      const r = step.msg;
      assert.equal(r.type, 'result', `${name}: ${JSON.stringify(r)}`);
      assert.ok(r.parts, `${name}: both models ran`);
      assert.equal(r.onlyFirst, undefined, name);
      assert.equal(r.threshold, fusedThr, name);
      assert.ok(Math.abs(r.score - want[name].fused) <= TOL, `${name}: fused ${r.score} vs research int8w ${want[name].fused}`);
      assert.equal(r.flagged, want[name].fused >= fusedThr, `${name}: hit/clean`);
      assert.equal(r.flagged, name.startsWith('ai-'), `${name}: the research decision is the right one for this image`);
      assert.ok(Math.abs(r.parts.first - want[name].r4) <= TOL, `${name}: first model ${r.parts.first} vs research ${want[name].r4}`);
      assert.ok(step.sawSecond, `${name}: the page heard the second model start`);
    };
    const firstOk = (step, name, why) => {
      const r = step.msg;
      assert.equal(r.type, 'result', `${name}: ${JSON.stringify(r)}`);
      assert.equal(r.onlyFirst, why, name);
      assert.equal(r.parts, undefined, name);
      assert.equal(r.threshold, firstThr, `${name}: judged by the first model's own threshold`);
      assert.ok(Math.abs(r.score - want[name].r4) <= TOL, `${name}: first model ${r.score} vs research ${want[name].r4}`);
      assert.equal(r.flagged, want[name].r4 >= firstThr, `${name}: hit/clean`);
      assert.ok(r.note.includes(SECOND_NOTES[why]), `${name}: says only the first ran`);
    };
    const report = {};
    const summary = (label, c) => {
      report[label] = {
        peakRssMB: Math.round((c.maxRssKB * 1024) / 1e6),
        steps: c.steps.map((s) => ({
          image: s.image, score: +s.msg.score?.toFixed(4), first: s.msg.parts && +s.msg.parts.first.toFixed(4), second: s.msg.parts && +s.msg.parts.second.toFixed(4),
          research: want[s.image][s.msg.parts ? 'fused' : 'r4'], flagged: s.msg.flagged, onlyFirst: s.msg.onlyFirst,
          load: Math.round(s.msg.timings?.load ?? 0), infer: Math.round(s.msg.timings?.infer ?? 0), wall: Math.round(s.wall),
          peakRssMB: Math.round(s.peakRss / 1e6), wasmMB: Math.round(s.wasm / 1e6), rssAfterMB: Math.round(s.rss / 1e6), liveSessions: s.maxLive,
        })),
        sessions: c.ort.log.join(', '),
      };
      t.diagnostic(`${label}: ${JSON.stringify(report[label])}`);
    };
    const modelFetches = (c) => c.fetched.filter((f) => f.rel.startsWith('models/') && f.rel.includes('.onnx.'));

    // Both models kept between photos (a laptop), then a later visit in a fresh worker.
    const kept = await run('kept', {
      steps: [...IMAGES.map((image) => ({ image, tight: false })), { image: IMAGES[0], tight: false, worker: 'new' }],
    });
    summary('kept', kept);
    await t.test('both kept: both models load through the real path and match the research scores', () => {
      for (const s of kept.steps.slice(0, 4)) fusedOk(s, s.image);
      assert.equal(kept.steps[0].msg.cached, false);
      assert.equal(kept.steps[0].msg.saved, true);
      assert.equal(kept.steps[0].msg.note, '');
      for (const s of kept.steps.slice(1, 4)) assert.equal(s.msg.cached, true);
      // The runtime and src/siglip.js were imported from their checked bytes through blob: URLs.
      assert.deepEqual(kept.blobImports.slice(0, 2).map((b) => b.bytes).sort((a, b) => a - b), [SECOND.code.bytes, 76975].sort((a, b) => a - b));
      assert.ok(kept.blobImports.every((b) => b.revoked));
      assert.equal(kept.steps[3].maxLive, 2, 'both sessions stay started');
      assert.deepEqual(kept.ort.log.slice(0, 2), ['create first', 'create second']);
      assert.equal(kept.cacheHasChecked, true);
    });
    await t.test('both kept: a later visit loads everything from the cache', () => {
      const s = kept.steps[4];
      fusedOk(s, s.image);
      assert.equal(s.msg.cached, true);
      assert.equal(s.msg.score, kept.steps[0].msg.score);
      assert.equal(modelFetches(kept).filter((f) => f.step === 4).length, 0, 'no model part downloaded again');
      assert.equal(kept.fetched.filter((f) => f.step === 4 && f.rel.endsWith('.wasm')).length, 0);
    });

    // Short of memory: each model released before the other starts, read back from the cache.
    const tight = await run('tight', { steps: IMAGES.map((image) => ({ image, tight: true })) });
    summary('tight', tight);
    await t.test('memoryTight: release and reopen from the cache gives the both-kept scores', () => {
      for (const [i, s] of tight.steps.entries()) {
        fusedOk(s, s.image);
        assert.ok(Math.abs(s.msg.score - kept.steps[i].msg.score) < 1e-6, `${s.image}: ${s.msg.score} vs ${kept.steps[i].msg.score}`);
        assert.ok(Math.abs(s.msg.parts.second - kept.steps[i].msg.parts.second) < 1e-6, s.image);
      }
      assert.equal(tight.steps[3].maxLive, 1, 'never two sessions at once');
      assert.equal(modelFetches(tight).filter((f) => f.step > 0).length, 0, 'later photos read the models from the cache');
      // Photo 2 on: the first model is read back from the cache and started, then the second.
      for (const s of tight.steps.slice(1)) {
        assert.equal(s.prepares, 2, `${s.image}: both models started again`);
        assert.ok(s.cachedModelBytes >= MODEL.bytes + SECOND.bytes, `${s.image}: both read back from the cache`);
      }
      assert.equal(tight.ort.live, 0, 'nothing left started after a photo');
    });

    // The second model's file damaged: the first runs alone, by its own threshold.
    const size = await run('second-size', { corrupt: { [SECOND_PART_B]: 'size' }, steps: [{ image: IMAGES[0], tight: false }, { image: IMAGES[2], tight: false }] });
    summary('second-size', size);
    await t.test('second model of the wrong size: the first model alone', () => {
      for (const s of size.steps) firstOk(s, s.image, 'runtime');
      assert.equal(size.steps[0].msg.restart, false);
      assert.ok(!size.ort.log.some((l) => l.includes('second')), 'the second never started');
      assert.equal(size.cacheHasChecked, false, 'an unchecked release is not recorded as checked');
    });
    const sha = await run('second-sha', { corrupt: { [SECOND_PART_A]: 'sha' }, steps: [{ image: IMAGES[0], tight: false }, { image: IMAGES[2], tight: false }] });
    summary('second-sha', sha);
    await t.test('second model with the wrong SHA-256: the first model alone', () => {
      for (const s of sha.steps) firstOk(s, s.image, 'runtime');
      assert.ok(!sha.ort.log.some((l) => l.includes('second')));
      assert.equal(sha.cacheKeys.some((k) => k.includes('siglip2-b16-probe/model')), false, 'the damaged parts are not kept');
    });

    // The second model's session cannot be created: the first alone, and the page starts a fresh worker without it.
    const thrown = await run('second-throws', { throwSecond: true, steps: [{ image: IMAGES[0], tight: false }, { image: IMAGES[2], tight: false, worker: 'new', skip: 'runtime' }] });
    summary('second-throws', thrown);
    await t.test('second model session creation throws: the first model alone', () => {
      firstOk(thrown.steps[0], IMAGES[0], 'runtime');
      assert.equal(thrown.steps[0].msg.restart, true, 'the page is told to start a fresh worker');
      assert.ok(thrown.steps[0].sawSecond);
      firstOk(thrown.steps[1], IMAGES[2], 'runtime');
      assert.equal(thrown.steps[1].msg.cached, true);
      assert.deepEqual(thrown.ort.log.filter((l) => l.includes('second')), ['throw second'], 'the fresh worker never tries it');
    });

    // Storage refuses part of the download.
    const quotaKept = await run('quota-kept', { quota: 20e6, steps: [{ image: IMAGES[0], tight: false }, { image: IMAGES[2], tight: false }] });
    summary('quota-kept', quotaKept);
    await t.test('quota, both kept: both models stay started and still score', () => {
      for (const s of quotaKept.steps) {
        fusedOk(s, s.image);
        assert.equal(s.msg.saved, false);
        assert.ok(s.msg.note.includes(AI_NOTES.quota));
      }
      assert.deepEqual(quotaKept.ort.log.slice(0, 2), ['create first', 'create second'], 'both started at load');
      assert.equal(quotaKept.cacheNames.includes(CACHE_NAME), false, 'what did fit is freed');
    });
    const quotaTight = await run('quota-tight', { quota: 20e6, steps: [{ image: IMAGES[0], tight: true }] });
    summary('quota-tight', quotaTight);
    await t.test('quota, short of memory: the first model alone (storage), with a result', () => {
      firstOk(quotaTight.steps[0], IMAGES[0], 'storage');
      assert.ok(quotaTight.steps[0].msg.note.includes(AI_NOTES.quota));
      assert.equal(quotaTight.steps[0].maxLive, 1);
    });
    // Room for the runtime and the second model, not the first.
    const room = 14848852 + 37309 + 49889 + SECOND.bytes + 1000;
    const quotaLate = await run('quota-late', { quota: room, steps: [{ image: IMAGES[1], tight: true }] });
    summary('quota-late', quotaLate);
    await t.test('quota after the second model was kept: the first model alone (storage)', () => {
      firstOk(quotaLate.steps[0], IMAGES[1], 'storage');
      assert.ok(quotaLate.steps[0].msg.note.includes(AI_NOTES.quota));
      assert.equal(quotaLate.cacheNames.includes(CACHE_NAME), false);
    });

    t.diagnostic(`summary ${JSON.stringify(report)}`);
  });
}

function runChild(cfg) {
  return new Promise((done, fail) => {
    const env = { ...process.env, AI_E2E_CHILD: JSON.stringify(cfg) };
    delete env.NODE_TEST_CONTEXT;
    const cp = fork(SELF, [], { env, execArgv: ['--expose-gc'], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let out = null;
    let err = '';
    cp.stderr.on('data', (d) => { err += d; });
    cp.stdout.on('data', () => {});
    cp.on('message', (m) => { out = m; });
    cp.on('exit', (code) => {
      if (out && !out.error) done(out);
      else fail(new Error(`scenario ${cfg.name} failed (exit ${code}): ${out?.error || ''}\n${err.slice(-4000)}`));
    });
  });
}

// ---------------------------------------------------------------- child (the "worker")

async function child(cfg) {
  try {
    process.send(await runScenario(cfg));
  } catch (err) {
    process.send({ error: err?.stack || String(err) });
  }
  process.disconnect();
}

/** A body that arrives in 1 MiB chunks, each its own copy, as from the network. */
function streamOf(bytes) {
  let o = 0;
  return new ReadableStream({
    pull(c) {
      if (o >= bytes.length) { c.close(); return; }
      const n = Math.min(1 << 20, bytes.length - o);
      c.enqueue(new Uint8Array(bytes.subarray(o, o + n)));
      o += n;
    },
  });
}

class MemCache {
  constructor(storage) { this.storage = storage; this.map = new Map(); }
  key(r) { return typeof r === 'string' ? new URL(r).href : r.url; }
  async match(r) {
    const e = this.map.get(this.key(r));
    return e ? new Response(streamOf(e.bytes), { headers: e.headers }) : undefined;
  }
  async put(r, res) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    const k = this.key(r);
    const before = this.map.get(k)?.bytes.length || 0;
    if (this.storage.used() - before + bytes.length > this.storage.quota) {
      this.storage.refused++;
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    this.map.set(k, { bytes, headers: [...res.headers] });
  }
  async delete(r) { return this.map.delete(this.key(r)); }
  async keys() { return [...this.map.keys()].map((u) => new Request(u)); }
}

class MemCacheStorage {
  constructor(quota = Infinity) { this.quota = quota; this.byName = new Map(); this.refused = 0; }
  used() { let n = 0; for (const c of this.byName.values()) for (const e of c.map.values()) n += e.bytes.length; return n; }
  async open(name) {
    if (!this.byName.has(name)) this.byName.set(name, new MemCache(this));
    return this.byName.get(name);
  }
  async has(name) { return this.byName.has(name); }
  async delete(name) { return this.byName.delete(name); }
  async keys() { return [...this.byName.keys()]; }
  async match(r) {
    for (const c of this.byName.values()) {
      const m = await c.match(r);
      if (m) return m;
    }
    return undefined;
  }
}

async function runScenario(cfg) {
  const { MODEL, SECOND, RUNTIME, CACHE_NAME } = await import('../src/detector.js');
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  let step = -1;
  const fetched = [];
  const blobImports = [];
  const storage = new MemCacheStorage(cfg.quota ?? Infinity);

  // The worker's global scope.
  globalThis.self = globalThis;
  globalThis.WorkerGlobalScope = class WorkerGlobalScope { static [Symbol.hasInstance](o) { return o === globalThis; } };
  globalThis.caches = storage;
  globalThis.fetch = async (u) => {
    const url = new URL(typeof u === 'string' ? u : u.url);
    if (!url.href.startsWith(BASE)) throw new TypeError('Failed to fetch');
    const rel = decodeURIComponent(url.pathname.slice(1));
    const file = resolve(ROOT, rel);
    if (!file.startsWith(ROOT) || !existsSync(file) || !statSync(file).isFile()) return new Response('Not found', { status: 404 });
    let bytes = readFileSync(file);
    const damage = cfg.corrupt?.[rel];
    if (damage === 'size') bytes = bytes.subarray(0, bytes.length - 1);
    if (damage === 'sha') { bytes = Buffer.from(bytes); bytes[bytes.length >> 1] ^= 0xff; }
    fetched.push({ rel, bytes: bytes.length, step });
    return new Response(streamOf(bytes), { status: 200, headers: { 'content-length': String(bytes.length) } });
  };

  // Sessions of the real runtime, counted by a thin wrapper module around it.
  const T = { live: 0, maxLive: 0, log: [], firstBytes: MODEL.bytes, secondBytes: SECOND.bytes, throwSecond: !!cfg.throwSecond };
  globalThis.__e2eOrt = T;
  const NodeBlob = globalThis.Blob;
  globalThis.Blob = class Blob extends NodeBlob {
    constructor(parts = [], opts) { super(parts, opts); this.e2eParts = parts; }
  };
  let nBlob = 0;
  const files = new Map();
  URL.createObjectURL = (blob) => {
    const bytes = Buffer.concat(blob.e2eParts.map((p) => (typeof p === 'string' ? Buffer.from(p) : Buffer.from(p.buffer, p.byteOffset, p.byteLength))));
    const n = ++nBlob;
    const f = join(cfg.tmp, `${cfg.name}-blob-${n}.mjs`);
    writeFileSync(f, bytes);
    let entry = f;
    const made = [f];
    if (bytes.length === RUNTIME.moduleBytes) {
      entry = join(cfg.tmp, `${cfg.name}-blob-${n}-wrap.mjs`);
      made.push(entry);
      writeFileSync(entry, [
        `import * as o from './${cfg.name}-blob-${n}.mjs';`,
        'const T = globalThis.__e2eOrt;',
        'const S = o.InferenceSession;',
        'const create = S.create.bind(S);',
        'S.create = async (buf, opts) => {',
        "  const which = buf.byteLength === T.firstBytes ? 'first' : buf.byteLength === T.secondBytes ? 'second' : 'other';",
        "  if (which === 'second' && T.throwSecond) { T.log.push('throw second'); throw new Error(\"Can't create a session. ERROR_CODE: 1, ERROR_MESSAGE: e2e: refused\"); }",
        '  const s = await create(buf, opts);',
        '  T.live++; T.maxLive = Math.max(T.maxLive, T.live); T.log.push(`create ${which}`);',
        '  const release = s.release.bind(s); let gone = false;',
        '  s.release = async () => { if (!gone) { gone = true; T.live--; T.log.push(`release ${which}`); } return release(); };',
        '  return s;',
        '};',
        `export * from './${cfg.name}-blob-${n}.mjs';`,
      ].join('\n'));
    }
    const href = `${pathToFileURL(entry).href}`;
    files.set(href, made);
    blobImports.push({ href, bytes: bytes.length, sha: sha(bytes), revoked: false });
    return href;
  };
  URL.revokeObjectURL = (href) => {
    for (const f of files.get(href) || []) rmSync(f, { force: true });
    files.delete(href);
    const b = blobImports.find((x) => x.href === href);
    if (b) b.revoked = true;
  };

  // The photo: decoded by Pillow (the parent did it), looked up by the file's hash.
  const decoded = new Map();
  for (const im of cfg.images) decoded.set(sha(readFileSync(im.file)), im);
  globalThis.createImageBitmap = async (blob, opts) => {
    assert.equal(opts?.colorSpaceConversion, 'none');
    assert.equal(opts?.premultiplyAlpha, 'none');
    const im = decoded.get(sha(Buffer.from(await blob.arrayBuffer())));
    if (!im) throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
    return { width: im.w, height: im.h, data: readFileSync(im.rgba), close() { this.data = null; } };
  };
  globalThis.OffscreenCanvas = class OffscreenCanvas {
    constructor(w, h) { this.width = w; this.height = h; this.px = new Uint8ClampedArray(w * h * 4); }
    getContext(kind) {
      if (kind !== '2d') return null;
      const cv = this;
      return {
        fillStyle: '#000000',
        imageSmoothingQuality: 'low',
        fillRect(x, y, w, h) {
          assert.equal(this.fillStyle, '#ffffff');
          assert.deepEqual([x, y, w, h], [0, 0, cv.width, cv.height]);
          cv.px.fill(255);
        },
        drawImage(bmp, x, y, w, h) {
          if (x || y || w !== bmp.width || h !== bmp.height || w !== cv.width || h !== cv.height) throw new Error('e2e shim: only native-size drawing');
          const s = bmp.data;
          const d = cv.px;
          for (let i = 0; i < s.length; i += 4) {
            const a = s[i + 3];
            for (let c = 0; c < 3; c++) d[i + c] = Math.round((s[i + c] * a + d[i + c] * (255 - a)) / 255);
            d[i + 3] = 255;
          }
        },
        getImageData(x, y, w, h) {
          assert.deepEqual([x, y, w, h], [0, 0, cv.width, cv.height]);
          return { width: w, height: h, data: new Uint8ClampedArray(cv.px) };
        },
      };
    }
  };

  // The runtime's wasm memory, to see how far it grows (it never shrinks).
  let mems = [];
  const wasmBytes = () => mems.reduce((n, m) => n + m.buffer.byteLength, 0);
  const NativeMemory = WebAssembly.Memory;
  WebAssembly.Memory = function Memory(d) { const m = new NativeMemory(d); mems.push(m); return m; };
  WebAssembly.Memory.prototype = NativeMemory.prototype;
  for (const k of ['instantiate', 'instantiateStreaming']) {
    const f = WebAssembly[k];
    WebAssembly[k] = async (...a) => {
      const r = await f.apply(WebAssembly, a);
      for (const v of Object.values((r.instance || r).exports || {})) if (v instanceof NativeMemory && !mems.includes(v)) mems.push(v);
      return r;
    };
  }

  // The worker: src/detector.js evaluated afresh, as in a new module worker.
  let waiting = null;
  globalThis.postMessage = (m) => waiting?.(m);
  let nWorker = 0;
  let onmessage = null;
  const newWorker = async () => {
    delete globalThis.aiSignalStarted;
    globalThis.onmessage = null;
    await import(`../src/detector.js?e2e-worker=${cfg.name}-${++nWorker}`);
    assert.equal(typeof globalThis.onmessage, 'function', 'the worker installed its message handler');
    onmessage = globalThis.onmessage;
    // The page ends a worker before it starts the next one, which frees its sessions.
    T.live = 0;
    T.maxLive = 0;
    mems = [];
  };

  const steps = [];
  let id = 0;
  for (const [i, s] of cfg.steps.entries()) {
    step = i;
    if (!onmessage || s.worker === 'new') await newWorker();
    const im = cfg.images.find((x) => x.name === s.image);
    const blob = new Blob([readFileSync(im.file)], { type: 'image/jpeg' });
    const msgId = ++id;
    const rec = { image: s.image, sawSecond: false, prepares: 0, cachedModelBytes: 0, progress: 0, peakRss: process.memoryUsage().rss, wasm: 0 };
    let lastModel = { loaded: 0, cached: false };
    globalThis.gc?.();
    const t0 = performance.now();
    const msg = await new Promise((done) => {
      waiting = (m) => {
        if (m.id !== msgId) return;
        if (m.type === 'progress') {
          rec.progress++;
          rec.peakRss = Math.max(rec.peakRss, process.memoryUsage().rss);
          rec.wasm = Math.max(rec.wasm, wasmBytes());
          if (m.second) rec.sawSecond = true;
          if (m.stage === 'prepare') rec.prepares++;
          if (m.stage === 'model') {
            // A new file starts when loaded drops; count what came from the cache.
            if (m.loaded < lastModel.loaded && lastModel.cached) rec.cachedModelBytes += lastModel.loaded;
            lastModel = m;
          }
          if (m.stage !== 'model' && lastModel.loaded) {
            if (lastModel.cached) rec.cachedModelBytes += lastModel.loaded;
            lastModel = { loaded: 0, cached: false };
          }
          return;
        }
        done(m);
      };
      onmessage({ data: { id: msgId, blob, base: BASE, skip: s.skip || '', tight: s.tight } });
    });
    waiting = null;
    rec.wall = performance.now() - t0;
    rec.peakRss = Math.max(rec.peakRss, process.memoryUsage().rss);
    rec.wasm = Math.max(rec.wasm, wasmBytes());
    globalThis.gc?.();
    rec.rss = process.memoryUsage().rss;
    rec.maxLive = T.maxLive;
    rec.msg = msg;
    steps.push(rec);
  }
  const cache = storage.byName.get(CACHE_NAME);
  const cacheKeys = cache ? [...cache.map.keys()] : [];
  return {
    steps,
    fetched,
    blobImports,
    ort: T,
    cacheNames: [...storage.byName.keys()],
    cacheKeys,
    cacheHasChecked: cacheKeys.includes(new URL('models/checked', BASE).href),
    quotaRefusals: storage.refused,
    maxRssKB: process.resourceUsage().maxRSS,
  };
}

// Last, so the classes above are initialised before a child uses them.
if (process.env.AI_E2E_CHILD) await child(JSON.parse(process.env.AI_E2E_CHILD));
else defineTest();
