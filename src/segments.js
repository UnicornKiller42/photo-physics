// Straight line segment detection, after the region-growing idea of
// LSD (Grompone von Gioi, Jakubowicz, Morel & Randall, IEEE TPAMI 2010):
// pixels whose gradients point the same way and touch each other form a
// thin region; a long, thin region is a line segment. This version skips
// LSD's a-contrario validation and uses fixed thresholds instead.

const TAU = (22.5 * Math.PI) / 180; // angle tolerance for growing a region

/** Luminance of RGBA pixel data as a Float32Array. */
export function toGray(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  }
  return g;
}

/** Separable Gaussian blur, sigma in pixels. */
export function blur(src, w, h, sigma) {
  return drain(blurSteps(src, w, h, sigma));
}

// Rows per step of the generators below: about a millisecond of work at the
// working size of line detection on a laptop.
const BAND = 64;

/** Runs a generator of steps to its end and returns its result. */
function drain(steps) {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** blur in steps of BAND rows: yields between them, returns the result. */
export function* blurSteps(src, w, h, sigma) {
  if (!(sigma > 0)) return Float32Array.from(src);
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(r * 2 + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); sum += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const acc = new Float64Array(w);
  for (let y = 0; y < h; y += BAND) { blurRows(src, tmp, w, y, Math.min(h, y + BAND), k, r, acc); yield; }
  for (let y = 0; y < h; y += BAND) { blurCols(tmp, out, w, h, y, Math.min(h, y + BAND), k, r, acc); yield; }
  return out;
}

// Both passes add the same products in the same order as the plain loop
// (a = 0; a += k[i + r] * pixel, for i from -r to r), in doubles, so the
// output is identical to the bit. Edges are clamped (repeat the border
// pixel); the interior needs no clamp. The sums of one row are kept in
// `acc` and built tap by tap, which walks memory in order. Each pass does
// the output rows from y0 up to y1.
function blurRows(src, tmp, w, y0, y1, k, r, acc) {
  const xa = Math.min(r, w), xb = Math.max(xa, w - r);
  for (let y = y0; y < y1; y++) {
    const row = y * w;
    for (let x = 0; x < xa; x++) tmp[row + x] = clampTap(src, row, x, w, k, r);
    if (xb > xa) {
      const k0 = k[0];
      for (let x = xa, p = row; x < xb; x++, p++) acc[x] = 0 + k0 * src[p];
      for (let i = 1; i <= 2 * r; i++) {
        const kv = k[i];
        for (let x = xa, p = row + i; x < xb; x++, p++) acc[x] += kv * src[p];
      }
      for (let x = xa; x < xb; x++) tmp[row + x] = acc[x];
    }
    for (let x = xb; x < w; x++) tmp[row + x] = clampTap(src, row, x, w, k, r);
  }
}

function clampTap(src, row, x, w, k, r) {
  let a = 0;
  for (let i = -r; i <= r; i++) a += k[i + r] * src[row + Math.min(w - 1, Math.max(0, x + i))];
  return a;
}

function blurCols(tmp, out, w, h, y0, y1, k, r, acc) {
  for (let y = y0; y < y1; y++) {
    const row = y * w;
    for (let i = -r; i <= r; i++) {
      const kv = k[i + r];
      const src = Math.min(h - 1, Math.max(0, y + i)) * w;
      if (i === -r) for (let x = 0; x < w; x++) acc[x] = 0 + kv * tmp[src + x];
      else for (let x = 0; x < w; x++) acc[x] += kv * tmp[src + x];
    }
    for (let x = 0; x < w; x++) out[row + x] = acc[x];
  }
}

/**
 * Detect line segments in a grey image.
 * @param {Float32Array} gray luminance, 0..255
 * @param {number} w
 * @param {number} h
 * @param {{minLength?: number, minMag?: number}} [opt]
 * @returns {Array<{a:{x,y}, b:{x,y}, length:number, width:number}>}
 */
export function detectSegments(gray, w, h, opt = {}) {
  return drain(segmentSteps(gray, w, h, opt));
}

/**
 * detectSegments in steps of about a millisecond each on a laptop: a
 * generator that yields between steps and returns the segments, so a caller
 * can let the page respond in between. Same result, to the bit.
 */
export function* segmentSteps(gray, w, h, opt = {}) {
  const minLength = opt.minLength ?? Math.max(20, Math.round(Math.max(w, h) * 0.025));
  const minMag = opt.minMag ?? 5.2; // LSD's default: q = 2 at 22.5 degrees
  const img = yield* blurSteps(gray, w, h, 0.8);

  // 2x2 gradient, as in LSD; values sit at pixel corners.
  const mag = new Float32Array(w * h);
  const ang = new Float32Array(w * h);
  for (let y = 0; y < h - 1; y += BAND) { gradient(img, w, y, Math.min(h - 1, y + BAND), minMag, mag, ang); yield; }

  // Seeds in order of decreasing gradient magnitude (coarse bucket sort,
  // in increasing pixel order within a bucket).
  const BINS = 1024;
  let maxMag = 0;
  for (let i0 = 0; i0 < mag.length; i0 += SORT_STEP) {
    const i1 = Math.min(mag.length, i0 + SORT_STEP);
    for (let i = i0; i < i1; i++) if (mag[i] > maxMag) maxMag = mag[i];
    yield;
  }
  const { order, start } = yield* bucketSortSteps(mag, minMag, maxMag, BINS);
  yield;

  const used = new Uint8Array(w * h);
  const segs = [];
  const stack = new Int32Array(w * h); // each pixel enters a region once
  const region = new Int32Array(w * h);
  let grown = 0; // pixels taken into regions since the last step
  for (let b = BINS - 1; b >= 0; b--) {
    for (let o = start[b]; o < start[b + 1]; o++) {
      const seed = order[o];
      if (used[seed]) continue;
      const n = grow(seed, w, h, mag, ang, minMag, used, stack, region);
      grown += n;
      if (grown >= 1 << 14) { grown = 0; yield; }
      if (n < minLength * 0.75) continue;
      const seg = fitSegment(region, n, w, mag);
      if (seg && seg.length >= minLength && seg.length >= seg.width * 5) segs.push(seg);
    }
  }
  return segs;
}

/**
 * Grows a region of neighbours with a similar level-line angle from `seed`,
 * marking them in `used`. The region's pixels are region[0] to region[n - 1],
 * in the order they were taken; returns n.
 */
function grow(seed, w, h, mag, ang, minMag, used, stack, region) {
  let top = 0, n = 0;
  stack[top++] = seed;
  used[seed] = 1;
  let sx = Math.cos(ang[seed]), sy = Math.sin(ang[seed]);
  let theta = ang[seed];
  while (top > 0) {
    const p = stack[--top];
    region[n++] = p;
    const px = p % w, py = (p - px) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = py + dy;
      if (ny < 0 || ny >= h - 1) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = px + dx;
        if (nx < 0 || nx >= w - 1) continue;
        const q = ny * w + nx;
        if (used[q] || !(mag[q] > minMag)) continue; // NaN too
        let d = Math.abs(ang[q] - theta);
        if (d > Math.PI) d = 2 * Math.PI - d;
        if (d > TAU) continue;
        used[q] = 1;
        stack[top++] = q;
        sx += Math.cos(ang[q]);
        sy += Math.sin(ang[q]);
        theta = Math.atan2(sy, sx);
      }
    }
  }
  return n;
}

