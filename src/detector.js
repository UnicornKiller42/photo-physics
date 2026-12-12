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
// Every file is checked against its known size, and the model and the wasm
// binary against their SHA-256, before they are used; failures reach the page as a code
// whose plain wording lives in plain.js (AI_ERRORS), or below (AI_NOTES).

import { fitCanvas } from './canvas.js';
import { AI_ERRORS } from './plain.js';

// The startup facts (aiSupport, THRESHOLD, ACCURACY) live in src/support.js,
// so the page can use them without loading this module.
export { aiSupport, THRESHOLD, ACCURACY } from './support.js';

// Shown with a result when the model ran but could not be kept on this device
// (here, not in src/plain.js, as only a finished run shows them).
export const AI_NOTES = {
  quota: "There wasn't room to keep the model on this device, so it downloads again on your next visit.",
  nocache: "This browser doesn't let the page keep the model (private browsing often does this), so it downloads again on your next visit.",
};

export const CROP = 384;
export const RESIZE = 440;
export const MEAN = [0.485, 0.456, 0.406];
export const STD = [0.229, 0.224, 0.225];

export const MODEL = {
  name: 'Community Forensics ViT-S/384',
  parts: ['models/commfor-384/model.onnx.part-a', 'models/commfor-384/model.onnx.part-b'],
  sizes: [44000000, 43346817],
  bytes: 87346817,
  sha256: 'e48ef09c7c752efec8602aca2bcdb6a32d6fa540b070c6db3ec43e5c7e55aa08',
};
export const RUNTIME = {
  module: 'vendor/onnxruntime-web/ort.wasm.bundle.min.mjs',
  wasm: 'vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm',
  bytes: 14848852, // of the wasm file
  sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d', // of the wasm file
  // The module's own size and hash. Update all four with any onnxruntime upgrade.
  moduleBytes: 76975,
  moduleSha256: '559822fa5b39375700ecf8014314c9d7cee64380a35b9ee80384a51a6f870ae0',
};
const CACHE_NAME = 'photo-physics-ai-v1';
// A note kept with the files once they passed their checks, naming the release
// they belong to: files from an older release or an unchecked download don't count.
const CHECKED = 'models/checked';
const stamp = (M, R) => `${M.sha256} ${M.bytes} ${R.sha256 || ''} ${R.bytes}`;

/**
 * True when running the model costs no download: the worker already holds it,
 * or the runtime and both model parts are in the Cache API. Never throws.
 * `env` defaults to the global scope and can be swapped for a stub in tests.
 */
