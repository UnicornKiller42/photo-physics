// The probe AI check: Pillow LANCZOS parity, the centre and tile views, the
// feature order, the probe's score on its own test vectors, the model files
// and the cache bump. Fixtures: scripts/pil-lanczos-fixture.py and
// scripts/probe-weights.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  resizeRGB, resizeCropRGB, LANCZOS, BILINEAR, longSize, cropBox, centreRGB, tileBoxes, tilesRGB, views, toTensor,
  viewBlock, features, parseProbe, probeScore, scoreViews, FEATURE_ORDER, FEATURE_DIM, VIEW_DIM, MODEL, CROP,
  CACHE_NAME, OLD_CACHES, loadSession, modelCached,
} from '../src/detector.js';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root));
const lz = JSON.parse(read('test/fixtures/pil-lanczos-rgb.json'));
const vectors = JSON.parse(read('test/fixtures/probe-vectors.json'));
const probeText = read(MODEL.probe.path).toString('utf8');
const probe = parseProbe(probeText);
const sha = (b) => createHash('sha256').update(b).digest('hex');

/** The same integer image as synth() in scripts/pil-lanczos-fixture.py, as RGBA. */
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

const f32 = (b64) => {
  const b = Buffer.from(b64, 'base64');
  return Float64Array.from({ length: b.length / 4 }, (_, i) => b.readFloatLE(i * 4));
};

test('LANCZOS matches Pillow byte for byte: down, strong down, one axis, up, from RGB and RGBA', () => {
  const rgb = Uint8Array.from(lz.rgb);
  const rgba = new Uint8Array(lz.w * lz.h * 4);
  for (let i = 0; i < lz.w * lz.h; i++) rgba.set([rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], 255], i * 4);
  for (const c of lz.cases) {
    assert.deepEqual([...resizeRGB(rgb, lz.w, lz.h, c.ow, c.oh, 3, LANCZOS)], c.out, `${lz.w}x${lz.h} -> ${c.ow}x${c.oh} (RGB)`);
    assert.deepEqual([...resizeRGB(rgba, lz.w, lz.h, c.ow, c.oh, 4, LANCZOS)], c.out, `${lz.w}x${lz.h} -> ${c.ow}x${c.oh} (RGBA)`);
  }
});

test('the Lanczos kernel: support 3, sinc(x)·sinc(x/3), zero outside [-3, 3)', () => {
  assert.equal(LANCZOS.support, 3);
  assert.equal(LANCZOS.k(0), 1);
  assert.equal(LANCZOS.k(3), 0);
  assert.ok(LANCZOS.k(-3) === 0 || Math.abs(LANCZOS.k(-3)) < 1e-15);
  assert.ok(Math.abs(LANCZOS.k(1.5) - (Math.sin(1.5 * Math.PI) / (1.5 * Math.PI)) * (Math.sin(0.5 * Math.PI) / (0.5 * Math.PI))) < 1e-15);
  assert.equal(BILINEAR.support, 1);
});

test('the 1024 step: long side 1024 with round-half-even, never upscaled', () => {
  assert.deepEqual(longSize(1920, 1440), { w: 1024, h: 768 });
  assert.deepEqual(longSize(1024, 1536), { w: 683, h: 1024 });
  assert.deepEqual(longSize(1100, 700), { w: 1024, h: 652 });
  assert.deepEqual(longSize(4032, 3024), { w: 1024, h: 768 });
  assert.deepEqual(longSize(1024, 700), { w: 1024, h: 700 });
  assert.deepEqual(longSize(300, 500), { w: 300, h: 500 });
  // PREPROCESS.md's example: 1920x1440 -> 1024x768 -> 587x440, crop at (101, 28).
  assert.deepEqual(cropBox(1024, 768), { ow: 587, oh: 440, l: 101, t: 28, size: 384 });
});