/**
 * Gradient magnitude and level-line angle at the pixel corners. The angle is
 * only read where the magnitude is above minMag, so it is only computed
 * there (elsewhere it stays 0). Rows y0 up to y1 (at most h - 1).
 */
function gradient(img, w, y0, y1, minMag, mag, ang) {
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      const A = img[i], B = img[i + 1], C = img[i + w], D = img[i + w + 1];
      const gx = (B + D - A - C) / 2;
      const gy = (C + D - A - B) / 2;
      const m = magnitude(gx, gy);
      mag[i] = m;
      if (m > minMag) ang[i] = Math.atan2(gx, -gy); // level-line angle
    }
  }
}

/**
 * Math.fround(Math.hypot(gx, gy)), the value mag holds, but cheaper: the
 * square root of the sum of squares is within a few double ulps of hypot,
 * so when both ends of a 1e-12 band around it round to the same float the
 * float is hypot's too. Otherwise (about 1 pixel in 20 000, and NaN) fall
 * back to hypot itself.
 */
function magnitude(gx, gy) {
  const s = Math.sqrt(gx * gx + gy * gy);
  const f = Math.fround(s);
  if (Math.fround(s * (1 - 1e-12)) === f && Math.fround(s * (1 + 1e-12)) === f) return f;
  return Math.fround(Math.hypot(gx, gy));
}