export async function modelCached(base = new URL('../', import.meta.url).href, env = globalThis, files = { model: MODEL, runtime: RUNTIME }) {
  if (ready) return true;
  try {
    if (!env.caches) return false;
    if (!(await env.caches.has(CACHE_NAME))) return false;
    const cache = await env.caches.open(CACHE_NAME);
    for (const p of [files.runtime.wasm, ...files.model.parts]) {
      if (!(await cache.match(new URL(p, base).href))) return false;
    }
    const note = await cache.match(new URL(CHECKED, base).href);
    return !!note && (await note.text()) === stamp(files.model, files.runtime);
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
// True while the worker holds a loaded model, so the next check costs no
// download even when the model could not be stored on this device.
let ready = false;

/** An Error with the plain wording for `code` (see AI_ERRORS in plain.js). */
export function aiError(code) {
  const known = Object.prototype.hasOwnProperty.call(AI_ERRORS, code);
  const err = new Error(known ? AI_ERRORS[code] : AI_ERRORS.failed);
  err.code = known ? code : 'failed';
  return err;
}

// A worker can stop without an error event: iOS may end it under memory
// pressure, or a step may hang. Seconds without any message before the check
// is given up, by the last stage heard. Downloads report every chunk, so only
// a stalled one trips this. Counted only while the page is visible, so a tab
// frozen in the background never does.
export const QUIET_LIMIT = { start: 120, runtime: 120, model: 120, prepare: 180, infer: 180 };
const TICK = 5000;
let watch = null;

function startWatch(w) {
  if (watch) return;
  const wd = { quiet: 0, stage: 'start' };
  wd.timer = setInterval(() => {
    if (worker !== w || !pending.size) { stopWatch(); return; }
    if (globalThis.document?.hidden) return;
    wd.quiet += TICK / 1000;
    if (wd.quiet >= (QUIET_LIMIT[wd.stage] || 180)) dropWorker(aiError('failed'));
  }, TICK);
  watch = wd;
}

function stopWatch() {
  if (watch) clearInterval(watch.timer);
  watch = null;
}

/** Ends the worker, which frees the runtime and the model with it. */
function dropWorker(err) {
  stopWatch();
  if (worker) worker.terminate();
  worker = null;
  ready = false;
  for (const p of pending.values()) p.reject(err);
  pending.clear();
}

function getWorker() {
  if (worker) return worker;
  const w = new Worker(new URL('./detector.js', import.meta.url), { type: 'module', name: 'ai-signal' });
  worker = w;
  w.onmessage = (e) => {
    if (worker !== w) return;
    const d = e.data;
    if (watch) {
      watch.quiet = 0;
      if (d.type === 'progress' && QUIET_LIMIT[d.stage]) watch.stage = d.stage;
    }
    // A failed load can leave the runtime half set up: start over next time.
    if (d.type === 'error' && d.fatal) { dropWorker(aiError(d.code)); return; }
    const p = pending.get(d.id);
    if (!p) return;
    if (d.type === 'progress') p.onProgress?.(d);
    else {
      pending.delete(d.id);
      if (d.type === 'result') { ready = true; p.resolve(d); }
      else p.reject(aiError(d.code));
      if (!pending.size) stopWatch();
    }
  };
  // The worker itself crashed (on iPhone often for lack of memory).
  w.onerror = (e) => { if (worker === w) dropWorker(aiError(isOutOfMemory(e) ? 'memory' : 'failed')); };
  return w;
}

/**
 * Score one image. `blob` is the image file; `onProgress` receives
 * {stage: 'runtime'|'model'|'prepare'|'infer', loaded, total, cached}.
 * Resolves to {score, timings: {load, infer}, cached, saved, note}; `note` is
 * plain text for the person when the model could not be kept on this device.
 * Rejects with an Error whose message is plain text and whose `code` is a key
 * of AI_ERRORS.
 */
export function runAiSignal(blob, onProgress) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    // The Worker constructor can throw (a blocked or missing worker); the
    // request must not stay pending then, and the reason stays plain.
    try {
      const w = getWorker();
      w.postMessage({ id, blob, base: new URL('../', import.meta.url).href });
      startWatch(w);
    } catch {
      pending.delete(id);
      reject(aiError('failed'));
    }
  });
}

// ---------- worker side ----------

/** True when an error reads like the device ran out of memory. */
export function isOutOfMemory(err) {
  const m = `${err?.name || ''} ${err?.message ?? err ?? ''}`;
  return /out of memory|allocat|enlarge memory|\boom\b/i.test(m);
}

class AiError extends Error {
  constructor(code) {
    super(AI_ERRORS[code]);
    this.code = code;
  }
}

/**
 * Streams a response body straight into `dest` from `offset`, so a file is
 * never held twice. Returns the number of bytes written; throws 'incomplete'
 * when the body runs past `end`.
 */
async function readInto(res, dest, offset, end, onBytes) {
  let o = offset;
  const put = (c) => {
    if (o + c.length > end) throw new AiError('incomplete');
    dest.set(c, o);
    o += c.length;
    onBytes(o - offset);
  };
  if (!res.body) {
    put(new Uint8Array(await res.arrayBuffer()));
    return o - offset;
  }
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      put(value);
    }
  } catch (err) {
    reader.cancel().catch(() => {});
    throw err;
  }
  return o - offset;
}

/**
 * Where the files are kept between visits. `cache` is null when the browser
 * has no Cache API (some private modes, plain http); `why` then says
 * 'nocache'. It turns to 'quota' when the cache refuses a file (storage full,
 * common on iPhone); nothing more is stored after that.
 */
async function openStore(env) {
  try {
    if (!env.caches) return { cache: null, why: 'nocache' };
    return { cache: await env.caches.open(CACHE_NAME), why: '' };
  } catch {
    return { cache: null, why: 'nocache' };
  }
}

async function forget(store, url) {
  try { if (store.cache) await store.cache.delete(url); } catch { /* nothing to free */ }
}

async function keep(store, url, bytes) {
  if (!store.cache || store.why) return;
  try {
    await store.cache.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }));
  } catch {
    store.why = 'quota';
  }
}

/**
 * Reads one file of `size` bytes into `dest` at `offset`: from the cache when
 * it holds a copy of exactly that size, else from the network. A cached copy
 * of the wrong size is deleted and the file downloaded again. A download of
 * the wrong size throws 'incomplete' and stores nothing. Returns whether the
 * bytes came from the cache.
 */
