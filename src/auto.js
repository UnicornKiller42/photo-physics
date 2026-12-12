// The automatic pass that runs when an image opens: straight-line structure
// (lens distortion, vanishing points and horizon) and grain in smooth areas.
// Browser glue around the pure modules segments.js, lens.js, vanish.js and
// grain.js.

import { segmentSteps } from './segments.js';
import { groupSteps, horizonSteps } from './vanish.js';
import { BLOCK, grainGrid, grainRow, grainResult, rowSpan, readPixels } from './grain.js';
import { distortionSteps, undistortSegments, distort } from './lens.js';
import { fitCanvas, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } from './canvas.js';

const LINE_SIDE = 1024; // working size for line detection
// Larger images are measured on a reduced copy: Safari refuses bigger canvases.
const MAX_GRAIN_PIXELS = MAX_CANVAS_PIXELS;

// Let the checklist paint before the next stage: wait for a frame, then a
// task after it, as setTimeout(0) alone may run before anything is drawn.
// requestAnimationFrame does not fire in hidden tabs, so a plain timer takes
// over after 100 ms.
const tick = () => new Promise((resolve) => {
  let done = false, timer = 0;
  const go = () => { if (done) return; done = true; clearTimeout(timer); setTimeout(() => { taskStart = now(); resolve(); }, 0); };
  timer = setTimeout(go, 100);
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(go);
});

// Thrown when another photo has opened; startAuto drops the result silently.
const superseded = () => new Error('superseded');

/**
 * Shrinks an image to lw x lh grey with a Lanczos-3 filter widened to the
 * shrink ratio, computed as Pillow's LANCZOS resize does it (8-bit fixed
 * point, colour channels apart, across first, rounded between the passes),
 * then turned grey. The thresholds of the line checks were tuned on images
 * shrunk that way, and line detection is sensitive to small differences in
 * the shrunk image, so the app does not use the browser's canvas downscale,
 * which differs between browsers and from other tools. Rows are fed in
 * strips, so the full-size image never has to be held at once.
 * @param {number} w full width
 * @param {number} h full height
 * @param {number} lw output width
 * @param {number} lh output height
 * @returns {{rows: (rgba: ArrayLike<number>, y0: number, n: number) => void, result: () => Float32Array, resultSteps: () => Generator<void, Float32Array>}}
 */
export function shrinker(w, h, lw, lh) {
  const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
  const lanczos = (x) => (x >= -3 && x < 3 ? sinc(x) * sinc(x / 3) : 0);
  // Taps for each output pixel along one axis: first source index, and
  // fixed-point weights packed in one array (those of output pixel i at
  // wts[at[i]] up to wts[at[i + 1]]).
  const taps = (n, m) => {
    const scale = n / m, f = Math.max(1, scale), support = 3 * f;
    const first = new Int32Array(m), at = new Int32Array(m + 1), all = [];
    for (let i = 0; i < m; i++) {
      const c = (i + 0.5) * scale;
      const x0 = Math.max(0, Math.trunc(c - support + 0.5)), x1 = Math.min(n, Math.trunc(c + support + 0.5));
      const k = new Float64Array(x1 - x0);
      let sum = 0;
      for (let x = x0; x < x1; x++) sum += (k[x - x0] = lanczos((x - c + 0.5) / f));
      for (let j = 0; j < k.length; j++) {
        const v = sum ? k[j] / sum : k[j];
        all.push(Math.trunc(v < 0 ? v * ONE - 0.5 : v * ONE + 0.5));
      }
      first[i] = x0;
      at[i + 1] = all.length;
    }
    return { first, at, wts: Float64Array.from(all) };
  };
  const tx = taps(w, lw), ty = taps(h, lh);
  const mid = new Uint8Array(h * lw * 3); // rows filtered across, not yet down
  // The rows filtered down, turned grey: yields after every 16 of them.
  function* resultSteps() {
    const out = new Float32Array(lw * lh);
    for (let i = 0; i < lh; i++) {
      down(mid, lw, ty.first[i] * lw * 3, ty.at[i], ty.at[i + 1], ty.wts, out, i * lw);
      if ((i & 15) === 15) yield;
    }
    return out;
  }
  return {
    rows(rgba, y0, n) {
      for (let r = 0; r < n; r++) across(rgba, r * w * 4, mid, (y0 + r) * lw * 3, lw, tx.first, tx.at, tx.wts);
    },
    result() {
      const steps = resultSteps();
      for (;;) { const r = steps.next(); if (r.done) return r.value; }
    },
    /** result() as a generator of steps, for lineGray. */
    resultSteps,
  };
}

