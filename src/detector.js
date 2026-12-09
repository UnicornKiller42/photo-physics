// Experimental AI signal: Community Forensics ViT-S/384 (Park & Owens, CVPR 2025, MIT).
//
// One module, three roles:
//  - pure preprocessing (resize, crop, normalise), shared with the Node tests;
//  - the page-side wrapper `runAiSignal`, which talks to a worker;
//  - the worker itself (this same file, started with `new Worker(..., {type: 'module'})`).
//
// The preprocessing reproduces research/scripts/eval2.py exactly: Pillow's BILINEAR
// resize (antialiased, 8-bit fixed point, two passes, reducing_gap=None) of the short
// side to 440, Python's round-half-even for the new size, a 384 centre crop with floor
// offsets, ImageNet mean/std, RGB channel order, NCHW. The model returns one logit;
// sigmoid(logit) is P(AI generated).
//
// The runtime (onnxruntime-web, wasm only) and the model are served from this site.
// Both are kept in the Cache API, so later runs do not download them again.

import { fitCanvas } from './canvas.js';

export const CROP = 384;
export const RESIZE = 440;
export const MEAN = [0.485, 0.456, 0.406];
export const STD = [0.229, 0.224, 0.225];
export const THRESHOLD = 0.5;

export const MODEL = {
  name: 'Community Forensics ViT-S/384',
  parts: ['models/commfor-384/model.onnx.part-a', 'models/commfor-384/model.onnx.part-b'],
  bytes: 87346817,
  sha256: 'e48ef09c7c752efec8602aca2bcdb6a32d6fa540b070c6db3ec43e5c7e55aa08',
};
export const RUNTIME = {
  module: 'vendor/onnxruntime-web/ort.wasm.bundle.min.mjs',
  wasm: 'vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm',
};
const CACHE_NAME = 'photo-physics-ai-v1';

// A tiny module that only validates with SIMD (i32.const 0, i8x16.splat,
// i8x16.popcnt), the probe wasm-feature-detect uses. The runtime needs SIMD.
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

/**
 * Whether this browser can run the AI check: WebAssembly with SIMD (iOS 16.4+)
 * and OffscreenCanvas with a 2d context, which the worker draws the image on.
 * Checked before anything downloads. `env` defaults to the global scope and
 * can be swapped for a stub in tests.
 * @returns {{ok: boolean, missing: string[]}}
 */
export function aiSupport(env = globalThis) {
  const missing = [];
  try {
    if (!env.WebAssembly?.validate?.(SIMD_PROBE)) missing.push('wasm-simd');
  } catch {
    missing.push('wasm-simd');
  }
  try {
    if (typeof env.OffscreenCanvas !== 'function' || !new env.OffscreenCanvas(1, 1).getContext('2d')) missing.push('offscreen-canvas');
  } catch {
    missing.push('offscreen-canvas');
  }
  return { ok: missing.length === 0, missing };
}

// Measured in research/ai-detector.md (fair test: 80 Wikimedia Commons images,
// all re-saved as JPEG q90, threshold 0.5). Shown with every result.
export const ACCURACY = {
  aiCaught: 24, aiTotal: 40, // AI-generated images flagged
  realFlagged: 0, realTotal: 40, // genuine photos flagged
  gptCaught: 2, gptTotal: 6, // GPT Image 1 files flagged
};

/**
 * True when the runtime and both model parts are already in the Cache API, so
 * running the model costs no download. Never throws.
 */