test('the whole pixel chain matches Pillow on synthetic images (Lanczos + bilinear centre, native and upscaled tiles)', () => {
  for (const c of lz.chains) {
    const img = synth(c.w, c.h);
    if (c.lanczos) {
      const L = longSize(c.w, c.h);
      assert.deepEqual([L.w, L.h], [c.lanczos.w, c.lanczos.h]);
      assert.equal(sha(resizeRGB(img, c.w, c.h, L.w, L.h, 4, LANCZOS)), c.lanczos.sha256, `${c.w}x${c.h} Lanczos`);
    }
    assert.equal(sha(centreRGB(img, c.w, c.h)), c.centre, `${c.w}x${c.h} centre`);
    assert.deepEqual(tilesRGB(img, c.w, c.h).map(sha), c.tiles, `${c.w}x${c.h} tiles`);
    const v = views(img, c.w, c.h);
    assert.equal(v.length, 5);
    assert.deepEqual(v.map(sha), [c.centre, ...c.tiles]);
  }
});

test('tile geometry: four 384 corners row-major at native size, short sides under 384 scaled up first', () => {
  assert.deepEqual(tileBoxes(1920, 1440), { w: 1920, h: 1440, boxes: [[0, 0], [1536, 0], [0, 1056], [1536, 1056]] });
  assert.deepEqual(tileBoxes(1024, 1536).boxes, [[0, 0], [640, 0], [0, 1152], [640, 1152]]);
  // A side of exactly 384: the tiles coincide along it.
  assert.deepEqual(tileBoxes(384, 600).boxes, [[0, 0], [0, 0], [0, 216], [0, 216]]);
  // 300x500: s = 384/300, 500*1.28 = 640.
  assert.deepEqual(tileBoxes(300, 500), { w: 384, h: 640, boxes: [[0, 0], [0, 0], [0, 256], [0, 256]] });
  // Never below 384 on either side: 383x384 stays at least 384 wide after rounding.
  assert.deepEqual([tileBoxes(200, 200).w, tileBoxes(200, 200).h], [384, 384]);
  const odd = tileBoxes(383, 1000);
  assert.ok(odd.w >= 384 && odd.h >= 384);
});

test('toTensor normalises 384x384 RGB into NCHW with ImageNet mean and std', () => {
  const rgb = new Uint8Array(CROP * CROP * 3);
  for (let i = 0; i < CROP * CROP; i++) rgb.set([255, 0, 128], i * 3);
  const x = toTensor(rgb);
  const plane = CROP * CROP;
  assert.equal(x.length, 3 * plane);
  assert.ok(Math.abs(x[5] - (1 - 0.485) / 0.229) < 1e-6);
  assert.ok(Math.abs(x[plane + 5] - (0 - 0.456) / 0.224) < 1e-6);
  assert.ok(Math.abs(x[2 * plane + 5] - (Math.fround(128 / 255) - 0.406) / 0.225) < 1e-6);
});

test('feature order: centre cls6, cls9, cls12, logit, then the tile mean of the same', () => {
  assert.deepEqual(FEATURE_ORDER, ['centre.cls6', 'centre.cls9', 'centre.cls12', 'centre.logit', 'tilemean.cls6', 'tilemean.cls9', 'tilemean.cls12', 'tilemean.logit']);
  assert.equal(FEATURE_DIM, 2306);
  const view = (base) => viewBlock({
    cls6: Float32Array.from({ length: 384 }, (_, i) => base + i),
    cls9: Float32Array.from({ length: 384 }, (_, i) => base + 1000 + i),
    cls12: Float32Array.from({ length: 384 }, (_, i) => base + 2000 + i),
    logit: base + 5000,
  });
  const x = features(view(0), [view(10), view(20), view(30), view(40)]);
  assert.equal(x.length, 2306);
  assert.deepEqual([x[0], x[383], x[384], x[768], x[1151], x[1152]], [0, 383, 1000, 2000, 2383, 5000]);
  assert.deepEqual([x[VIEW_DIM], x[VIEW_DIM + 384], x[VIEW_DIM + 768], x[2305]], [25, 1025, 2025, 5025]);
});