// The inner loops of shrinker, one row per call. They live at the top level
// so the engine optimises them once for every photo, not inside a fresh
// closure each time.
const BITS = 22; // Pillow's PRECISION_BITS for 8-bit images
const ONE = 2 ** BITS, HALF = 2 ** (BITS - 1), TOP = 255 * ONE;
// min(255, max(0, floor(v / ONE))) for the whole number v, without the calls.
const clip8 = (v) => (v < 0 ? 0 : v >= TOP ? 255 : (v / ONE) | 0);
// Grey in single precision, step by step, so the result is the same to the bit everywhere.
const f32 = Math.fround, R = f32(0.299), G = f32(0.587), B = f32(0.114);

/** One row filtered across: rgba from index src into mid from index o. */
function across(rgba, src, mid, o, lw, first, at, wts) {
  for (let i = 0; i < lw; i++, o += 3) {
    let a0 = HALF, a1 = HALF, a2 = HALF;
    for (let j = at[i], e = at[i + 1], p = src + first[i] * 4; j < e; j++, p += 4) {
      const kj = wts[j];
      a0 += kj * rgba[p]; a1 += kj * rgba[p + 1]; a2 += kj * rgba[p + 2];
    }
    mid[o] = clip8(a0); mid[o + 1] = clip8(a1); mid[o + 2] = clip8(a2);
  }
}

/** One output row filtered down from mid (taps j0 to e, from index p0), turned grey into out from index o. */
function down(mid, lw, p0, j0, e, wts, out, o) {
  const row = lw * 3;
  for (let x = 0; x < lw; x++, p0 += 3) {
    let a0 = HALF, a1 = HALF, a2 = HALF;
    for (let j = j0, p = p0; j < e; j++, p += row) {
      const kj = wts[j];
      a0 += kj * mid[p]; a1 += kj * mid[p + 1]; a2 += kj * mid[p + 2];
    }
    out[o + x] = f32(f32(f32(R * clip8(a0)) + f32(G * clip8(a1))) + f32(B * clip8(a2)));
  }
}

// Longest stretch the pass runs before it lets the page respond (taps,
// the sheet, the spinner): a phone takes several times as long as a laptop,
// so this keeps its tasks near 100 ms and a laptop's well under 50.
const SLICE_MS = 20;
const now = typeof performance === 'object' && performance && typeof performance.now === 'function'
  ? () => performance.now() : () => Date.now();
// When the task running now began, as near as this module knows: set
// whenever its work resumes after handing the page back.
let taskStart = now();
// A message, not a timer: hidden tabs slow chained timers to one a second.
const yieldTask = () => new Promise((resolve) => {
  const go = () => { taskStart = now(); resolve(); };
  if (typeof MessageChannel !== 'function') { setTimeout(go, 0); return; }
  const ch = new MessageChannel();
  ch.port1.onmessage = () => { ch.port1.close(); go(); };
  ch.port2.postMessage(0);
});
// Has the work run SLICE_MS since the page last had a turn?
const due = () => now() - taskStart > SLICE_MS;
/** Lets the page respond, then stops if another photo has opened. */
async function breathe(stale) {
  await yieldTask();
  if (stale()) throw superseded();
}
/** Runs a generator of steps (segmentSteps and the like) to its end,
 *  letting the page respond whenever SLICE_MS have gone by; its result. */
async function runSteps(steps, stale) {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    if (due()) await breathe(stale);
  }
}