async function loadFile(env, store, url, dest, offset, size, useCache, onBytes) {
  if (store.cache && useCache) {
    let res = null;
    try { res = await store.cache.match(url); } catch { res = null; }
    if (res) {
      let n = -1;
      try {
        n = await readInto(res, dest, offset, offset + size, (k) => onBytes(k, true));
      } catch (err) {
        if (isOutOfMemory(err)) throw err;
      }
      if (n === size) return true;
      await forget(store, url);
    }
  }
  // Whatever gets stored now is unchecked until the run checks it.
  await forget(store, store.checked);
  const res = await env.fetch(url);
  if (!res.ok) throw new AiError('http');
  const n = await readInto(res, dest, offset, offset + size, (k) => onBytes(k, false));
  if (n !== size) throw new AiError('incomplete');
  await keep(store, url, dest.subarray(offset, offset + size));
  return false;
}

/**
 * Imports the runtime module from exactly the bytes that passed the size and
 * hash check, through a blob: URL that is revoked once imported. A module of
 * the wrong size or hash is refused and never run. The service worker answers
 * network first, so a second fetch would only get the same copy.
 */
async function importChecked(env, url, R) {
  if (!R.moduleBytes) return env.importRuntime(url);
  const res = await env.fetch(url);
  if (!res.ok) throw new AiError('http');
  let bytes = new Uint8Array(R.moduleBytes);
  const n = await readInto(res, bytes, 0, R.moduleBytes, () => {});
  if (n !== R.moduleBytes) throw new AiError('incomplete');
  const sum = await env.digest(bytes);
  if (sum !== null && sum !== R.moduleSha256) throw new AiError('incomplete');
  const src = env.URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }));
  bytes = null;
  try {
    return await env.importRuntime(src);
  } finally {
    env.URL.revokeObjectURL(src);
  }
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sha256Hex(bytes) {
  const subtle = globalThis.crypto?.subtle;
  // Missing outside secure contexts (plain http); the sizes are still checked.
  if (!subtle) return null;
  return hex(await subtle.digest('SHA-256', bytes));
}

/**
 * Loads the runtime and the model and starts a session. `deps` swaps the
 * browser pieces (fetch, caches, importRuntime, URL, digest, model, runtime,
 * threads) for stubs in tests. Resolves to {ort, session, cached, saved, note};
 * rejects with an error whose `code` is a key of AI_ERRORS.
 */
export async function loadSession(base, progress, deps = {}) {
  const env = {
    // no-cache: ask the server (a cheap 304 when unchanged) rather than reuse
    // the browser's own copy, which GitHub Pages keeps for ten minutes.
    fetch: (u) => fetch(u, { cache: 'no-cache' }),
    caches: globalThis.caches,
    importRuntime: (u) => import(u),
    URL: globalThis.URL,
    digest: sha256Hex,
    model: MODEL,
    runtime: RUNTIME,
    // One thread, always. Without cross-origin isolation (GitHub Pages) the
    // runtime is single-threaded anyway; with it, extra threads would put
    // several cores at full load for one image and spin laptop fans up.
    threads: 1,
    ...deps,
  };
  const M = env.model;
  const R = env.runtime;
  const url = (p) => new URL(p, base).href;
  const store = await openStore(env);
  store.checked = url(CHECKED);
  let stage = 'download';
  let ort = null;
  let wasm = null;
  let model = null;
  try {
    progress({ stage: 'runtime', loaded: 0, total: 0 });
    ort = await importChecked(env, url(R.module), R);
    wasm = new Uint8Array(R.bytes);
    // Its bytes are reported too, so the page knows a slow download still moves.
    const wasmBytes = (k) => progress({ stage: 'runtime', loaded: k, total: R.bytes });
    let wasmCached = await loadFile(env, store, url(R.wasm), wasm, 0, R.bytes, true, wasmBytes);
    // The binary is checked like the model: a damaged copy on this device is
    // dropped and fetched again once; a damaged download is refused.
    if (R.sha256) {
      for (let attempt = 0; ; attempt++) {
        const sum = await env.digest(wasm);
        if (sum === null || sum === R.sha256) break;
        await forget(store, url(R.wasm));
        if (!wasmCached || attempt > 0) throw new AiError('incomplete');
        wasmCached = await loadFile(env, store, url(R.wasm), wasm, 0, R.bytes, false, wasmBytes);
      }
    }
    // The parts stream straight into one buffer of the model's size: no part
    // is kept separately, so the model is held once (iOS closes tabs that use
    // too much memory). The cache keeps the parts under their old names.
    model = new Uint8Array(M.bytes);
    let cached = false;
    for (let attempt = 0; ; attempt++) {
      let o = 0;
      let some = false;
      cached = wasmCached;
      for (let i = 0; i < M.parts.length; i++) {
        const start = o;
        const c = await loadFile(env, store, url(M.parts[i]), model, start, M.sizes[i], attempt === 0,
          (k, fromCache) => progress({ stage: 'model', loaded: start + k, total: M.bytes, cached: fromCache }));
        some ||= c;
        cached &&= c;
        o += M.sizes[i];
      }
      const sum = await env.digest(model);
      if (sum === null || sum === M.sha256) break;
      // Right sizes, wrong bytes: none of these copies can be trusted.
      for (const p of M.parts) await forget(store, url(p));
      // A damaged copy on this device is fetched again once; a damaged download is not.
      if (!some || attempt > 0) throw new AiError('incomplete');
    }
    await keep(store, store.checked, stamp(M, R));
    stage = 'start';
    progress({ stage: 'prepare', loaded: M.bytes, total: M.bytes });
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.numThreads = env.threads;
    ort.env.wasm.proxy = false;
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return { ort, session, cached, saved: !store.why, note: store.why ? AI_NOTES[store.why] : '' };
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (isOutOfMemory(err)) throw new AiError('memory');
    throw new AiError(stage === 'download' ? 'network' : 'runtime');
  } finally {
    // The runtime has copied the model and its binary into its own memory, or
    // failed: either way drop ours.
    model = null;
    wasm = null;
    if (ort?.env?.wasm) ort.env.wasm.wasmBinary = undefined;
    // Storage refused part of it: free what did fit rather than keep half a model.
    if (store.why === 'quota') {
      try { await env.caches.delete(CACHE_NAME); } catch { /* nothing to free */ }
    }
  }
}