export async function modelCached(base = new URL('../', import.meta.url).href) {
  try {
    if (typeof caches === 'undefined') return false;
    if (!(await caches.has(CACHE_NAME))) return false;
    const cache = await caches.open(CACHE_NAME);
    for (const p of [RUNTIME.wasm, ...MODEL.parts]) {
      if (!(await cache.match(new URL(p, base).href))) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// ---------- preprocessing (pure) ----------

/** Python 3's round(): halves go to the even neighbour. */
export function roundHalfEven(x) {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

const PRECISION_BITS = 32 - 8 - 2;
const ONE = 2 ** PRECISION_BITS;
const HALF = 2 ** (PRECISION_BITS - 1);

/**
 * Pillow's precompute_coeffs() for the bilinear filter, normalised to 8-bit fixed point.
 * Returns, for each output index, the first source index, the tap count and the integer weights.
 */
export function bilinearCoeffs(inSize, outSize) {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const support = 1 * filterscale;
  const ksize = Math.ceil(support) * 2 + 1;
  const ss = 1 / filterscale;
  const start = new Int32Array(outSize);
  const count = new Int32Array(outSize);
  const kk = new Int32Array(outSize * ksize);
  const tmp = new Float64Array(ksize);
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    let xmin = Math.trunc(center - support + 0.5);
    if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5);
    if (xmax > inSize) xmax = inSize;
    xmax -= xmin;
    let ww = 0;
    for (let x = 0; x < xmax; x++) {
      let t = (x + xmin - center + 0.5) * ss;
      if (t < 0) t = -t;
      const w = t < 1 ? 1 - t : 0;
      tmp[x] = w;
      ww += w;
    }
    for (let x = 0; x < xmax; x++) {
      const k = ww !== 0 ? tmp[x] / ww : tmp[x];
      kk[xx * ksize + x] = k < 0 ? Math.trunc(-0.5 + k * ONE) : Math.trunc(0.5 + k * ONE);
    }
    start[xx] = xmin;
    count[xx] = xmax;
  }
  return { start, count, kk, ksize };
}

const clip8 = (v) => (v >= ONE * 256 ? 255 : v <= 0 ? 0 : Math.floor(v / ONE));

/**
 * Pillow's Image.resize((ow, oh), BILINEAR, reducing_gap=None) followed by crop((l, t, l + cw, t + ch)),
 * computing only the cropped pixels (each output pixel depends only on its own taps, so this is exact).
 * `rgba` is 4 bytes per pixel; returns RGB bytes, 3 per pixel.
 */
export function resizeCropRGB(rgba, w, h, ow, oh, l, t, cw, ch) {
  const needH = ow !== w;
  const needV = oh !== h;
  const H = bilinearCoeffs(w, ow);
  const V = bilinearCoeffs(h, oh);
  // Source rows needed by the cropped output rows.
  let y0 = t;
  let y1 = t + ch;
  if (needV) {
    y0 = V.start[t];
    y1 = 0;
    for (let yy = t; yy < t + ch; yy++) y1 = Math.max(y1, V.start[yy] + V.count[yy]);
  }
  // Horizontal pass: cw columns for source rows y0..y1, rounded to 8 bits as Pillow does.
  const rows = y1 - y0;
  const mid = new Uint8Array(rows * cw * 3);
  for (let y = 0; y < rows; y++) {
    const srow = (y + y0) * w * 4;
    for (let xc = 0; xc < cw; xc++) {
      const o = (y * cw + xc) * 3;
      if (!needH) {
        const si = srow + (xc + l) * 4;
        mid[o] = rgba[si];
        mid[o + 1] = rgba[si + 1];
        mid[o + 2] = rgba[si + 2];
        continue;
      }
      const xx = xc + l;
      const xmin = H.start[xx];
      const n = H.count[xx];
      const kb = xx * H.ksize;
      let s0 = HALF;
      let s1 = HALF;
      let s2 = HALF;
      for (let x = 0; x < n; x++) {
        const k = H.kk[kb + x];
        const si = srow + (x + xmin) * 4;
        s0 += rgba[si] * k;
        s1 += rgba[si + 1] * k;
        s2 += rgba[si + 2] * k;
      }
      mid[o] = clip8(s0);
      mid[o + 1] = clip8(s1);
      mid[o + 2] = clip8(s2);
    }
  }
  if (!needV) return mid;
  const out = new Uint8Array(cw * ch * 3);
  for (let yc = 0; yc < ch; yc++) {
    const yy = yc + t;
    const ymin = V.start[yy] - y0;
    const n = V.count[yy];
    const kb = yy * V.ksize;
    for (let xc = 0; xc < cw; xc++) {
      let s0 = HALF;
      let s1 = HALF;
      let s2 = HALF;
      for (let y = 0; y < n; y++) {
        const k = V.kk[kb + y];
        const si = ((y + ymin) * cw + xc) * 3;
        s0 += mid[si] * k;
        s1 += mid[si + 1] * k;
        s2 += mid[si + 2] * k;
      }
      const o = (yc * cw + xc) * 3;
      out[o] = clip8(s0);
      out[o + 1] = clip8(s1);
      out[o + 2] = clip8(s2);
    }
  }
  return out;
}

/** Geometry of eval2.py's cf_pre for an image of w × h. */
export function cropBox(w, h, resize = RESIZE, crop = CROP) {
  const s = resize / Math.min(w, h);
  const ow = roundHalfEven(w * s);
  const oh = roundHalfEven(h * s);
  return { ow, oh, l: Math.floor((ow - crop) / 2), t: Math.floor((oh - crop) / 2), size: crop };
}

/** RGBA pixels → the model's input: Float32Array [1, 3, 384, 384], normalised, RGB, NCHW. */
export function preprocess(rgba, w, h) {
  const b = cropBox(w, h);
  const rgb = resizeCropRGB(rgba, w, h, b.ow, b.oh, b.l, b.t, CROP, CROP);
  const plane = CROP * CROP;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    for (let c = 0; c < 3; c++) {
      // numpy: float32(x) / 255.0 stays float32, then the float64 mean/std, then float32.
      out[c * plane + i] = (Math.fround(rgb[i * 3 + c] / 255) - MEAN[c]) / STD[c];
    }
  }
  return out;
}

export const sigmoid = (z) => 1 / (1 + Math.exp(-z));

// ---------- page side ----------

let worker = null;
let nextId = 1;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./detector.js', import.meta.url), { type: 'module', name: 'ai-signal' });
  worker.onmessage = (e) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    if (e.data.type === 'progress') p.onProgress?.(e.data);
    else {
      pending.delete(e.data.id);
      if (e.data.type === 'result') p.resolve(e.data);
      else p.reject(new Error(e.data.message));
    }
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'The worker failed.'));
    pending.clear();
    worker = null;
  };
  return worker;
}