/** The working-size grey image for line detection: the full-size pixels,
 *  read in strips at 1:1 (no resampling by the browser), then shrunk. A
 *  60 MP photo takes about a second of work here, so the loop hands the
 *  page back every SLICE_MS instead of freezing it until done. A photo
 *  wider than MAX_CANVAS_SIDE is read in column tiles, put back together
 *  row by row: Chrome and Firefox refuse a wider canvas. */
export async function lineGray(img, w, h, lw, lh, stale = () => false) {
  const shrink = shrinker(w, h, lw, lh);
  const strip = Math.max(1, Math.min(h, MAX_CANVAS_SIDE, Math.floor(2.5e5 / w)));
  const tile = Math.min(w, MAX_CANVAS_SIDE);
  const joined = tile < w ? new Uint8ClampedArray(w * strip * 4) : null;
  const cv = document.createElement('canvas');
  cv.width = tile;
  cv.height = strip;
  try {
    const g = cv.getContext('2d', { willReadFrequently: true });
    if (!g) throw new Error('canvas unavailable');
    g.imageSmoothingEnabled = false;
    for (let y0 = 0; y0 < h; y0 += strip) {
      const n = Math.min(strip, h - y0);
      if (!joined) {
        g.clearRect(0, 0, w, strip);
        g.drawImage(img, 0, y0, w, n, 0, 0, w, n);
        shrink.rows(g.getImageData(0, 0, w, n).data, y0, n);
      } else {
        for (let x0 = 0; x0 < w; x0 += tile) {
          const tw = Math.min(tile, w - x0);
          g.clearRect(0, 0, tile, strip);
          g.drawImage(img, x0, y0, tw, n, 0, 0, tw, n);
          const part = g.getImageData(0, 0, tw, n).data;
          for (let r = 0; r < n; r++) joined.set(part.subarray(r * tw * 4, (r + 1) * tw * 4), (r * w + x0) * 4);
        }
        shrink.rows(joined, y0, n);
      }
      if (due()) await breathe(stale);
    }
  } finally {
    cv.width = 0;
    cv.height = 0;
  }
  return runSteps(shrink.resultSteps(), stale);
}

/** The size the grain pass measures a w x h photo at: within
 *  MAX_GRAIN_PIXELS, and no side over MAX_CANVAS_SIDE, as the copy is drawn
 *  into one canvas (a photo that is not reduced is read in strips of its
 *  full width). sx and sy stay the exact factors per axis. */
export function grainFit(w, h) {
  const fit = fitCanvas(w, h, MAX_GRAIN_PIXELS);
  if (fit.w <= MAX_CANVAS_SIDE && fit.h <= MAX_CANVAS_SIDE) return fit;
  const scale = fit.scale * Math.min(MAX_CANVAS_SIDE / fit.w, MAX_CANVAS_SIDE / fit.h);
  const cw = Math.max(1, Math.min(MAX_CANVAS_SIDE, Math.floor(w * scale)));
  const ch = Math.max(1, Math.min(MAX_CANVAS_SIDE, Math.floor(h * scale)));
  return { w: cw, h: ch, scale, sx: cw / w, sy: ch / h };
}

// Grain is read in bands of block rows of about this many pixels: about
// 20 ms of work each on a laptop.
const GRAIN_BAND_PIXELS = 5e5;

/**
 * Grain in smooth areas, measured band by band: the grey image is never held
 * whole (64 MB at 16 MP, besides the 64 MB of RGBA it came from), and the
 * page gets a turn every SLICE_MS. A photo within MAX_GRAIN_PIXELS is read
 * at 1:1 through a strip canvas, so no canvas the size of the photo is made;
 * a larger one is shrunk once into a canvas of fit.w x fit.h, read in bands.
 * Same result as analyzeGrain(toGray(all pixels)).
 * @param {{w:number, h:number, scale:number}} fit the measuring size
 */