/** Pixels with mag above minMag by bucket of mag / maxMag; bucket b is
 *  order[start[b]] up to order[start[b + 1]], pixels in increasing order. */
// Pixels per step of the seed sort: a few hundred microseconds on a laptop.
const SORT_STEP = 1 << 17;

/** The bucket sort of the seeds as a generator that yields every SORT_STEP
 *  pixels of each pass. */
function* bucketSortSteps(mag, minMag, maxMag, bins) {
  const n = mag.length;
  const bin = new Int16Array(n).fill(-1);
  const start = new Int32Array(bins + 1);
  let count = 0;
  for (let i0 = 0; i0 < n; i0 += SORT_STEP) {
    const i1 = Math.min(n, i0 + SORT_STEP);
    for (let i = i0; i < i1; i++) {
      if (mag[i] > minMag) {
        const b = Math.min(bins - 1, Math.floor((mag[i] / maxMag) * bins));
        bin[i] = b;
        start[b + 1]++;
        count++;
      }
    }
    yield;
  }
  for (let b = 0; b < bins; b++) start[b + 1] += start[b];
  const order = new Int32Array(count);
  const fill = start.slice(0, bins);
  for (let i0 = 0; i0 < n; i0 += SORT_STEP) {
    const i1 = Math.min(n, i0 + SORT_STEP);
    for (let i = i0; i < i1; i++) if (bin[i] >= 0) order[fill[bin[i]]++] = i;
    yield;
  }
  return { order, start };
}

/** Principal axis of a pixel region, weighted by gradient magnitude. */
function fitSegment(region, n, w, mag) {
  // mag[p] belongs to the corner shared by pixels p, p + 1, p + w and
  // p + w + 1, which is (x + 1, y + 1) when pixel x covers x to x + 1.
  let sw = 0, mx = 0, my = 0;
  for (let j = 0; j < n; j++) {
    const p = region[j];
    const x = (p % w) + 1, y = Math.floor(p / w) + 1, m = mag[p];
    sw += m; mx += m * x; my += m * y;
  }
  mx /= sw; my /= sw;
  let cxx = 0, cyy = 0, cxy = 0;
  for (let j = 0; j < n; j++) {
    const p = region[j];
    const x = (p % w) + 1 - mx, y = Math.floor(p / w) + 1 - my, m = mag[p];
    cxx += m * x * x; cyy += m * y * y; cxy += m * x * y;
  }
  const t = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const ux = Math.cos(t), uy = Math.sin(t);
  let lo = Infinity, hi = -Infinity, wsum = 0;
  for (let j = 0; j < n; j++) {
    const p = region[j];
    const x = (p % w) + 1 - mx, y = Math.floor(p / w) + 1 - my;
    const s = x * ux + y * uy;
    if (s < lo) lo = s;
    if (s > hi) hi = s;
    wsum += Math.abs(-x * uy + y * ux);
  }
  const length = hi - lo;
  const width = Math.max(1, (2 * wsum) / n);
  // A region that is long but sparse (a curve or texture) is not a line.
  if (n < length * 0.7) return null;
  return {
    a: { x: mx + ux * lo, y: my + uy * lo },
    b: { x: mx + ux * hi, y: my + uy * hi },
    length,
    width,
  };
}