test('the weights file reproduces the probe test vectors to 1e-4 and carries the threshold', () => {
  assert.ok(Number.isFinite(probe.threshold));
  assert.equal(JSON.parse(probeText).threshold, probe.threshold);
  assert.ok(vectors.vectors.length >= 4);
  for (const v of vectors.vectors) {
    const x = f32(v.features);
    assert.equal(x.length, FEATURE_DIM);
    const s = probeScore(x, probe);
    assert.ok(Math.abs(s - v.score) < 1e-4, `${v.image}: ${s} vs ${v.score}`);
  }
  assert.ok(vectors.vectors.some((v) => v.score >= probe.threshold) && vectors.vectors.some((v) => v.score < probe.threshold));
});

test('scoreViews runs five passes one at a time, frees each, and flags at score >= threshold', async () => {
  const runs = [];
  const disposed = [];
  const ort = { Tensor: class { constructor(type, data, dims) { Object.assign(this, { type, data, dims }); } dispose() { disposed.push('in'); } } };
  const session = {
    inputNames: ['pixel_values'],
    run: async (feeds) => {
      const t = feeds.pixel_values;
      assert.deepEqual(t.dims, [1, 3, 384, 384]);
      runs.push(t.data[0]);
      const k = runs.length;
      const out = (n, v) => ({ data: new Float32Array(n).fill(v), dispose: () => disposed.push('out') });
      return { logits: out(1, k), cls6: out(384, k), cls9: out(384, k * 2), cls12: out(384, k * 3) };
    },
  };
  // A probe that reads the centre logit and the tile-mean logit only.
  const flat = { threshold: 1, intercept: 0, mean: new Float64Array(2306), scale: new Float64Array(2306).fill(1), coef: new Float64Array(2306) };
  flat.coef[1152] = 1; // centre logit = 1
  flat.coef[2305] = 1; // tile-mean logit = (2+3+4+5)/4 = 3.5
  const rgb = Array.from({ length: 5 }, (_, i) => new Uint8Array(384 * 384 * 3).fill(i * 40));
  const seen = [];
  const r = await scoreViews(ort, session, flat, rgb, (k, n) => seen.push(`${k}/${n}`));
  assert.equal(runs.length, 5);
  assert.ok(rgb.every((v) => v === null), 'each view is dropped once it has run');
  assert.deepEqual(seen, ['1/5', '2/5', '3/5', '4/5', '5/5']);
  assert.equal(disposed.filter((d) => d === 'in').length, 5);
  assert.deepEqual({ score: r.score, logit: r.logit, flagged: r.flagged, threshold: r.threshold }, { score: 4.5, logit: 1, flagged: true, threshold: 1 });
  // At exactly the threshold it is flagged; just under, not.
  runs.length = 0;
  const at = await scoreViews(ort, session, { ...flat, threshold: 4.5 }, Array.from({ length: 5 }, () => new Uint8Array(384 * 384 * 3)));
  assert.equal(at.flagged, true);
  runs.length = 0;
  const under = await scoreViews(ort, session, { ...flat, threshold: 4.5000001 }, Array.from({ length: 5 }, () => new Uint8Array(384 * 384 * 3)));
  assert.equal(under.flagged, false);
});