export async function measureGrain(img, fit, stale = () => false) {
  const fw = fit.w, fh = fit.h;
  const { cols, rows } = grainGrid(fw, fh);
  const per = Math.max(1, Math.floor(GRAIN_BAND_PIXELS / (fw * BLOCK)));
  const bandRows = Math.min(fh, per * BLOCK + 5);
  let whole = null, strip = null;
  const blocks = [];
  let total = 0;
  const skips = { colour: 0, pattern: 0 }; // blocks skipped for a channel at 0 or 255 alone, or a fine pixel pattern
  try {
    let g;
    if (rows && fit.scale < 1) {
      whole = document.createElement('canvas');
      whole.width = fw;
      whole.height = fh;
      g = whole.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, fw, fh);
    } else if (rows) {
      strip = document.createElement('canvas');
      strip.width = fw;
      strip.height = bandRows;
      g = strip.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingEnabled = false;
    }
    const gray = new Float32Array(fw * bandRows);
    const clip = new Uint8Array(fw * bandRows); // a channel at 0 or 255
    for (let by = 0; by < rows; by += per) {
      const last = Math.min(rows, by + per) - 1;
      const top = rowSpan(by).y0, n = Math.min(fh, rowSpan(last).y1) - top;
      let rgba;
      if (whole) rgba = g.getImageData(0, top, fw, n).data;
      else {
        g.clearRect(0, 0, fw, bandRows);
        g.drawImage(img, 0, top, fw, n, 0, 0, fw, n);
        rgba = g.getImageData(0, 0, fw, n).data;
      }
      readPixels(rgba, gray, clip, fw * n); // grey as toGray, to the bit
      // A band is about 20 ms of work on a laptop: a turn between its block
      // rows too, as needed (gray and clip hold the band until the next read).
      for (let r = by; r <= last; r++) {
        total += grainRow(gray, fw, top, r, cols, blocks, clip, skips);
        if (due()) await breathe(stale);
      }
    }
  } finally {
    // Up to 16 MP: let its memory go now, not when it is collected, as iOS
    // Safari counts canvas memory against a limit.
    for (const cv of [whole, strip]) if (cv) { cv.width = 0; cv.height = 0; }
  }
  await breathe(stale);
  return grainResult(blocks, cols, rows, total, skips.colour, skips.pattern);
}

/**
 * @param {HTMLImageElement} img
 * @param {number} w natural width
 * @param {number} h natural height
 * @param {(step:string)=>void} [onStep] progress callback
 * @param {()=>boolean} [stale] true once the result is no longer wanted
 *   (another photo opened); the work then stops early and runAuto rejects.
 */
export async function runAuto(img, w, h, onStep = () => {}, stale = () => false) {
  // Each stage fails on its own: a failed grain pass keeps the line results,
  // and the other way round. Only when both fail does runAuto reject.
  onStep('Finding straight edges…');
  await tick();
  // Another photo may have opened during the first paint.
  if (stale()) throw superseded();
  let lines = null, linesError = null;
  try {
    const k = Math.min(1, LINE_SIDE / Math.max(w, h));
    const lw = Math.max(1, Math.round(w * k));
    const lh = Math.max(1, Math.round(h * k));
    const small = await lineGray(img, w, h, lw, lh, stale);
    const found = await runSteps(segmentSteps(small, lw, lh), stale);
    // runSteps only checks when it yields: no progress for a stale run.
    if (stale()) throw superseded();

    onStep('Measuring lens distortion and grouping lines…');
    await tick();
    // Caught below as linesError; the check after the try throws it again.
    if (stale()) throw superseded();
    lines = await runSteps(lineSteps(found, small, lw, lh, w, h), stale);
  } catch (err) {
    linesError = err;
  }

  if (stale()) throw superseded();
  onStep('Measuring grain in smooth areas…');
  await tick();
  if (stale()) throw superseded();
  let grain = null, grainError = null;
  try {
    const fit = grainFit(w, h);
    grain = await measureGrain(img, fit, stale);
    grain.scale = fit.scale; // nominal, for "measured at N% size"
    grain.sx = fit.sx; // exact per axis: photo x = grain x / sx
    grain.sy = fit.sy;
    grain.reduced = fit.scale < 1;
  } catch (err) {
    if (stale()) throw superseded();
    grainError = err;
  }

  if (linesError && grainError) throw linesError;
  return {
    segCount: lines ? lines.segs.length : 0,
    groups: lines ? lines.groups : [],
    horizon: lines ? lines.horizon : { status: 'none', flagged: [], flat: [], errors: [], regions: [], line: null },
    lens: lines ? lines.lens : null,
    grain,
    linesFailed: !!linesError,
    grainFailed: !!grainError,
  };
}