let sessionPromise = null;

/**
 * The one session of this worker. A request that comes while a load runs
 * waits for that load instead of starting a second download; a failed load
 * is forgotten so the next request tries again.
 */
export function sharedSession(base, progress, deps) {
  if (sessionPromise) return { fresh: false, ready: sessionPromise };
  const p = loadSession(base, progress, deps);
  sessionPromise = p;
  p.catch(() => { if (sessionPromise === p) sessionPromise = null; });
  return { fresh: true, ready: p };
}

export async function pixels(blob, env = globalThis) {
  const bmp = await env.createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  let cv = null;
  try {
    // Photos above the canvas cap (Safari's limit, about 16.7 MP) are drawn
    // reduced first; smaller ones stay pixel for pixel, as in the reference.
    const fit = fitCanvas(bmp.width, bmp.height);
    cv = new env.OffscreenCanvas(fit.w, fit.h);
    const cx = cv.getContext('2d', { willReadFrequently: true });
    if (!cx) throw new Error('This browser cannot draw the image for the check.');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(bmp, 0, 0, fit.w, fit.h);
    return { data: cx.getImageData(0, 0, fit.w, fit.h).data, w: fit.w, h: fit.h };
  } finally {
    // Free the decoded photo and the canvas backing store now, also when
    // drawing failed: Safari counts canvas memory per page and is slow to
    // collect it, and the worker lives on for the next photo.
    bmp.close();
    if (cv) { cv.width = 0; cv.height = 0; }
  }
}

async function handle({ id, blob, base }) {
  const progress = (p) => self.postMessage({ id, type: 'progress', ...p });
  let stage = 'load';
  try {
    const t0 = performance.now();
    const { fresh, ready: loading } = sharedSession(base, progress);
    const { ort, session, cached, saved, note } = await loading;
    const t1 = performance.now();
    progress({ stage: 'infer', loaded: 0, total: 0 });
    stage = 'image';
    const px = await pixels(blob);
    const input = new ort.Tensor('float32', preprocess(px.data, px.w, px.h), [1, 3, CROP, CROP]);
    stage = 'run';
    const out = await session.run({ [session.inputNames[0]]: input });
    const logit = out[session.outputNames[0]].data[0];
    const t2 = performance.now();
    self.postMessage({ id, type: 'result', score: sigmoid(logit), logit, cached: !fresh || cached, saved, note, timings: { load: t1 - t0, infer: t2 - t1 } });
  } catch (err) {
    const code = err instanceof AiError ? err.code : isOutOfMemory(err) ? 'memory' : stage === 'image' ? 'image' : 'runtime';
    // Anything but an unreadable photo may leave the runtime unusable: the
    // page then ends this worker, which frees its memory, and the next try
    // starts clean.
    self.postMessage({ id, type: 'error', code, fatal: stage !== 'image' || code === 'memory' });
  }
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  let queue = Promise.resolve();
  self.onmessage = (e) => { queue = queue.then(() => handle(e.data)); };
}