/**
 * Score one image. `blob` is the image file; `onProgress` receives
 * {stage: 'runtime'|'model'|'prepare'|'infer', loaded, total, cached}.
 * Resolves to {score, timings: {load, infer}, cached}.
 */
export function runAiSignal(blob, onProgress) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, blob, base: new URL('../', import.meta.url).href });
  });
}

// ---------- worker side ----------

/**
 * Streams a response body straight into `dest` from `offset`, so a model part
 * is never held twice. Returns the number of bytes written; throws when the
 * body is larger than the space left.
 */
async function readInto(res, dest, offset, onChunk) {
  let o = offset;
  const put = (c) => {
    if (o + c.length > dest.length) throw new RangeError('more bytes than expected');
    dest.set(c, o);
    o += c.length;
    onChunk(c.length);
  };
  if (!res.body) put(new Uint8Array(await res.arrayBuffer()));
  else {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      put(value);
    }
  }
  return o - offset;
}

async function readBody(res, onChunk) {
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onChunk(buf.length);
    return buf;
  }
  const len = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
    onChunk(value.length);
  }
  if (len && chunks.length === 1 && chunks[0].length === len) return chunks[0];
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

async function openCache() {
  try { return await caches.open(CACHE_NAME); } catch { return null; }
}

/** A response from the Cache API, else from the network. Returns {res, cached}. */
async function openCached(cache, url) {
  let res = cache ? await cache.match(url) : null;
  const cached = !!res;
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error(`Could not download ${url.split('/').pop()} (HTTP ${res.status}).`);
  }
  return { res, cached };
}

async function putCache(cache, url, bytes) {
  try { await cache.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })); } catch { /* quota: just do not cache */ }
}