/**
 * The line pass, without the DOM: lens distortion from long edges, then
 * vanishing-point groups and the horizon test, on straightened edges when
 * the lens clearly bends them.
 * @param {Array} found segments detected in the working-size grey image
 * @param {Float32Array} small that grey image
 * @param {number} lw working width
 * @param {number} lh working height
 * @param {number} w full width
 * @param {number} h full height
 * @param {object} [opt] options for autoHorizon
 */
export function analyzeLines(found, small, lw, lh, w, h, opt = {}) {
  const steps = lineSteps(found, small, lw, lh, w, h, opt);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}

/** analyzeLines as a generator of steps of a few milliseconds, for runAuto. */
function* lineSteps(found, small, lw, lh, w, h, opt = {}) {
  // Per axis: runAuto rounds each side of the working image on its own.
  const kx = lw / w, ky = lh / h;
  const segs = found.map((s) => {
    const a = { x: s.a.x / kx, y: s.a.y / ky }, b = { x: s.b.x / kx, y: s.b.y / ky };
    return { a, b, length: Math.hypot(b.x - a.x, b.y - a.y) };
  });
  // k1 is in units of the half-diagonal, so it carries over to full size.
  const lens = yield* distortionSteps(found, lw, lh, { gray: small });
  lens.corrected = lens.significant;
  // With a bent lens, group the straightened edges, then put the results
  // back where the edges are in the photo for drawing.
  yield;
  const work = lens.corrected ? undistortSegments(segs, lens.k1, w, h) : segs;
  const groups = yield* groupSteps(work, w, h);
  yield;
  const horizon = yield* horizonSteps(groups, w, h, opt);
  yield;
  if (lens.corrected) toPhoto(groups, horizon, lens.k1, w, h);
  return { segs, lens, groups, horizon };
}

const grow = (b, p) => {
  b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y);
  b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y);
};

// Points on a box's outline, with where it crosses the centre lines.
function boxEdge(r, w, h) {
  const out = [], c = [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1], [r.x0, r.y0]];
  for (let k = 0; k < 4; k++) {
    const [ax, ay] = c[k], [bx, by] = c[k + 1];
    for (let i = 0; i <= 16; i++) out.push({ x: ax + ((bx - ax) * i) / 16, y: ay + ((by - ay) * i) / 16 });
  }
  if (w / 2 > r.x0 && w / 2 < r.x1) out.push({ x: w / 2, y: r.y0 }, { x: w / 2, y: r.y1 });
  if (h / 2 > r.y0 && h / 2 < r.y1) out.push({ x: r.x0, y: h / 2 }, { x: r.x1, y: h / 2 });
  return out;
}

/** Results computed on undistorted edges, moved back into the photo for
 *  drawing. Vanishing points keep `vph` in corrected coordinates for the
 *  analysis; `vp` becomes where that point appears in the photo. */
export function toPhoto(groups, horizon, k1, w, h) {
  const back = (s) => s.orig || s;
  const where = (vp) => (vp.infinite ? vp : distort(vp, k1, w, h) || { infinite: true, dx: vp.x - w / 2, dy: vp.y - h / 2 });
  for (const g of groups) { g.segments = g.segments.map(back); g.vp = where(g.vp); }
  for (const r of horizon.regions || []) {
    for (const g of r.groups) { g.segments = g.segments.map(back); g.vp = where(g.vp); }
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const g of r.groups) for (const s of g.segments) { grow(box, s.a); grow(box, s.b); }
    // A face's box also holds its upright edge, in no group.
    if (r.kind === 'face') for (const p of boxEdge(r, w, h)) { const d = distort(p, k1, w, h); if (d) grow(box, d); }
    // No edges: keep the box.
    if (box.x0 <= box.x1 && box.y0 <= box.y1) Object.assign(r, box);
  }
  const un = groups.unassigned || [];
  for (let i = 0; i < un.length; i++) un[i] = back(un[i]);
}
