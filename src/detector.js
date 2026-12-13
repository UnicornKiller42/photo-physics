// Experimental AI signal: Community Forensics ViT-S/384 (Park & Owens, CVPR 2025,
// MIT) features, scored by a small logistic-regression probe we trained on 2026
// generators (models/commfor-384-probe/probe.json). A second model, SigLIP 2
// B/16 (Google, Apache-2.0), scores the centre view with a probe of its own,
// and the two scores are averaged; that part lives in src/siglip.js, which
// only the worker loads.
//
// One module, three roles:
//  - pure preprocessing (resize, crop, tiles, normalise) and scoring, shared with the Node tests;
//  - the page-side wrapper `runAiSignal`, which talks to a worker;
//  - the worker itself (this same file, started with `new Worker(..., {type: 'module'})`).
//
// The pixel chain follows research/ship/PREPROCESS.md bit for bit (Pillow 13
// libImaging/Resample.c): from the decoded image at native size,
//  - centre view: Pillow LANCZOS to a 1024 long side when larger (never up),
//    then BILINEAR (reducing_gap=None) to a 440 short side, then a 384 centre
//    crop with floor offsets;
//  - four 384 corner tiles of the native image, row-major (0,0), (w-384,0),
//    (0,h-384), (w-384,h-384); an image with a short side under 384 is first
//    scaled up BILINEAR so that side is 384.
// Each resize is two passes (horizontal, then vertical) with 22-bit fixed-point
// weights and an 8-bit intermediate; new sizes use Python's round-half-even.
// Every view is normalised with ImageNet mean/std, RGB, NCHW, and run through
// the model once (it takes batch 1). The feature vector is centre
// [cls6, cls9, cls12, logit] then the mean of the same over the four tiles,
// 2,306 numbers; score = coef · ((x - mean) / scale) + intercept, flagged at
// score >= threshold. The threshold comes from the weights file only.
//
// The runtime (onnxruntime-web, wasm only), the model and the probe weights
// are served from this site and kept in the Cache API, so later runs do not
// download them again. Every file is checked against its known size, and the
// model, the probe and the wasm binary against their SHA-256, before they are
// used; failures reach the page as a code whose plain wording lives in
// plain.js (AI_ERRORS), or below (AI_NOTES).

import { fitCanvas } from './canvas.js';
import { AI_ERRORS, AI_SMALL } from './plain.js';

// The startup facts (aiSupport, ACCURACY) live in src/support.js, so the page
// can use them without loading this module.
export { aiSupport, ACCURACY } from './support.js';

// Shown with a result when the model ran but could not be kept on this device
// (here, not in src/plain.js, as only a finished run shows them).
export const AI_NOTES = {
  quota: "There wasn't room to keep the model on this device, so it downloads again on your next visit.",
  nocache: "This browser doesn't let the page keep the model (private browsing often does this), so it downloads again on your next visit.",
};
// When only the first model ran, by why. Here, as src/siglip.js may have failed to load.
const ALONE = 'This result is the first model\'s alone, against its own threshold, and that model misses more AI images.';
export const SECOND_NOTES = {
  memory: `Only the first of the two models ran, because the second didn't fit in this device's memory. ${ALONE}`,
  runtime: `Only the first of the two models ran, because the second couldn't start in this browser. ${ALONE}`,
  storage: `Only the first of the two models ran, because there wasn't room to keep the second on this device. ${ALONE}`,
};

// Said with the result (r.note) when the short side is under 512 px.
export const sizeNote = (w, h) => (Math.min(w, h) < 512 ? AI_SMALL : '');

export const CROP = 384;
export const RESIZE = 440;
export const LONG = 1024;
export const MEAN = [0.485, 0.456, 0.406];
export const STD = [0.229, 0.224, 0.225];