/** Fetch through the Cache API. Returns {bytes, cached}. */
async function fetchCached(cache, url, onChunk) {
  const { res, cached } = await openCached(cache, url);
  const bytes = await readBody(res, (n) => onChunk(n, cached));
  if (!cached && cache) await putCache(cache, url, bytes);
  return { bytes, cached };
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

let sessionPromise = null;

async function loadSession(base, progress) {
  const cache = await openCache();
  const url = (p) => new URL(p, base).href;
  progress({ stage: 'runtime', loaded: 0, total: 0 });
  const ort = await import(url(RUNTIME.module));
  const wasm = await fetchCached(cache, url(RUNTIME.wasm), () => {});
  ort.env.wasm.wasmBinary = wasm.bytes;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  ort.env.wasm.proxy = false;
  // The parts stream straight into one buffer of the model's size: no part
  // is kept separately, so the model is held once (iOS closes tabs that use
  // too much memory). The cache keeps the parts under their old names.
  let model = new Uint8Array(MODEL.bytes);
  let o = 0;
  let allCached = true;
  const incomplete = async () => {
    if (cache) for (const p of MODEL.parts) await cache.delete(url(p));
    return new Error('The model download was incomplete. Please try again.');
  };
  for (const p of MODEL.parts) {
    const { res, cached } = await openCached(cache, url(p));
    let n, got = 0;
    try {
      n = await readInto(res, model, o, (k) => { got += k; progress({ stage: 'model', loaded: o + got, total: MODEL.bytes, cached }); });
    } catch (err) {
      if (err instanceof RangeError) throw await incomplete();
      throw err;
    }
    if (!cached && cache) await putCache(cache, url(p), model.subarray(o, o + n));
    o += n;
    allCached &&= cached;
  }
  if (o !== MODEL.bytes || hex(await crypto.subtle.digest('SHA-256', model)) !== MODEL.sha256) throw await incomplete();
  progress({ stage: 'prepare', loaded: MODEL.bytes, total: MODEL.bytes });
  let session;
  try {
    session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  } finally {
    // The runtime has copied the model into its own memory; drop ours, and
    // the runtime binary, which is only read when the runtime starts.
    model = null;
    ort.env.wasm.wasmBinary = undefined;
  }
  return { ort, session, cached: allCached && wasm.cached };
}

async function pixels(blob) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  // Photos above the canvas cap (Safari's limit, about 16.7 MP) are drawn
  // reduced first; smaller ones stay pixel for pixel, as in the reference.
  const fit = fitCanvas(bmp.width, bmp.height);
  const cv = new OffscreenCanvas(fit.w, fit.h);
  const cx = cv.getContext('2d', { willReadFrequently: true });
  if (!cx) { bmp.close(); throw new Error('This browser cannot draw the image for the check.'); }
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(bmp, 0, 0, fit.w, fit.h);
  bmp.close();
  return { data: cx.getImageData(0, 0, cv.width, cv.height).data, w: cv.width, h: cv.height };
}

async function handle({ id, blob, base }) {
  const progress = (p) => self.postMessage({ id, type: 'progress', ...p });
  try {
    const t0 = performance.now();
    const fresh = !sessionPromise;
    if (fresh) sessionPromise = loadSession(base, progress).catch((err) => { sessionPromise = null; throw err; });
    const { ort, session, cached } = await sessionPromise;
    const t1 = performance.now();
    progress({ stage: 'infer', loaded: 0, total: 0 });
    const px = await pixels(blob);
    const input = new ort.Tensor('float32', preprocess(px.data, px.w, px.h), [1, 3, CROP, CROP]);
    const out = await session.run({ [session.inputNames[0]]: input });
    const logit = out[session.outputNames[0]].data[0];
    const t2 = performance.now();
    self.postMessage({ id, type: 'result', score: sigmoid(logit), logit, cached: !fresh || cached, timings: { load: t1 - t0, infer: t2 - t1 } });
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err?.message || String(err) });
  }
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  let queue = Promise.resolve();
  self.onmessage = (e) => { queue = queue.then(() => handle(e.data)); };
}