test('the model parts and the weights file match MODEL, under GitHub limits', () => {
  const h = createHash('sha256');
  let total = 0;
  for (const [i, p] of MODEL.parts.entries()) {
    assert.match(p, /^models\/commfor-384-probe\//);
    const buf = read(p);
    assert.ok(buf.length < 95e6);
    assert.equal(buf.length, MODEL.sizes[i]);
    total += buf.length;
    h.update(buf);
  }
  assert.equal(total, MODEL.bytes);
  assert.equal(MODEL.bytes, 87333679);
  assert.equal(h.digest('hex'), MODEL.sha256);
  assert.equal(MODEL.sha256, '8b88e587b84c67ea05bfdc1f422340bf7de10a58ad24336b1cc9256e3c0bbcb6');
  assert.equal(statSync(new URL(MODEL.probe.path, root)).size, MODEL.probe.bytes);
  assert.equal(sha(read(MODEL.probe.path)), MODEL.probe.sha256);
  assert.ok(statSync(new URL('models/commfor-384-probe/LICENSE', root)).size > 0);
});

test('nothing in the app still points at the old model folder', () => {
  for (const f of ['src/detector.js', 'src/app.js', 'src/cards.js', 'src/support.js', 'sw.js', 'index.html']) {
    assert.doesNotMatch(read(f).toString('utf8'), /models\/commfor-384\//, f);
  }
});

test('the cache name is bumped and the old cache is deleted when a download starts', async () => {
  assert.equal(CACHE_NAME, 'photo-physics-ai-v2');
  assert.deepEqual(OLD_CACHES, ['photo-physics-ai-v1']);
  const deleted = [];
  const store = new Map();
  const cache = { match: async (u) => (store.has(u) ? new Response(store.get(u).slice()) : undefined), put: async (u, r) => { store.set(u, new Uint8Array(await r.arrayBuffer())); }, delete: async (u) => store.delete(u) };
  const caches = { has: async (n) => n === CACHE_NAME, open: async () => cache, delete: async (n) => { deleted.push(n); return true; } };
  // An old release's files under the old name do not count as cached.
  assert.equal(await modelCached('https://example.test/', { caches: { has: async (n) => n === 'photo-physics-ai-v1', open: async () => cache } }), false);
  const body = new TextEncoder().encode(probeText);
  const files = { 'https://example.test/m/a': new Uint8Array([1, 2]), 'https://example.test/r/w': new Uint8Array([3]), 'https://example.test/p.json': body };
  const model = { parts: ['m/a'], sizes: [2], bytes: 2, sha256: sha(files['https://example.test/m/a']), probe: { path: 'p.json', bytes: body.length, sha256: sha(body) } };
  const ort = { env: { wasm: {} }, InferenceSession: { create: async () => ({ inputNames: ['x'], outputNames: ['logits', 'cls6', 'cls9', 'cls12'] }) } };
  const r = await loadSession('https://example.test/', () => {}, {
    fetch: async (u) => new Response(files[u].slice()), caches, importRuntime: async () => ort, digest: async (b) => sha(b), threads: 1,
    model, second: null, runtime: { module: 'r/m', wasm: 'r/w', bytes: 1 },
  });
  assert.deepEqual(deleted, ['photo-physics-ai-v1']);
  assert.equal(r.probe.threshold, probe.threshold, 'the threshold comes from the weights file');
  assert.ok(store.has('https://example.test/p.json'), 'the weights are kept with the model');
  assert.equal(await modelCached('https://example.test/', { caches }, { model, runtime: { module: 'r/m', wasm: 'r/w', bytes: 1 } }), true);
  store.delete('https://example.test/p.json');
  assert.equal(await modelCached('https://example.test/', { caches }, { model, runtime: { module: 'r/m', wasm: 'r/w', bytes: 1 } }), false, 'no weights, not cached');
});

test('the probe weights and the threshold are never part of the first load', () => {
  const sw = read('sw.js').toString('utf8');
  const shell = [...sw.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(!shell.some((p) => /probe|models\//.test(p)), 'not precached by the service worker');
  assert.ok(/SELF_CACHED = \/\^\(models\\\//.test(sw), 'models/ is left to the AI check');
  const html = read('index.html').toString('utf8');
  assert.doesNotMatch(html, /probe\.json/);
  for (const f of ['src/app.js', 'src/support.js', 'src/cards.js', 'src/plain.js']) {
    const s = read(f).toString('utf8');
    assert.doesNotMatch(s, /probe\.json|commfor-384-probe/, `${f} names the weights`);
    assert.doesNotMatch(s, /\b1\.645\d*/, `${f} hardcodes the threshold`);
  }
  // Only the worker's loader fetches them.
  const det = read('src/detector.js').toString('utf8');
  assert.ok(/url\(M\.probe\.path\)/.test(det) && /url\(S\.probe\.path\)/.test(det));
});