export const MODEL = {
  name: 'Community Forensics ViT-S/384 with a feature probe',
  parts: ['models/commfor-384-probe/model.onnx.part-a', 'models/commfor-384-probe/model.onnx.part-b'],
  sizes: [44000000, 43333679],
  bytes: 87333679,
  sha256: '8b88e587b84c67ea05bfdc1f422340bf7de10a58ad24336b1cc9256e3c0bbcb6',
  // Written by scripts/probe-weights.js.
  probe: { path: 'models/commfor-384-probe/probe.json', bytes: 37309, sha256: '43619b23edf59ac803cd823c3107ca6051507b5f9dd7708f6d096d4a87ef4d7d' },
};
// The second model; its probe also holds the fusion and the combined threshold.
// Written by scripts/split-model.js and scripts/probe-weights.js.
export const SECOND = {
  name: 'SigLIP 2 B/16 with a feature probe',
  parts: ['models/siglip2-b16-probe/model.onnx.part-a', 'models/siglip2-b16-probe/model.onnx.part-b'],
  sizes: [44000000, 52036482],
  bytes: 96036482,
  sha256: '805c82f2a75a499ff5644df4f31481f15d5a1096f64fbce80f94f91e20c3b815',
  probe: { path: 'models/siglip2-b16-probe/probe.json', bytes: 49889, sha256: '1d5f7e4aae082b06a9600bd1236af3d3e1cc221136695eafe1424b11db129bdd' },
  // Its code, not precached: imported only from these exact bytes, so it always
  // matches this file. Written by scripts/shell-version.js --write.
  code: { path: 'src/siglip.js', bytes: 7775, sha256: '265b547f750e7b18ee35d9dec3c313138b928ba654fa6262d86be8788c0c227f' },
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
// v2: the probe model; the second model joins it there. Caches of earlier
// releases are deleted when a download starts, so a phone never holds two copies.
export const CACHE_NAME = 'photo-physics-ai-v2';
export const OLD_CACHES = ['photo-physics-ai-v1'];
// A note kept with the files once they passed their checks, naming the release
// they belong to: files from an older release or an unchecked download don't count.
const CHECKED = 'models/checked';
const one = (M) => (M ? `${M.sha256} ${M.bytes} ${M.probe ? `${M.probe.sha256} ${M.probe.bytes} ` : ''}` : '');
const stamp = (M, R, S) => `${one(M)}${R.sha256 || ''} ${R.bytes}${S ? ` ${one(S)}` : ''}`;
const filesOf = (...ms) => ms.flatMap((M) => (M ? [...(M.parts || [M.wasm]), ...(M.probe ? [M.probe.path] : [])] : []));

/**
 * True when running the models costs no download: the worker already holds
 * them, or the runtime, both models' parts and probes are in the Cache API.
 * Never throws. `env` defaults to the global scope and can be swapped for a stub in tests.
 */
export async function modelCached(base = new URL('../', import.meta.url).href, env = globalThis, files = { model: MODEL, runtime: RUNTIME, second: SECOND }) {
  if (ready) return true;
  try {
    if (!env.caches) return false;
    if (!(await env.caches.has(CACHE_NAME))) return false;
    const cache = await env.caches.open(CACHE_NAME);
    for (const p of filesOf(files.runtime, files.model, files.second)) {
      if (!(await cache.match(new URL(p, base).href))) return false;
    }
    const note = await cache.match(new URL(CHECKED, base).href);
    return !!note && (await note.text()) === stamp(files.model, files.runtime, files.second);
  } catch {
    return false;
  }
}

/**
 * When part of the download is already on this device (an earlier release's
 * first model and runtime, say), the megabytes still to come; otherwise 0, and
 * the full size applies. Never throws.
 */
export async function missingMB(base = new URL('../', import.meta.url).href, env = globalThis, files = { model: MODEL, runtime: RUNTIME, second: SECOND }) {
  try {
    if (!env.caches || !(await env.caches.has(CACHE_NAME))) return 0;
    const cache = await env.caches.open(CACHE_NAME);
    let miss = 0;
    let all = 0;
    for (const M of [files.runtime, files.model, files.second]) {
      const sizes = M.sizes || [M.bytes];
      for (const [i, p] of (M.parts || [M.wasm]).entries()) {
        all += sizes[i];
        if (!(await cache.match(new URL(p, base).href))) miss += sizes[i];
      }
    }
    return miss > 0 && miss < all ? Math.max(1, Math.round(miss / 1e6)) : 0;
  } catch {
    return 0;
  }
}

/**
 * Whether two models should not stay in memory together: on iPhone and iPad
 * (iOS closes tabs that use too much), or where the browser reports at most 4 GB.
 */
export function memoryTight(nav = globalThis.navigator) {
  if (!nav) return true;
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  return ios || (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4);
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

const sinc = (x) => {
  if (x === 0) return 1;
  const px = x * Math.PI;
  return Math.sin(px) / px;
};

/** Pillow's filters: support and kernel (libImaging/Resample.c). */
export const BILINEAR = { support: 1, k: (x) => { const t = x < 0 ? -x : x; return t < 1 ? 1 - t : 0; } };
export const LANCZOS = { support: 3, k: (x) => (x >= -3 && x < 3 ? sinc(x) * sinc(x / 3) : 0) };

/**
 * Pillow's precompute_coeffs() for `filter`, normalised to 8-bit fixed point.
 * Returns, for each output index, the first source index, the tap count and the integer weights.
 */
export function resampleCoeffs(inSize, outSize, filter = BILINEAR) {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const support = filter.support * filterscale;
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
      const w = filter.k((x + xmin - center + 0.5) * ss);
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

/** The bilinear coefficients, as before the Lanczos step was added. */
export const bilinearCoeffs = (inSize, outSize) => resampleCoeffs(inSize, outSize, BILINEAR);

// Pillow: arithmetic shift (floor), then clamp to 0..255.
const clip8 = (v) => (v >= ONE * 256 ? 255 : v <= 0 ? 0 : Math.floor(v / ONE));

/**
 * Pillow's Image.resize((ow, oh), filter, reducing_gap=None) followed by crop((l, t, l + cw, t + ch)),
 * computing only the cropped pixels (each output pixel depends only on its own taps, so this is exact).
 * `src` has `bpp` bytes per pixel (4 for canvas RGBA, 3 for RGB); returns RGB bytes, 3 per pixel.
 */
export function resizeCropRGB(src, w, h, ow, oh, l, t, cw, ch, bpp = 4, filter = BILINEAR) {
  const needH = ow !== w;
  const needV = oh !== h;
  const H = needH ? resampleCoeffs(w, ow, filter) : null;
  const V = needV ? resampleCoeffs(h, oh, filter) : null;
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
    const srow = (y + y0) * w * bpp;
    for (let xc = 0; xc < cw; xc++) {
      const o = (y * cw + xc) * 3;
      if (!needH) {
        const si = srow + (xc + l) * bpp;
        mid[o] = src[si];
        mid[o + 1] = src[si + 1];
        mid[o + 2] = src[si + 2];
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
        const si = srow + (x + xmin) * bpp;
        s0 += src[si] * k;
        s1 += src[si + 1] * k;
        s2 += src[si + 2] * k;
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

/** Pillow's whole-image resize; returns RGB bytes. */
export const resizeRGB = (src, w, h, ow, oh, bpp = 4, filter = BILINEAR) => resizeCropRGB(src, w, h, ow, oh, 0, 0, ow, oh, bpp, filter);

/** The size of the centre view's Lanczos step: a 1024 long side, never larger than the image. */
export function longSize(w, h, long = LONG) {
  if (Math.max(w, h) <= long) return { w, h };
  const s = long / Math.max(w, h);
  return { w: roundHalfEven(w * s), h: roundHalfEven(h * s) };
}

/** Geometry of the bilinear step and the centre crop for an image of w × h. */
export function cropBox(w, h, resize = RESIZE, crop = CROP) {
  const s = resize / Math.min(w, h);
  const ow = roundHalfEven(w * s);
  const oh = roundHalfEven(h * s);
  return { ow, oh, l: Math.floor((ow - crop) / 2), t: Math.floor((oh - crop) / 2), size: crop };
}

/** The image at a 1024 long side (Lanczos, only when larger): {img, w, h, bpp}. Both models' centre views start here. */
export function longImage(src, w, h, bpp = 4) {
  const L = longSize(w, h);
  if (L.w === w && L.h === h) return { img: src, w, h, bpp };
  return { img: resizeRGB(src, w, h, L.w, L.h, bpp, LANCZOS), w: L.w, h: L.h, bpp: 3 };
}

/** The centre view: Lanczos to 1024 when larger, bilinear to 440, 384 centre crop. Returns RGB bytes. */
export function centreRGB(src, w, h, bpp = 4, L = longImage(src, w, h, bpp)) {
  const c = cropBox(L.w, L.h);
  return resizeCropRGB(L.img, L.w, L.h, c.ow, c.oh, c.l, c.t, CROP, CROP, L.bpp, BILINEAR);
}

/**
 * The tiles' geometry: the size the native image is brought to (scaled up
 * BILINEAR when its short side is under 384) and the four corners, row-major.
 */
export function tileBoxes(w, h, crop = CROP) {
  let sw = w;
  let sh = h;
  if (Math.min(w, h) < crop) {
    const s = crop / Math.min(w, h);
    sw = Math.max(crop, roundHalfEven(w * s));
    sh = Math.max(crop, roundHalfEven(h * s));
  }
  return { w: sw, h: sh, boxes: [[0, 0], [sw - crop, 0], [0, sh - crop], [sw - crop, sh - crop]] };
}

/** The four 384 corner tiles of the native image, as RGB bytes. */
export function tilesRGB(src, w, h, bpp = 4) {
  const T = tileBoxes(w, h);
  return T.boxes.map(([x, y]) => resizeCropRGB(src, w, h, T.w, T.h, x, y, CROP, CROP, bpp, BILINEAR));
}

/** All five views, centre first, as RGB bytes (5 × 442 KB). */
export const views = (src, w, h, bpp = 4) => [centreRGB(src, w, h, bpp), ...tilesRGB(src, w, h, bpp)];

/** 384 × 384 RGB bytes → the model's input: Float32Array [1, 3, 384, 384], normalised, NCHW. */
export function toTensor(rgb) {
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

/** RGBA pixels → the centre view's tensor. */
export const preprocess = (rgba, w, h) => toTensor(centreRGB(rgba, w, h, 4));

// ---------- the probe (pure) ----------

export const BLOCKS = ['cls6', 'cls9', 'cls12', 'logit'];
export const FEATURE_ORDER = [...BLOCKS.map((b) => `centre.${b}`), ...BLOCKS.map((b) => `tilemean.${b}`)];
const WIDTH = 384;
export const VIEW_DIM = 3 * WIDTH + 1;
export const FEATURE_DIM = 2 * VIEW_DIM;

/** One view's block: cls6, cls9, cls12 (384 each), then the logit. */
export function viewBlock(o) {
  const v = new Float64Array(VIEW_DIM);
  v.set(o.cls6, 0);
  v.set(o.cls9, WIDTH);
  v.set(o.cls12, 2 * WIDTH);
  v[VIEW_DIM - 1] = o.logit;
  return v;
}

/** The 2,306 features: the centre block, then the element-wise mean of the four tile blocks. */
export function features(centre, tiles) {
  const x = new Float64Array(FEATURE_DIM);
  x.set(centre, 0);
  for (let i = 0; i < VIEW_DIM; i++) {
    let s = 0;
    for (const t of tiles) s += t[i];
    x[VIEW_DIM + i] = s / tiles.length;
  }
  return x;
}

export const unpack = (b64, n) => {
  const bin = atob(b64);
  if (bin.length !== n * 4) throw new Error('probe weights have the wrong length');
  const dv = new DataView(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) dv.setUint8(i, bin.charCodeAt(i));
  return Float64Array.from({ length: n }, (_, i) => dv.getFloat32(i * 4, true));
};

/** The weights file (scripts/probe-weights.js) → {threshold, intercept, mean, scale, coef}. */
export function parseProbe(text) {
  const p = typeof text === 'string' ? JSON.parse(text) : text;
  if (p.dim !== FEATURE_DIM || JSON.stringify(p.feature_order) !== JSON.stringify(FEATURE_ORDER)) throw new Error('probe weights of another layout');
  if (!Number.isFinite(p.threshold) || !Number.isFinite(p.intercept)) throw new Error('probe weights without a threshold');
  return { version: p.version, threshold: p.threshold, intercept: p.intercept, mean: unpack(p.mean, p.dim), scale: unpack(p.scale, p.dim), coef: unpack(p.coef, p.dim) };
}

/** score = Σ coef · (x − mean) / scale + intercept. */
export function probeScore(x, probe) {
  let s = probe.intercept;
  for (let i = 0; i < x.length; i++) s += ((x[i] - probe.mean[i]) / probe.scale[i]) * probe.coef[i];
  return s;
}

// ---------- page side ----------

let worker = null;
let nextId = 1;
const pending = new Map();
// True while the worker holds a loaded model, so the next check costs no
// download even when the model could not be stored on this device.
let ready = false;
// Set while the second model runs, cleared after a result from both: on
// iPhone a model too large for memory ends the worker or tab without an error.
const RUNNING_SECOND = 'photo-physics-ai-second';
function runningSecond(on) {
  try {
    if (on) globalThis.sessionStorage?.setItem(RUNNING_SECOND, '1');
    else globalThis.sessionStorage?.removeItem(RUNNING_SECOND);
  } catch { /* storage refused: only this page remembers */ }
}
// Why the second model could not run in this page ('memory', 'runtime' or
// 'storage'), once it failed: later workers then run the first model alone.
let skipSecond = (() => {
  try { return globalThis.sessionStorage?.getItem(RUNNING_SECOND) ? 'memory' : ''; } catch { return ''; }
})();
// True from the worker saying the second model starts until its result.
let inSecond = false;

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
    if (wd.quiet >= (QUIET_LIMIT[wd.stage] || 180)) dropWorker(aiError('failed'), true);
  }, TICK);
  watch = wd;
}

function stopWatch() {
  if (watch) clearInterval(watch.timer);
  watch = null;
}

/**
 * Ends the worker, which frees the runtime and the model with it. One that
 * `died` (crashed or went silent) while the second model ran is taken to be
 * out of memory: a check with the first model's result ends with that alone.
 */
function dropWorker(err, died = false) {
  stopWatch();
  if (worker) worker.terminate();
  worker = null;
  ready = false;
  const lost = died && inSecond;
  inSecond = false;
  if (lost) skipSecond = 'memory';
  for (const p of pending.values()) {
    if (lost && p.first) p.resolve({ ...p.first, onlyFirst: 'memory', note: [p.first.note, SECOND_NOTES.memory].filter(Boolean).join(' ') });
    else p.reject(err);
  }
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
    if (d.onlyFirst) skipSecond = d.onlyFirst;
    if (d.second) {
      inSecond = true;
      runningSecond(true);
      const q = pending.get(d.id);
      if (q) q.first = d.first;
    } else if (d.type !== 'progress') {
      inSecond = false;
      if (d.parts) runningSecond(false);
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
      // The second model failed in this worker, which may have left the
      // runtime broken: the next check starts a fresh one.
      if (d.restart && !pending.size) dropWorker(null);
    }
  };
  // The worker itself crashed (on iPhone often for lack of memory).
  w.onerror = (e) => { if (worker === w) dropWorker(aiError(isOutOfMemory(e) ? 'memory' : 'failed'), true); };
  return w;
}

/**
 * Score one image. `blob` is the image file; `onProgress` receives
 * {stage: 'runtime'|'model'|'prepare'|'infer', loaded, total, cached}.
 * Resolves to {score, threshold, flagged, logit, timings: {load, infer},
 * cached, saved, note}: `score` is the probe's score (not a probability),
 * `flagged` is score >= threshold, both from the weights file; `note` is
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
      w.postMessage({ id, blob, base: new URL('../', import.meta.url).href, skip: skipSecond, tight: memoryTight() });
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
  return /out of memory|allocat|enlarge memory|\boom\b|bad_alloc|memory size exceeded|aborted\(/i.test(m);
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
    // An earlier release's model is of no use any more: free its space
    // before this one downloads (iPhone storage quotas are tight).
    for (const old of OLD_CACHES) {
      try { await env.caches.delete(old); } catch { /* nothing to free */ }
    }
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
 * Downloads into `dest` (readInto); a connection that fails or breaks off is
 * 'network', a server refusal 'http': the errors worth trying again.
 */
async function fetchInto(env, url, dest, offset, size, onBytes) {
  try {
    const res = await env.fetch(url);
    if (!res.ok) throw new AiError('http');
    return await readInto(res, dest, offset, offset + size, onBytes);
  } catch (err) {
    if (err instanceof AiError || isOutOfMemory(err)) throw err;
    throw new AiError('network');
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
  const n = await fetchInto(env, url, dest, offset, size, (k) => onBytes(k, false));
  if (n !== size) throw new AiError('incomplete');
  await keep(store, url, dest.subarray(offset, offset + size));
  return false;
}

/**
 * Imports the runtime module (or src/siglip.js) from exactly the bytes that
 * passed the size and hash check, through a blob: URL that is revoked once
 * imported. A module of the wrong size or hash is refused and never run. The
 * service worker answers network first, so a second fetch would only get the
 * same copy.
 */
async function importChecked(env, url, R) {
  if (!R.moduleBytes) return env.importRuntime(url);
  let bytes = new Uint8Array(R.moduleBytes);
  const n = await fetchInto(env, url, bytes, 0, R.moduleBytes, () => {});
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

/** A small file checked like the model (a probe's weights). Resolves to {buf, cached}. */
async function loadChecked(env, store, url, P) {
  const buf = new Uint8Array(P.bytes);
  let c = await loadFile(env, store, url, buf, 0, P.bytes, true, () => {});
  for (let attempt = 0; ; attempt++) {
    const sum = await env.digest(buf);
    if (sum === null || sum === P.sha256) return { buf, cached: c };
    await forget(store, url);
    if (!c || attempt > 0) throw new AiError('incomplete');
    c = await loadFile(env, store, url, buf, 0, P.bytes, false, () => {});
  }
}

/**
 * Reads a model's parts straight into one buffer of its size: no part is kept
 * separately, so the model is held once (iOS closes tabs that use too much
 * memory). The cache keeps the parts under their own names. The whole is
 * checked against its SHA-256, except a copy this worker has checked before
 * that comes back whole from the cache (`trusted`). Resolves to {bytes, cached}.
 */
async function loadModel(env, store, url, M, onBytes, trusted = false) {
  const bytes = new Uint8Array(M.bytes);
  for (let attempt = 0; ; attempt++) {
    let o = 0;
    let some = false;
    let all = true;
    for (let i = 0; i < M.parts.length; i++) {
      const start = o;
      const c = await loadFile(env, store, url(M.parts[i]), bytes, start, M.sizes[i], attempt === 0, (k, fromCache) => onBytes(start + k, fromCache));
      some ||= c;
      all &&= c;
      o += M.sizes[i];
    }
    if (trusted && all) return { bytes, cached: true };
    const sum = await env.digest(bytes);
    if (sum === null || sum === M.sha256) return { bytes, cached: all };
    // Right sizes, wrong bytes: none of these copies can be trusted.
    for (const p of M.parts) await forget(store, url(p));
    // A damaged copy on this device is fetched again once; a damaged download is not.
    if (!some || attempt > 0) throw new AiError('incomplete');
  }
}

// No memory arena: memory a released session gave back can then hold the next one.
const OPTIONS = { executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false };

/**
 * Loads the runtime, both probes and both models, and starts the first
 * model's session. `deps` swaps the browser pieces (fetch, caches,
 * importRuntime, importSecond, URL, digest, model, second, runtime, threads)
 * for stubs in tests; `second: null` runs the first model alone, and `skip`
 * (a reason) never starts the second, and `tight` (short of memory) has
 * src/siglip.js release each model before the other starts. The second model
 * is stored here but started only when it runs; `reopen` reads either back. Where nothing can be stored,
 * both start now and stay. Resolves to {ort, session, probe, second, reopen,
 * cached, saved, note}; rejects with an error whose `code` is a key of AI_ERRORS.
 */
export async function loadSession(base, progress, deps = {}) {
  const env = {
    // no-cache: ask the server (a cheap 304 when unchanged) rather than reuse
    // the browser's own copy, which GitHub Pages keeps for ten minutes.
    fetch: (u) => fetch(u, { cache: 'no-cache' }),
    caches: globalThis.caches,
    importRuntime: (u) => import(u),
    importSecond: null,
    URL: globalThis.URL,
    digest: sha256Hex,
    model: MODEL,
    second: SECOND,
    runtime: RUNTIME,
    // One thread, always. Without cross-origin isolation (GitHub Pages) the
    // runtime is single-threaded anyway; with it, extra threads would put
    // several cores at full load for one image and spin laptop fans up.
    threads: 1,
    skip: '',
    tight: true,
    ...deps,
  };
  const M = env.model;
  const R = env.runtime;
  const S = env.second;
  const url = (p) => new URL(p, base).href;
  const store = await openStore(env);
  store.checked = url(CHECKED);
  let stage = 'download';
  let ort = null;
  let wasm = null;
  let model = null;
  // The second model's bytes, held only while they cannot be stored.
  let held = null;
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
    // The probes' weights (37 and 49 KB), checked the same way. Loaded only
    // here, never with the page.
    let probe = null;
    if (M.probe) {
      const p = await loadChecked(env, store, url(M.probe.path), M.probe);
      wasmCached &&= p.cached;
      stage = 'start';
      probe = parseProbe(new TextDecoder().decode(p.buf));
      stage = 'download';
    }
    const total = M.bytes + (S ? S.bytes : 0);
    // The second model: anything but a broken download leaves the first to run alone.
    let second = null;
    let checked = !S;
    if (S) {
      second = { sg: null, probe: null, session: null, failed: env.skip, here: false };
      // Short of memory with nowhere to keep it, it would have to stay in memory beside the first.
      if (!second.failed && env.tight && store.why) second.failed = 'storage';
      if (!second.failed) {
        try {
          const p = await loadChecked(env, store, url(S.probe.path), S.probe);
          wasmCached &&= p.cached;
          // From the pinned bytes only (a copy of another release is refused).
          const mod = await (env.importSecond ? env.importSecond() : importChecked(env, url(S.code.path), { moduleBytes: S.code.bytes, moduleSha256: S.code.sha256 }));
          const sg = mod.secondModel(SECOND_HELPERS);
          second.probe = sg.parseSecond(new TextDecoder().decode(p.buf));
          second.sg = sg;
          // Read before the first model, so its buffer is gone before that one's.
          const m = await loadModel(env, store, url, S, (k, c) => progress({ stage: 'model', loaded: k, total, cached: c }));
          wasmCached &&= m.cached;
          checked = true;
          if (store.why && env.tight) second.failed = 'storage';
          else if (store.why) held = m.bytes;
        } catch (err) {
          if (err instanceof AiError && (err.code === 'network' || err.code === 'http')) throw err;
          Object.assign(second, { sg: null, failed: isOutOfMemory(err) ? 'memory' : 'runtime', here: isOutOfMemory(err) });
        }
      }
    }
    const m = await loadModel(env, store, url, M, (k, c) => progress({ stage: 'model', loaded: (S ? S.bytes : 0) + k, total, cached: c }));
    model = m.bytes;
    const cached = wasmCached && m.cached;
    // Only a release whose files were all checked here is recorded as such.
    if (checked) await keep(store, store.checked, stamp(M, R, S));
    // Storage gave out after the second was stored; its copy goes (below), and is not fetched mid-run.
    if (second && !second.failed && !held && store.why) second.failed = 'storage';
    stage = 'start';
    progress({ stage: 'prepare', loaded: total, total });
    ort.env.wasm.wasmBinary = wasm;
    ort.env.wasm.numThreads = env.threads;
    ort.env.wasm.proxy = false;
    const session = await ort.InferenceSession.create(model, OPTIONS);
    model = null;
    if (held) {
      // Nothing could be stored, so both stay started. If the second does not
      // fit, the first runs alone; the page then starts a fresh worker.
      const b = held;
      held = null;
      try {
        second.session = await ort.InferenceSession.create(b, OPTIONS);
      } catch (err) {
        second.failed = isOutOfMemory(err) ? 'memory' : 'runtime';
        second.here = true;
        // An abort takes the whole runtime: the next check starts a fresh worker without the second.
        if (/aborted\(/i.test(`${err?.message ?? err}`)) throw Object.assign(new AiError(second.failed), { onlyFirst: second.failed });
      }
    }
    // Reads a model back (from the cache, or downloaded again if the cache lost
    // it) and starts it. For src/siglip.js, which releases sessions between runs.
    const reopen = async (which, report) => {
      const X = which === 'second' ? S : M;
      let step = 'download';
      try {
        let r = await loadModel(env, store, url, X, (k, c) => report({ stage: 'model', loaded: k, total: X.bytes, cached: c }), true);
        if (!r.cached) await keep(store, store.checked, stamp(M, R, S));
        step = 'start';
        report({ stage: 'prepare', loaded: X.bytes, total: X.bytes });
        const b = r.bytes;
        r = null;
        return await ort.InferenceSession.create(b, OPTIONS);
      } catch (err) {
        if (err instanceof AiError) throw err;
        throw new AiError(isOutOfMemory(err) ? 'memory' : step === 'download' ? 'network' : 'runtime');
      } finally {
        // The cache lost the model and could not take it back: nothing is kept
        // now, so a device short of memory runs the first model alone and keeps
        // it started, rather than download both again for every photo.
        if (store.why && out.saved) {
          Object.assign(out, { saved: false, note: AI_NOTES[store.why] });
          if (second && !second.failed && env.tight) second.failed = 'storage';
        }
      }
    };
    const out = { ort, session, probe, second, reopen, cached, saved: !store.why, tight: env.tight, note: store.why ? AI_NOTES[store.why] : '' };
    return out;
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (isOutOfMemory(err)) throw new AiError('memory');
    throw new AiError(stage === 'download' ? 'network' : 'runtime');
  } finally {
    // The runtime has copied the model and its binary into its own memory, or
    // failed: either way drop ours.
    model = null;
    wasm = null;
    held = null;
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
    // Decoded at native size, pixel for pixel, as PREPROCESS.md asks, up to
    // the app's large-photo cap (MAX_CANVAS_PIXELS, 16 MP, under Safari's
    // canvas limit; it also bounds this buffer at 64 MB). PREPROCESS.md does
    // not cover larger photos: those are drawn reduced to 16 MP by the
    // browser's own filter, and both the centre view and the four tiles come
    // from that reduced copy, so their tiles see a wider area at less detail
    // than in training.
    const fit = fitCanvas(bmp.width, bmp.height);
    cv = new env.OffscreenCanvas(fit.w, fit.h);
    const cx = cv.getContext('2d', { willReadFrequently: true });
    if (!cx) throw new Error('This browser cannot draw the image for the check.');
    cx.imageSmoothingQuality = 'high';
    // Transparent pixels go on white, as in training (degrade.py composites
    // alpha on white before re-saving); left transparent they would read as
    // black or as whatever colour the file hid under them.
    cx.fillStyle = '#ffffff';
    cx.fillRect(0, 0, fit.w, fit.h);
    cx.drawImage(bmp, 0, 0, fit.w, fit.h);
    return { data: cx.getImageData(0, 0, fit.w, fit.h).data, w: fit.w, h: fit.h, ow: bmp.width, oh: bmp.height };
  } finally {
    // Free the decoded photo and the canvas backing store now, also when
    // drawing failed: Safari counts canvas memory per page and is slow to
    // collect it, and the worker lives on for the next photo.
    bmp.close();
    if (cv) { cv.width = 0; cv.height = 0; }
  }
}

/**
 * Runs the model on the five views (centre first, then the four tiles) one
 * after another, as it takes batch 1, and scores the features with `probe`.
 * Each view's RGB and tensor are dropped as soon as it has run, and only the
 * four 1,153-number blocks of the outputs are kept, so at most one input and
 * one set of outputs is alive at a time. `rgbViews` is emptied as it goes.
 * Resolves to {score, threshold, flagged, logit}; `logit` is the plain
 * Community Forensics logit of the centre view, kept only as a feature.
 */
export async function scoreViews(ort, session, probe, rgbViews, onView = () => {}) {
  const name = session.inputNames[0];
  const blocks = [];
  for (let i = 0; i < rgbViews.length; i++) {
    let input = new ort.Tensor('float32', toTensor(rgbViews[i]), [1, 3, CROP, CROP]);
    rgbViews[i] = null;
    const out = await session.run({ [name]: input });
    input.dispose?.();
    input = null;
    const pick = (k) => {
      if (!out[k]) throw new Error(`the model has no ${k} output`);
      return out[k].data;
    };
    blocks.push(viewBlock({ cls6: pick('cls6'), cls9: pick('cls9'), cls12: pick('cls12'), logit: pick('logits')[0] }));
    for (const k of Object.keys(out)) out[k].dispose?.();
    onView(i + 1, rgbViews.length);
  }
  const x = features(blocks[0], blocks.slice(1));
  const score = probeScore(x, probe);
  return { score, threshold: probe.threshold, flagged: score >= probe.threshold, logit: blocks[0][VIEW_DIM - 1] };
}

// For src/siglip.js, which imports nothing.
export const SECOND_HELPERS = { BILINEAR, resizeCropRGB, roundHalfEven, unpack, probeScore, scoreViews, isOutOfMemory, SECOND_NOTES };

async function handle({ id, blob, base, skip, tight }) {
  const progress = (p) => self.postMessage({ id, type: 'progress', ...p });
  let stage = 'load';
  let s = null;
  try {
    const t0 = performance.now();
    const { fresh, ready: loading } = sharedSession(base, progress, { skip: skip || '', tight: tight !== false });
    s = await loading;
    const t1 = performance.now();
    const S = s.second;
    const two = !!(S && S.sg && !S.failed);
    const n = two ? 6 : 5;
    const extra = { cached: !fresh || s.cached, saved: s.saved };
    progress({ stage: 'infer', loaded: 0, total: n });
    stage = 'image';
    let px = await pixels(blob);
    // Judged on the photo as it is, not after the 16 MP cap: a long strip is not small.
    const small = sizeNote(px.ow, px.oh);
    // The views are cut before the decoded photo (up to 64 MB) is let go.
    let L = longImage(px.data, px.w, px.h, 4);
    const rgb = [centreRGB(px.data, px.w, px.h, 4, L), ...tilesRGB(px.data, px.w, px.h, 4)];
    const sg = two ? S.sg.siglipRGB(L) : null;
    px = null;
    L = null;
    stage = 'run';
    const onView = (k) => progress({ stage: 'infer', loaded: k, total: n });
    // The page keeps the first model's result in case the second ends the worker.
    const onSecond = (r) => progress({ stage: 'infer', loaded: 5, total: n, second: true, first: { ...r, ...extra, note: [s.note, small].filter(Boolean).join(' '), timings: { load: t1 - t0, infer: performance.now() - t1 } } });
    let r;
    if (two) r = await S.sg.scoreBoth(s, rgb, sg, progress, onView, onSecond);
    else {
      if (!s.session) s.session = await s.reopen('first', progress);
      r = await scoreViews(s.ort, s.session, s.probe, rgb, onView);
      if (S) r = { ...r, onlyFirst: S.failed || 'runtime', note: SECOND_NOTES[S.failed] || SECOND_NOTES.runtime, restart: S.here };
    }
    const t2 = performance.now();
    const note = [s.note, r.note, small].filter(Boolean).join(' ');
    self.postMessage({ id, type: 'result', ...r, ...extra, saved: s.saved, note, timings: { load: t1 - t0, infer: t2 - t1 } });
  } catch (err) {
    const code = err instanceof AiError ? err.code : isOutOfMemory(err) ? 'memory' : stage === 'image' ? 'image' : 'runtime';
    // Anything but an unreadable photo may leave the runtime unusable: the
    // page then ends this worker, which frees its memory, and the next try
    // starts clean (without the second model, if that one failed here).
    const failed = err?.onlyFirst || (s?.second?.here ? s.second.failed : '');
    self.postMessage({ id, type: 'error', code, fatal: stage !== 'image' || code === 'memory', onlyFirst: failed });
  }
}

// Started once per worker, however often this module is evaluated.
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope && !self.aiSignalStarted) {
  self.aiSignalStarted = true;
  let queue = Promise.resolve();
  self.onmessage = (e) => { queue = queue.then(() => handle(e.data)); };
}
