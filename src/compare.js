// Compare with another copy. Lines this photo up with another copy (say from
// a reverse image search), then says which areas differ beyond re-saving,
// what the files say differently, and which copy looks earlier. Pure.
// src/app.js decodes both upright to at most SIDE pixels and runs
// compareCopies in slices (runSliced). The words are at the end
// (compareCard). Loaded on first use.

import { compareThumb, zNorm, blur3, qualityText, cameraName, dateText, TITLE_MAX, gpsText } from './metadata.js';
import { cleanText, clipText, isolate, joinNames } from './plain.js';

/** Long side, in pixels, of each copy as compared. */
export const SIDE = 512;

// Tight crops, under minScale: a fallback band searched only when nothing
// else lines up (turn 0, both directions). `scales` log-spaced sizes from
// minScale up to (not including) ALIGN.minScale, on a `coarse` grid; the best
// `keep` peaks (one per few cells and scale steps) are scored again on a
// `base` grid. Small templates match by chance more often, so a band match is
// a crop only with NCC at or over `crop`, at least `cells` agreeing cells,
// beating the best match more than `apart` of the cut-out's width away (and
// at least `apartMin` base cells, past the peaks' spacing plus re-scoring, so
// a broad peak's shoulders are no rival), and any separate peak nearer than
// that (a repeat a period away), by `margin` on the base grid (repeating
// texture), a cut-out copy spread of at least `flat` times FLAT, and, in
// `fine` x `fine` cells of the cut-out, at least `minDetail` cells with detail
// of their own in both copies (softened spread of `detail` levels or more), of
// which at least `detailShare` match (the cell's own correlation at least
// `local`): one object on a plain background otherwise matches another blob
// to blob. Cells that don't match may be more when they are no more than
// `edit` of them and sit together (one cluster, or a box under `editBox` of
// the cells), as an edit does. A match the usual search follows down under
// ALIGN.minScale must pass the same tests, unless it ends at `usual` or over
// and passes the usual ones.
export const TIGHT = { minScale: 0.2, scales: 12, coarse: 64, base: 128, keep: 24, apart: 0.25, apartMin: 7, margin: 0.05, crop: 0.92, cells: 10, fine: 8, detail: 0.5, local: 0.9, detailShare: 0.75, minDetail: 8, edit: 0.5, editBox: 0.4, usual: 0.45, flat: 2 };

// Lining up. Same shape: the EXIF-thumbnail test (compareThumb). Otherwise a
// search for one copy inside the other: normalised cross-correlation (NCC) on
// a coarse grid at `scales` sizes from minScale to 1, refined on a finer grid.
// Failing that, the tight band (TIGHT).
export const ALIGN = {
  aspect: 0.01, // |log(aspect ratio)| under which the copies have the same shape
  score: 0.35, // compareThumb score at or under which they show the same picture
  cells: 10, // ... or this many of its 16 cells agree (a large edit spoils the score)
  fewCells: 3, // a weaker match whose cells agree this little is no match
  cell: 0.35,
  crop: 0.9, // NCC at or over which a crop is accepted
  none: 0.6, // NCC under which the copies are taken as different photos
  grid: 64,
  fine: 128,
  scales: 17,
  minScale: 0.5,
  whole: 0.985, // a frame within 1.5% of the whole photo is no crop
  tight: TIGHT,
  // A usual crop under `under` of the size must pass a detail test (cropDetail).
  cropDetail: { under: 0.95, floor: 0.15, k: 10 },
};

// The difference map: the overlap on a grid of `grid` pixels (long side), or,
// for a tight crop (under ALIGN.minScale), fewer when the smaller copy's
// overlap has fewer real pixels (not under `minGrid`): blowing a small
// overlap up makes blur look like edits. In
// blocks of `block`. A block differs when its mean residual passes
// max(floor, median + k * 1.4826 * MAD) of all blocks.
export const DIFF = { grid: 256, minGrid: 64, block: 8, floor: 4, k: 6, global: 0.3, maxAreas: 9 };

// Pictures the check can't compare: under MIN_SIDE pixels on the short side,
// or a colour spread (root of summed Y, Cb, Cr variance) under FLAT: a flat
// picture lines up with anything, or nothing.
export const MIN_SIDE = 16;
export const FLAT = 2;
// A copy whose colour (Cb, Cr) spread is under GRAY levels is black and
// white, or nearly: against a colour copy only brightness is compared.
export const GRAY = 1.5;

/** The spread of a copy's colours, in levels (from channels()). */
export function spread(c) {
  let v = 0;
  for (const p of [c.y, c.cb, c.cr]) {
    let m = 0;
    for (let i = 0; i < p.length; i++) m += p[i];
    m /= p.length || 1;
    let ss = 0;
    for (let i = 0; i < p.length; i++) ss += (p[i] - m) * (p[i] - m);
    v += ss / (p.length || 1);
  }
  return Math.sqrt(v);
}

/** The spread of a copy's colour alone (Cb and Cr), in levels. */
export const chromaSpread = (c) => spread({ y: [], cb: c.cb, cr: c.cr });

/** Which copies fail a test: 'this', 'other', 'both' or null. */
const which = (a, b) => (a && b ? 'both' : a ? 'this' : b ? 'other' : null);

const now = typeof performance === 'object' && performance && typeof performance.now === 'function'
  ? () => performance.now() : () => Date.now();

// A message, not a timer: hidden tabs slow chained timers to one a second.
const yieldTask = () => new Promise((resolve) => {
  if (typeof MessageChannel !== 'function') { setTimeout(resolve, 0); return; }
  const ch = new MessageChannel();
  ch.port1.onmessage = () => { ch.port1.close(); resolve(); };
  ch.port2.postMessage(0);
});

/** Runs a step generator, yielding every `sliceMs`; its result, or null once
 *  `stale()`. */
export async function runSliced(steps, stale = () => false, sliceMs = 8) {
  let start = now();
  for (;;) {
    const r = steps.next();
    if (r.done) return stale() ? null : r.value;
    if (now() - start > sliceMs) {
      await yieldTask();
      if (stale()) return null;
      start = now();
    }
  }
}

/** Runs a generator of steps at once; for tests and small inputs. */
export function runNow(steps) {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

// ---------- pixels ----------

/** An ImageData-like {data, width, height} as Y, Cb and Cr planes (0..255);
 *  m marks pixels not fully opaque (or null). */
export function channels(img) {
  const { data, width: w, height: h } = img;
  const n = w * h;
  const y = new Float32Array(n);
  const cb = new Float32Array(n);
  const cr = new Float32Array(n);
  let m = null;
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    if (data[i + 3] < 255) (m ||= new Uint8Array(n))[j] = 1;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    y[j] = 0.299 * r + 0.587 * g + 0.114 * b;
    cb[j] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    cr[j] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  }
  return { w, h, y, cb, cr, m };
}

/** One axis of an area average: for each output cell, its source indices and weights. */
function taps(start, size, n, limit) {
  const step = size / n;
  const idx = [];
  const wt = [];
  const sum = new Float64Array(n);
  for (let o = 0; o < n; o++) {
    const a = start + o * step;
    const b = a + step;
    const i = [];
    const w = [];
    for (let p = Math.floor(a); p < Math.ceil(b) && p < limit; p++) {
      const v = Math.min(p + 1, b) - Math.max(p, a);
      if (v <= 0 || p < 0) continue;
      i.push(p);
      w.push(v);
      sum[o] += v;
    }
    idx.push(i);
    wt.push(w);
  }
  return { idx, wt, sum };
}

/** Area-average a plane's rectangle to ow x oh: resampleArea's numbers
 *  (src/metadata.js) in two faster passes. */
export function resample(plane, w, h, rect, ow, oh) {
  const X = taps(rect.x, rect.w, ow, w);
  const Y = taps(rect.y, rect.h, oh, h);
  // The rows the taps read: rounding in the steps may reach one row past
  // rect.y + rect.h.
  let y0 = h;
  let y1 = 0;
  for (const i of Y.idx) for (const p of i) { if (p < y0) y0 = p; if (p + 1 > y1) y1 = p + 1; }
  if (y1 < y0) y0 = y1;
  const rows = new Float32Array((y1 - y0) * ow);
  for (let y = y0; y < y1; y++) {
    const src = y * w;
    const dst = (y - y0) * ow;
    for (let o = 0; o < ow; o++) {
      const i = X.idx[o];
      const k = X.wt[o];
      let s = 0;
      for (let t = 0; t < i.length; t++) s += plane[src + i[t]] * k[t];
      rows[dst + o] = s;
    }
  }
  const out = new Float32Array(ow * oh);
  for (let o = 0; o < oh; o++) {
    const i = Y.idx[o];
    const k = Y.wt[o];
    for (let x = 0; x < ow; x++) {
      let s = 0;
      for (let t = 0; t < i.length; t++) s += rows[(i[t] - y0) * ow + x] * k[t];
      const ws = X.sum[x] * Y.sum[o];
      out[o * ow + x] = ws ? s / ws : 0;
    }
  }
  return out;
}

function flipX(a, w, h) {
  const out = new Float32Array(a.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) out[row + x] = a[row + w - 1 - x];
  }
  return out;
}

const flipCopy = (c) => ({ w: c.w, h: c.h, y: flipX(c.y, c.w, c.h), cb: flipX(c.cb, c.w, c.h), cr: flipX(c.cr, c.w, c.h), m: c.m && flipX(c.m, c.w, c.h) });

/** A plane turned clockwise by q quarter turns (1, 2 or 3); w and h are the plane's own. */
function turnPlane(a, w, h, q) {
  const out = new Float32Array(a.length);
  if (q === 2) {
    for (let i = 0, n = a.length; i < n; i++) out[n - 1 - i] = a[i];
    return out;
  }
  // A quarter turn: the new picture is h wide and w tall.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) out[q === 1 ? x * h + (h - 1 - y) : (w - 1 - x) * h + y] = a[row + x];
  }
  return out;
}

/** A copy (from channels()) turned clockwise by q quarter turns, a plane per step. */
function* turnSteps(c, q) {
  const odd = q % 2 === 1;
  const out = { w: odd ? c.h : c.w, h: odd ? c.w : c.h };
  for (const k of ['y', 'cb', 'cr']) {
    out[k] = turnPlane(c[k], c.w, c.h, q);
    yield;
  }
  out.m = c.m && turnPlane(c.m, c.w, c.h, q);
  return out;
}
const whole = (c) => ({ x: 0, y: 0, w: c.w, h: c.h });
const WHOLE = { x: 0, y: 0, w: 1, h: 1 };

// ---------- lining up ----------

/**
 * How many of a 4 x 4 grid of cells agree, on the grid compareThumb uses:
 * rect ra of copy a against rect rb of copy b, both in pixels.
 */
const cellsAgree = (a, b, rb, ra = whole(a)) => cellStats(a, b, rb, ra).agree.filter(Boolean).length;

/** Per cell of an n x n grid of cells (on a grid of `long` points): {agree,
 *  tex, local}, tex whether the cell has detail of its own in both copies
 *  (the smaller softened luma spread at least TIGHT.detail levels, so noise
 *  on a plain background, or JPEG block steps and grain in one copy alone,
 *  is no detail), local the two cells' own correlation. */
function cellStats(a, b, rb, ra = whole(a), n = 4, long = 48) {
  const aspect = ra.w / ra.h;
  const gw = aspect >= 1 ? long : Math.max(2 * n, Math.round(long * aspect));
  const gh = aspect >= 1 ? Math.max(2 * n, Math.round(long / aspect)) : long;
  const ga = blur3(resample(a.y, a.w, a.h, ra, gw, gh), gw, gh);
  const gb = blur3(resample(b.y, b.w, b.h, rb, gw, gh), gw, gh);
  const za = zNorm(ga);
  const zb = zNorm(gb);
  const N = n * n;
  const sum = new Float32Array(N);
  const cnt = new Float32Array(N);
  const m = [new Float64Array(N), new Float64Array(N)];
  const m2 = [new Float64Array(N), new Float64Array(N)];
  const mab = new Float64Array(N);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const c = Math.min(n - 1, Math.floor((y / gh) * n)) * n + Math.min(n - 1, Math.floor((x / gw) * n));
      const i = y * gw + x;
      sum[c] += Math.abs(za[i] - zb[i]);
      cnt[c]++;
      m[0][c] += ga[i]; m2[0][c] += ga[i] * ga[i];
      m[1][c] += gb[i]; m2[1][c] += gb[i] * gb[i];
      mab[c] += ga[i] * gb[i];
    }
  }
  const sd = (k, c) => (cnt[c] > 0 ? Math.sqrt(Math.max(0, m2[k][c] / cnt[c] - (m[k][c] / cnt[c]) ** 2)) : 0);
  const cells = Array.from({ length: N }, (_, c) => c);
  return {
    agree: cells.map((c) => cnt[c] > 0 && sum[c] / cnt[c] <= ALIGN.cell),
    tex: cells.map((c) => Math.min(sd(0, c), sd(1, c)) >= TIGHT.detail),
    // Each cell's own correlation: its detail, apart from its level.
    local: cells.map((c) => {
      const d = sd(0, c) * sd(1, c);
      return d > 1e-6 ? (mab[c] / cnt[c] - (m[0][c] / cnt[c]) * (m[1][c] / cnt[c])) / d : 0;
    }),
  };
}

/** Copies of the same shape that show the same picture: B's picture area (bars trimmed), or null. */
function sameTest(a, b) {
  if (Math.abs(Math.log(a.w / a.h / (b.w / b.h))) > ALIGN.aspect) return null;
  const r = compareThumb({ gray: b.y, w: b.w, h: b.h }, { gray: a.y, w: a.w, h: a.h });
  if (r.score == null) return null;
  if (r.score <= ALIGN.score || cellsAgree(a, b, r.rect) >= ALIGN.cells) return r.rect;
  return null;
}

// Grids already made, by copy and size: the searches and their refinements ask again.
const grids = new WeakMap();

/** A copy's grey image area-averaged to `long` cells on its long side, softened. */
function gridOf(c, long) {
  let byLong = grids.get(c);
  if (!byLong) grids.set(c, (byLong = new Map()));
  if (!byLong.has(long)) byLong.set(long, makeGrid(c, long));
  return byLong.get(long);
}

function makeGrid(c, long) {
  const w = c.w >= c.h ? long : Math.max(4, Math.round((long * c.w) / c.h));
  const h = c.w >= c.h ? Math.max(4, Math.round((long * c.h) / c.w)) : long;
  const g = blur3(resample(c.y, c.w, c.h, whole(c), w, h), w, h);
  // Sums and sums of squares, for each window's mean and spread at once.
  const W = w + 1;
  const s = new Float64Array(W * (h + 1));
  const s2 = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let rs = 0;
    let rs2 = 0;
    for (let x = 0; x < w; x++) {
      const v = g[y * w + x];
      rs += v;
      rs2 += v * v;
      s[(y + 1) * W + x + 1] = s[y * W + x + 1] + rs;
      s2[(y + 1) * W + x + 1] = s2[y * W + x + 1] + rs2;
    }
  }
  return { g, w, h, s, s2 };
}

/** Zero mean, unit length; null for a flat patch. */
function normed(a) {
  let m = 0;
  for (const v of a) m += v;
  m /= a.length;
  let ss = 0;
  for (const v of a) ss += (v - m) * (v - m);
  if (ss < 1e-6 * a.length) return null;
  const k = 1 / Math.sqrt(ss);
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = (a[i] - m) * k;
  return out;
}

/** Cells the small copy covers on the big copy's grid at scale s (its width as a share of the big one's). */
function footprint(big, small, grid, s) {
  let sw = Math.round(s * grid.w);
  let sh = Math.round((s * big.w * (small.h / small.w)) / (big.h / grid.h));
  // A rounding cell over the edge still fits.
  if (sw === grid.w + 1) sw = grid.w;
  if (sh === grid.h + 1) sh = grid.h;
  return [sw, sh];
}

function nccAt(grid, sn, sw, sh, ox, oy) {
  const W = grid.w + 1;
  const n = sw * sh;
  const i00 = oy * W + ox;
  const i01 = oy * W + ox + sw;
  const i10 = (oy + sh) * W + ox;
  const i11 = (oy + sh) * W + ox + sw;
  const sum = grid.s[i11] - grid.s[i01] - grid.s[i10] + grid.s[i00];
  const sum2 = grid.s2[i11] - grid.s2[i01] - grid.s2[i10] + grid.s2[i00];
  const spread = sum2 - (sum * sum) / n;
  if (spread < 1e-6 * n) return 0;
  const g = grid.g;
  let dot = 0;
  for (let y = 0; y < sh; y++) {
    const row = (oy + y) * grid.w + ox;
    const srow = y * sw;
    for (let x = 0; x < sw; x++) dot += sn[srow + x] * g[row + x];
  }
  return dot / Math.sqrt(spread);
}

const scaleList = () => Array.from({ length: ALIGN.scales }, (_, i) => ALIGN.minScale + (i * (1 - ALIGN.minScale)) / (ALIGN.scales - 1));

/**
 * Where `small` best sits inside `big`: tries each scale in `scales` at
 * every position, one cell at a time, on a grid of `long` cells. `near`
 * ({rect, r}) keeps positions within r cells of a rect found before.
 * Returns {ncc, s, rect} with rect as shares of big's width and height.
 */
export function* nccSearch(big, small, scales = scaleList(), { long = ALIGN.grid, near = null } = {}) {
  const grid = gridOf(big, long);
  // Each scale comes from a copy twice the grid's size: re-averaging the full
  // pixels per scale costs more than the search.
  const src = Math.max(small.w, small.h) > 2 * long ? gridOf(small, 2 * long) : { g: small.y, w: small.w, h: small.h };
  let best = null;
  for (const s of scales) {
    if (s <= 0 || s > 1.001) continue;
    const [sw, sh] = footprint(big, small, grid, s);
    if (sw < 4 || sh < 4 || sw > grid.w || sh > grid.h) continue;
    const sn = normed(blur3(resample(src.g, src.w, src.h, { x: 0, y: 0, w: src.w, h: src.h }, sw, sh), sw, sh));
    if (!sn) continue;
    let x0 = 0;
    let x1 = grid.w - sw;
    let y0 = 0;
    let y1 = grid.h - sh;
    if (near) {
      const cx = Math.round(near.rect.x * grid.w);
      const cy = Math.round(near.rect.y * grid.h);
      x0 = Math.max(x0, cx - near.r);
      x1 = Math.min(x1, cx + near.r);
      y0 = Math.max(y0, cy - near.r);
      y1 = Math.min(y1, cy + near.r);
    }
    for (let oy = y0; oy <= y1; oy++) {
      for (let ox = x0; ox <= x1; ox++) {
        const v = nccAt(grid, sn, sw, sh, ox, oy);
        if (!best || v > best.ncc) best = { ncc: v, s, rect: { x: ox / grid.w, y: oy / grid.h, w: sw / grid.w, h: sh / grid.h } };
      }
      yield;
    }
  }
  return best;
}

/** A match refined on a grid of `long` cells: +-r cells and +-2 steps of scale
 *  around it, a step being a cell of the template's width. A better match at
 *  the edge of that window is followed a few times more (a crop just under
 *  the scales searched is found at the smallest one). */
function* refine(big, small, found, long, r = 2) {
  let cur = found;
  // The match found may come from another grid: its own score on this one,
  // so that "better" compares like with like.
  // Within a cell either way: this grid's footprint may round a cell larger
  // than the old one's, and a match at the right or bottom edge then has no
  // position of its own. Failing that, the old score with some slack.
  const own = yield* nccSearch(big, small, [cur.s], { long, near: { rect: cur.rect, r: 1 } });
  let slack = 0.02;
  if (own) { cur = own; slack = 0; }
  for (let round = 0; round < 4; round++) {
    const fine = [-2, -1, 0, 1, 2].map((k) => Math.min(1, cur.s + k / long));
    const best = yield* nccSearch(big, small, [...new Set(fine)], { long, near: { rect: cur.rect, r } });
    if (!best || best.ncc < cur.ncc - slack) return cur;
    slack = 0;
    const edge = round < 3 && best.ncc > cur.ncc && Math.abs(best.s - cur.s) > 1.5 / long;
    cur = best;
    if (!edge) return cur;
  }
  return cur;
}

/** The coarse search, refined on the fine grid. */
function* findInside(big, small, scales) {
  const coarse = yield* nccSearch(big, small, scales);
  return coarse && (yield* refine(big, small, coarse, ALIGN.fine));
}

// ---------- tight crops ----------

/** How often the tight band ran (for tests: normal cases never get there). */
export const bandStats = { runs: 0 };

/** The band's sizes: log-spaced from TIGHT.minScale, short of ALIGN.minScale. */
export const tightScales = () => Array.from({ length: TIGHT.scales },
  (_, i) => TIGHT.minScale * Math.pow(ALIGN.minScale / TIGHT.minScale, i / TIGHT.scales));

/** Every position's NCC at each of `scales` on a `long` grid; the best `keep`
 *  peaks, each more than 2 cells or a scale step from a better one. */
function* bandPeaks(big, small, scales, long, keep) {
  const grid = gridOf(big, long);
  const src = Math.max(small.w, small.h) > 2 * long ? gridOf(small, 2 * long) : { g: small.y, w: small.w, h: small.h };
  const all = [];
  for (let k = 0; k < scales.length; k++) {
    const [sw, sh] = footprint(big, small, grid, scales[k]);
    if (sw < 4 || sh < 4 || sw > grid.w || sh > grid.h) continue;
    const sn = normed(blur3(resample(src.g, src.w, src.h, { x: 0, y: 0, w: src.w, h: src.h }, sw, sh), sw, sh));
    if (!sn) continue;
    for (let oy = 0; oy <= grid.h - sh; oy++) {
      for (let ox = 0; ox <= grid.w - sw; ox++) {
        const v = nccAt(grid, sn, sw, sh, ox, oy);
        if (v > 0) all.push({ ncc: v, k, cx: ox + sw / 2, cy: oy + sh / 2, rect: { x: ox / grid.w, y: oy / grid.h, w: sw / grid.w, h: sh / grid.h } });
      }
      yield;
    }
  }
  all.sort((p, q) => q.ncc - p.ncc);
  const kept = [];
  for (const p of all) {
    if (kept.length >= keep) break;
    if (kept.some((q) => Math.abs(q.k - p.k) <= 1 && Math.abs(q.cx - p.cx) <= 2 && Math.abs(q.cy - p.cy) <= 2)) continue;
    kept.push(p);
  }
  return kept;
}

/** How far, in base cells, a rival must sit from a match of `rect`: a
 *  quarter of the cut-out's width, and past the peaks' spacing (2 coarse
 *  cells, 4 base cells) plus re-scoring (2 base cells) and one more
 *  (TIGHT.apartMin), so a broad peak's own shoulders are no rival. Nearer
 *  repeats count through rivalAt's separate peaks. */
const apartOf = (grid, rect) => Math.max(TIGHT.apartMin, TIGHT.apart * rect.w * grid.w);

/** The centre of a match, in base cells of `big`'s base grid. */
const centreOf = (grid, r) => [(r.rect.x + r.rect.w / 2) * grid.w, (r.rect.y + r.rect.h / 2) * grid.h];

/** A match's score on the base grid: the scale it ends at, a cell either way. */
function* baseScore(big, small, m) {
  const r = yield* nccSearch(big, small, [m.s], { long: TIGHT.base, near: { rect: m.rect, r: 1 } });
  return r ? r.ncc : 0;
}

/** Separate peaks nearer than apartOf: beyond re-scoring (this many base
 *  cells from the match) and the best within PEAK cells around them. */
const NEAR_MIN = 2.5;
const PEAK = 2;

/** The best match of `small` at scale s on `big`'s base grid, anywhere far
 *  enough from `m` (apartOf) to be a rival, or nearer as a separate peak of
 *  its own (repeating texture a period away, under apartOf); 0 when there is
 *  none. */
function* rivalAt(big, small, m) {
  const grid = gridOf(big, TIGHT.base);
  const src = Math.max(small.w, small.h) > 2 * TIGHT.base ? gridOf(small, 2 * TIGHT.base) : { g: small.y, w: small.w, h: small.h };
  const [sw, sh] = footprint(big, small, grid, m.s);
  if (sw < 4 || sh < 4 || sw > grid.w || sh > grid.h) return 0;
  const sn = normed(blur3(resample(src.g, src.w, src.h, { x: 0, y: 0, w: src.w, h: src.h }, sw, sh), sw, sh));
  if (!sn) return 0;
  const [tx, ty] = centreOf(grid, m);
  const apart = apartOf(grid, m.rect);
  const W = grid.w - sw + 1;
  const H = grid.h - sh + 1;
  const map = new Float32Array(W * H);
  const dist = (ox, oy) => Math.hypot(ox + sw / 2 - tx, oy + sh / 2 - ty);
  let best = 0;
  for (let oy = 0; oy < H; oy++) {
    for (let ox = 0; ox < W; ox++) {
      const v = nccAt(grid, sn, sw, sh, ox, oy);
      map[oy * W + ox] = v;
      if (v > best && dist(ox, oy) > apart) best = v;
    }
    yield;
  }
  // Nearer: a peak of its own (a broad peak's shoulders are none).
  const r0 = Math.ceil(apart);
  const cx = Math.round(tx - sw / 2);
  const cy = Math.round(ty - sh / 2);
  for (let oy = Math.max(0, cy - r0); oy <= Math.min(H - 1, cy + r0); oy++) {
    for (let ox = Math.max(0, cx - r0); ox <= Math.min(W - 1, cx + r0); ox++) {
      const v = map[oy * W + ox];
      const d = dist(ox, oy);
      if (v <= best || d <= NEAR_MIN || d > apart) continue;
      let top = true;
      for (let dy = -PEAK; dy <= PEAK && top; dy++) {
        for (let dx = -PEAK; dx <= PEAK; dx++) {
          const x = ox + dx;
          const y = oy + dy;
          if ((dx || dy) && x >= 0 && y >= 0 && x < W && y < H && map[y * W + x] > v) { top = false; break; }
        }
      }
      if (top) best = v;
    }
  }
  return best;
}

/** The band in one direction: the best match of `small` inside `big`, its
 *  score on the base grid (base), and the best one far enough from it
 *  (apartOf) on that grid (rival), or null. */
function* tightInside(big, small) {
  const scales = tightScales();
  const peaks = yield* bandPeaks(big, small, scales, TIGHT.coarse, TIGHT.keep);
  const grid = gridOf(big, TIGHT.base);
  const scored = [];
  for (const p of peaks) {
    const near = scales.slice(Math.max(0, p.k - 1), p.k + 2);
    const r = yield* nccSearch(big, small, near, { long: TIGHT.base, near: { rect: p.rect, r: 2 } });
    if (r) scored.push(r);
  }
  if (!scored.length) return null;
  scored.sort((p, q) => q.ncc - p.ncc);
  const top = scored[0];
  const [tx, ty] = centreOf(grid, top);
  const apart = apartOf(grid, top.rect);
  const rival = scored.find((r) => { const [x, y] = centreOf(grid, r); return Math.hypot(x - tx, y - ty) > apart; });
  // Scale and place on the base grid, then on the difference map's grid.
  const fine = yield* refine(big, small, top, TIGHT.base);
  const best = yield* refine(big, small, fine, DIFF.grid, 1);
  // The margin compares base-grid scores alone; the peaks miss repeats a
  // period away, nearer than apartOf.
  const base = yield* baseScore(big, small, best);
  const near = yield* rivalAt(big, small, best);
  return { ...best, base, rival: Math.max(rival ? rival.ncc : 0, near) };
}

/**
 * The tight tests (TIGHT) for a match {ncc, base, rival, s, rect, bigIsA} of
 * one copy inside the other: an alignSteps-like 'crop', or null.
 */
function* tightAccept(a, b, pick) {
  // Under the band's floor a match is too small to trust, right or not.
  if (pick.s < TIGHT.minScale * 0.95) return null;
  if (pick.ncc < TIGHT.crop || pick.base < pick.rival + TIGHT.margin) return null;
  // The cut-out copy is the template: it needs detail, and the cells that
  // agree must be ones with detail of their own in it.
  if (spread(pick.bigIsA ? b : a) < TIGHT.flat * FLAT) return null;
  const p = placed(pick, pick.bigIsA);
  const ra = pixelRect(p.ra, a);
  const rb = pixelRect(p.rb, b);
  if (cellsAgree(a, b, rb, ra) < TIGHT.cells) return null;
  yield;
  // An object on a plain background matches another one blob to blob: most
  // of the cut-out, in finer cells, must have detail that matches its own.
  const f = cellStats(a, b, rb, ra, TIGHT.fine, 12 * TIGHT.fine);
  yield;
  if (!detailMatches(f, 1 - TIGHT.detailShare, TIGHT.minDetail)) return null;
  return { kind: 'crop', mirror: false, ncc: pick.ncc, scale: pick.s, ...p, tight: true };
}

/** Whether the cells that don't match sit together, as one edit does: one
 *  8-connected cluster, or a bounding box under TIGHT.editBox of the n x n
 *  cells. A different object fails cells all over. */
function together(cells, n) {
  let x0 = n;
  let y0 = n;
  let x1 = -1;
  let y1 = -1;
  for (const c of cells) {
    const x = c % n;
    const y = (c - x) / n;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  if ((x1 - x0 + 1) * (y1 - y0 + 1) < TIGHT.editBox * n * n) return true;
  const set = new Set(cells);
  const seen = new Set([cells[0]]);
  const stack = [cells[0]];
  while (stack.length) {
    const c = stack.pop();
    const x = c % n;
    const y = (c - x) / n;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= n || yy >= n) continue;
        const k = yy * n + xx;
        if (set.has(k) && !seen.has(k)) { seen.add(k); stack.push(k); }
      }
    }
  }
  return seen.size === cells.length;
}

/** The fine cells' detail test (cellStats in TIGHT.fine x TIGHT.fine cells):
 *  at least `minDetail` cells with detail of their own in both copies, and of
 *  those, the share that does not match (own correlation under TIGHT.local)
 *  at most `allow`; or up to TIGHT.edit of them, and of the inner ones, when
 *  they sit together, as a clone-stamped or filled-in patch does: the
 *  difference map shows it. */
function detailMatches(f, allow, minDetail = 0) {
  const bad = [];
  let T = 0;
  for (let i = 0; i < f.local.length; i++) {
    if (!f.tex[i]) continue;
    T++;
    if (f.local[i] < TIGHT.local) bad.push(i);
  }
  if (T < minDetail) return false;
  if (!T || bad.length <= allow * T) return true;
  if (bad.length > TIGHT.edit * T || !together(bad, TIGHT.fine)) return false;
  // Inner cells, with detail all around: an edit leaves most of them
  // matching; an object that matches another by its outline alone fails
  // nearly all of them, matching only at its rim.
  const n = TIGHT.fine;
  const isBad = new Set(bad);
  let inner = 0;
  let innerBad = 0;
  for (let i = 0; i < f.local.length; i++) {
    if (!f.tex[i]) continue;
    const x = i % n;
    const y = (i - x) / n;
    let all = true;
    for (let dy = -1; dy <= 1 && all; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < n && yy < n && !f.tex[yy * n + xx]) { all = false; break; }
      }
    }
    if (!all) continue;
    inner++;
    if (isBad.has(i)) innerBad++;
  }
  return innerBad <= TIGHT.edit * inner;
}

/**
 * Tight crops (TIGHT): copy b cut to under ALIGN.minScale of a, or a of b.
 * Steps of a generator; an alignSteps-like 'crop', or null when the band
 * finds nothing it may trust.
 */
export function* tightSteps(a, b) {
  bandStats.runs++;
  const inA = spread(b) >= TIGHT.flat * FLAT ? yield* tightInside(a, b) : null;
  const inB = spread(a) >= TIGHT.flat * FLAT ? yield* tightInside(b, a) : null;
  const picks = [inA && { ...inA, bigIsA: true }, inB && { ...inB, bigIsA: false }].filter(Boolean).sort((x, y) => y.ncc - x.ncc);
  for (const pick of picks) {
    const crop = yield* tightAccept(a, b, pick);
    if (crop) return crop;
  }
  return null;
}

/** Turn "where one copy sits in the other" into the overlap in each and B's frame in A. */
/** b's whole picture in a, when area r of b fills all of a. */
const frameOf = (r) => ({ x: -r.x / r.w, y: -r.y / r.h, w: 1 / r.w, h: 1 / r.h });

function placed(found, bigIsA) {
  const R = found.rect;
  if (bigIsA) return { ra: R, rb: WHOLE, frame: R };
  return { ra: WHOLE, rb: R, frame: frameOf(R) };
}

const nearWhole = (f) => f.x > -0.015 && f.y > -0.015 && f.x + f.w < 1.015 && f.y + f.h < 1.015 &&
  f.w > ALIGN.whole && f.h > ALIGN.whole && f.w < 2 - ALIGN.whole && f.h < 2 - ALIGN.whole;

/**
 * Lines copy b up with copy a (both from channels()). Steps of a generator;
 * the result is {kind, mirror, ncc, scale, ra, rb, frame}: kind 'same' (same
 * picture, same shape), 'mirror', 'crop', 'unsure' or 'none'; ra and rb the
 * overlap in each copy and frame b's whole picture in a, all as shares of
 * each copy's width and height (frame may reach past a's edges).
 */
export function* alignSteps(a, b) {
  const rect = sameTest(a, b);
  yield;
  if (rect) {
    const rb = { x: rect.x / b.w, y: rect.y / b.h, w: rect.w / b.w, h: rect.h / b.h };
    // A slight crop passes the coarse test; on the fine grid a clearly better
    // crop wins.
    const id = { kind: 'same', mirror: false, ncc: 1, scale: 1, ra: WHOLE, rb, frame: frameOf(rb) };
    if (rb.w < 0.99 || rb.h < 0.99) return id; // padding bars were trimmed
    id.rb = WHOLE;
    id.frame = WHOLE;
    const near = Array.from({ length: 4 }, (_, i) => 1 - (i + 1) / ALIGN.grid);
    const self = yield* nccSearch(a, b, [1], { near: { rect: WHOLE, r: 0 } });
    const inA = yield* nccSearch(a, b, near);
    const inB = yield* nccSearch(b, a, near);
    id.ncc = self ? self.ncc : 1;
    let better = [inA && { ...inA, bigIsA: true }, inB && { ...inB, bigIsA: false }]
      .filter((x) => x && x.ncc > id.ncc + 0.01)
      .sort((x, y) => y.ncc - x.ncc)[0];
    if (!better) return id;
    const [big, small] = better.bigIsA ? [a, b] : [b, a];
    const fine = yield* refine(big, small, better, ALIGN.fine);
    better = { ...(yield* refine(big, small, fine, DIFF.grid, 1)), bigIsA: better.bigIsA };
    const p = placed(better, better.bigIsA);
    if (nearWhole(p.frame)) return id;
    return { kind: 'crop', mirror: false, ncc: better.ncc, scale: better.s, ...p };
  }
  // The same picture flipped left to right.
  const flipped = flipCopy(b);
  const mrect = sameTest(a, flipped);
  yield;
  if (mrect) {
    // rb is in the flipped copy; the frame flipped in place is b's own frame,
    // so it comes from the trimmed area just as for an unflipped copy.
    const rb = { x: mrect.x / b.w, y: mrect.y / b.h, w: mrect.w / b.w, h: mrect.h / b.h };
    return { kind: 'mirror', mirror: true, ncc: 1, scale: 1, ra: WHOLE, rb, frame: frameOf(rb) };
  }
  // One copy cut out of the other, in either direction.
  const scales = scaleList();
  const inA = yield* findInside(a, b, scales);
  const inB = yield* findInside(b, a, scales);
  let pick = [inA && { ...inA, bigIsA: true }, inB && { ...inB, bigIsA: false }].filter(Boolean).sort((x, y) => y.ncc - x.ncc)[0];
  if (!pick || pick.ncc < ALIGN.none) return { kind: 'none', mirror: false, ncc: pick ? pick.ncc : 0, scale: null, ra: null, rb: null, frame: null };
  // The winner only, on the difference map's own grid, so its blocks line up.
  pick = { ...(yield* refine(pick.bigIsA ? a : b, pick.bigIsA ? b : a, pick, DIFF.grid, 1)), bigIsA: pick.bigIsA };
  const p = placed(pick, pick.bigIsA);
  // Refining followed the match just under the sizes searched: a strong
  // match whose cells agree goes on to the usual tests.
  const under = pick.s < ALIGN.minScale - 1e-9;
  const usual = under && pick.s >= TIGHT.usual && pick.ncc >= ALIGN.crop &&
    cellsAgree(a, b, pixelRect(p.rb, b), pixelRect(p.ra, a)) >= ALIGN.cells;
  if (under && !usual) {
    // Further under them a small patch fits by chance more often, so the
    // tight tests decide.
    const [big, small] = pick.bigIsA ? [a, b] : [b, a];
    const base = yield* baseScore(big, small, pick);
    const rival = yield* rivalAt(big, small, pick);
    const crop = yield* tightAccept(a, b, { ...pick, base, rival });
    return crop || { kind: 'unsure', mirror: false, ncc: pick.ncc, scale: pick.s, ...p };
  }
  if (pick.ncc < ALIGN.crop) {
    // In between, the cells decide: unrelated pictures may agree broadly but
    // hardly cell by cell.
    const agree = cellsAgree(a, b, pixelRect(p.rb, b), pixelRect(p.ra, a));
    yield;
    if (agree <= ALIGN.fewCells) return { kind: 'none', mirror: false, ncc: pick.ncc, scale: null, ra: null, rb: null, frame: null };
    if (agree < ALIGN.cells) return { kind: 'unsure', mirror: false, ncc: pick.ncc, scale: pick.s, ...p };
  }
  if (nearWhole(p.frame)) return { kind: 'same', mirror: false, ncc: pick.ncc, scale: 1, ra: WHOLE, rb: WHOLE, frame: WHOLE };
  // The cut-out's share of the width or of the height: a crop of the top and
  // bottom alone keeps the whole width.
  if (Math.min(pick.rect.w, pick.rect.h) < ALIGN.cropDetail.under) {
    const ok = cropDetail(a, b, pick, p);
    yield;
    if (!ok) return { kind: 'unsure', mirror: false, ncc: pick.ncc, scale: pick.s, ...p };
  }
  return { kind: 'crop', mirror: false, ncc: pick.ncc, scale: pick.s, ...p };
}

/** The detail test for a usual crop (ALIGN.cropDetail), in TIGHT.fine x
 *  TIGHT.fine cells of the cut-out: of the cells with detail of their own,
 *  the share that does not match (own correlation under TIGHT.local) may be
 *  at most `floor`, or `k` times what the match falls short of 1, or more
 *  when they sit together (detailMatches). An edit that spoils many cells
 *  also lowers the match or sits in one place; one object on a plain
 *  background that matches another by its outline fails all over. */
function cropDetail(a, b, pick, p) {
  const f = cellStats(a, b, pixelRect(p.rb, b), pixelRect(p.ra, a), TIGHT.fine, 12 * TIGHT.fine);
  const { floor, k } = ALIGN.cropDetail;
  return detailMatches(f, Math.max(floor, k * (1 - pick.ncc)));
}

/** alignSteps at once: {kind, mirror, ncc, scale, ra, rb, frame}. */
export const alignCopies = (a, b) => runNow(alignSteps(a, b));

// ---------- the difference map ----------

/** A share-of-size rect as pixels, kept inside the copy. */
function pixelRect(r, c) {
  const x0 = Math.max(0, Math.min(c.w, r.x * c.w));
  const y0 = Math.max(0, Math.min(c.h, r.y * c.h));
  const x1 = Math.max(x0, Math.min(c.w, (r.x + r.w) * c.w));
  const y1 = Math.max(y0, Math.min(c.h, (r.y + r.h) * c.h));
  return { x: x0, y: y0, w: Math.max(1e-3, x1 - x0), h: Math.max(1e-3, y1 - y0) };
}

/** Least-squares gain and offset taking b to a, over the pixels `use` keeps (all without it). */
function fitLevels(a, b, use = null) {
  let n = 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < a.length; i++) if (!use || use[i]) { ma += a[i]; mb += b[i]; n++; }
  if (!n) return [1, 0];
  ma /= n;
  mb /= n;
  let cov = 0;
  let vb = 0;
  for (let i = 0; i < a.length; i++) {
    if (use && !use[i]) continue;
    const d = b[i] - mb;
    cov += d * (a[i] - ma);
    vb += d * d;
  }
  const g = Math.max(0.5, Math.min(2, vb > 1e-3 * n ? cov / vb : 1));
  return [g, ma - g * mb];
}

/** Fit b's levels to a's in place, refitting without pixels the first fit
 *  left far out (a large edit would pull it off). */
function matchLevels(a, b, keep = null) {
  let [g, o] = fitLevels(a, b, keep);
  // The typical misfit, from a histogram of quarter levels.
  const hist = new Uint32Array(256);
  for (let i = 0; i < a.length; i++) hist[Math.min(255, Math.floor(Math.abs(a[i] - (g * b[i] + o)) * 4))]++;
  let med = 0;
  for (let k = 0, seen = 0; k < 256; k++) { seen += hist[k]; if (seen * 2 >= a.length) { med = (k + 0.5) / 4; break; } }
  const far = Math.max(2, 4 * med);
  const use = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) use[i] = (!keep || keep[i]) && Math.abs(a[i] - (g * b[i] + o)) <= far ? 1 : 0;
  [g, o] = fitLevels(a, b, use);
  for (let i = 0; i < b.length; i++) b[i] = g * b[i] + o;
}

const WEIGHT = [1, 0.5, 0.5]; // Y, Cb, Cr: chroma is coarser in a JPEG

const median = (arr) => {
  const s = Float32Array.from(arr).sort();
  const n = s.length;
  return n ? (n % 2 ? s[(n - 1) >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0;
};

/**
 * Block residuals of two copies on one w x h grid ([Y, Cb, Cr] planes, B's
 * levels fitted). Per pixel the smallest difference over B shifted up to one
 * pixel (absorbs misalignment); per block its mean. Returns {res, T, flagged, bw, bh}.
 */
export function* diffSteps(A, B, w, h, { block = DIFF.block, weights = WEIGHT } = {}) {
  const e = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let best = Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          const d = weights[0] * Math.abs(A[0][i] - B[0][j]) + weights[1] * Math.abs(A[1][i] - B[1][j]) + weights[2] * Math.abs(A[2][i] - B[2][j]);
          if (d < best) best = d;
        }
      }
      e[i] = best;
    }
    if ((y & 15) === 15) yield;
  }
  const bw = Math.floor(w / block);
  const bh = Math.floor(h / block);
  const res = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let s = 0;
      for (let y = by * block; y < (by + 1) * block; y++) for (let x = bx * block; x < (bx + 1) * block; x++) s += e[y * w + x];
      res[by * bw + bx] = s / (block * block);
    }
  }
  const med = median(res);
  const mad = median(Array.from(res, (v) => Math.abs(v - med)));
  const T = Math.max(DIFF.floor, med + DIFF.k * 1.4826 * mad);
  const flagged = new Uint8Array(res.length);
  for (let i = 0; i < res.length; i++) flagged[i] = res[i] > T ? 1 : 0;
  return { res, T, flagged, bw, bh };
}

/**
 * Flagged blocks as 4-connected areas, largest summed excess first, at most
 * DIFF.maxAreas. A lone block counts only when it passes 2T.
 * Each area: {x0, y0, x1, y1} in blocks (x1, y1 past the end), blocks, excess.
 */
export function diffAreas(flagged, gw, gh, res, T) {
  const seen = new Uint8Array(flagged.length);
  const areas = [];
  const stack = [];
  for (let i = 0; i < flagged.length; i++) {
    if (!flagged[i] || seen[i]) continue;
    seen[i] = 1;
    stack.push(i);
    const a = { x0: gw, y0: gh, x1: 0, y1: 0, blocks: 0, excess: 0, peak: 0 };
    while (stack.length) {
      const j = stack.pop();
      const x = j % gw;
      const y = (j - x) / gw;
      a.x0 = Math.min(a.x0, x);
      a.y0 = Math.min(a.y0, y);
      a.x1 = Math.max(a.x1, x + 1);
      a.y1 = Math.max(a.y1, y + 1);
      a.blocks++;
      a.excess += res[j] - T;
      a.peak = Math.max(a.peak, res[j]);
      for (const k of [x > 0 ? j - 1 : -1, x < gw - 1 ? j + 1 : -1, y > 0 ? j - gw : -1, y < gh - 1 ? j + gw : -1]) {
        if (k >= 0 && flagged[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
      }
    }
    if (a.blocks === 1 && a.peak < 2 * T) continue;
    areas.push(a);
  }
  return areas.sort((p, q) => q.excess - p.excess).slice(0, DIFF.maxAreas);
}

/** The difference map's long side for overlaps pa and pb (pixels): for a
 *  tight crop no more cells than the smaller overlap has pixels; otherwise
 *  DIFF.grid, as before tight crops were found. */
export function diffGrid(pa, pb, tight = false) {
  if (!tight) return DIFF.grid;
  const real = Math.min(Math.max(pa.w, pa.h), Math.max(pb.w, pb.h));
  return Math.max(DIFF.minGrid, Math.min(DIFF.grid, Math.round(real)));
}

/** Resample the overlap of both copies onto one grid, levels matched; then
 *  the block map. `lumaOnly` leaves colour out (one copy is black and white);
 *  `tight` sizes the grid by the overlap's real pixels (diffGrid). */
function* differences(a, b, ra, rb, lumaOnly = false, tight = false) {
  const pa = pixelRect(ra, a);
  const pb = pixelRect(rb, b);
  const long = diffGrid(pa, pb, tight);
  // Whole blocks, so diffSteps reaches every cell.
  const snap = (v) => Math.max(DIFF.block, DIFF.block * Math.round(v / DIFF.block));
  const w = snap(pa.w >= pa.h ? long : (long * pa.w) / pa.h);
  const h = snap(pa.w >= pa.h ? (long * pa.h) / pa.w : long);
  // Cells not opaque in either copy match.
  const ma = a.m && resample(a.m, a.w, a.h, pa, w, h);
  const mb = b.m && resample(b.m, b.w, b.h, pb, w, h);
  const keep = (ma || mb) && Uint8Array.from({ length: w * h }, (_, i) => !(ma?.[i] || mb?.[i]));
  const A = [];
  const B = [];
  for (const k of ['y', 'cb', 'cr']) {
    const ak = resample(a[k], a.w, a.h, pa, w, h);
    A.push(ak);
    yield;
    const bk = resample(b[k], b.w, b.h, pb, w, h);
    matchLevels(ak, bk, keep);
    if (keep) for (let i = 0; i < ak.length; i++) if (!keep[i]) ak[i] = bk[i];
    B.push(bk);
    yield;
  }
  const d = yield* diffSteps(A, B, w, h, lumaOnly ? { weights: [1, 0, 0] } : {});
  const n = d.flagged.reduce((s, v) => s + v, 0);
  const global = n > DIFF.global * d.flagged.length;
  const blocks = global ? [] : diffAreas(d.flagged, d.bw, d.bh, d.res, d.T);
  // Blocks to shares of a's width and height.
  const bx = (DIFF.block / w) * ra.w;
  const by = (DIFF.block / h) * ra.h;
  const areas = blocks.map((q) => ({
    x0: ra.x + q.x0 * bx,
    y0: ra.y + q.y0 * by,
    x1: ra.x + q.x1 * bx,
    y1: ra.y + q.y1 * by,
    share: q.blocks * bx * by,
    blocks: q.blocks,
  }));
  return { T: d.T, global, areas, flagged: n, blocks: d.flagged.length };
}

// ---------- what the files say ----------

const FORMAT = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', heic: 'HEIC', heif: 'HEIF', avif: 'AVIF', tiff: 'TIFF', gif: 'GIF' };
const fileSize = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
// Shown after "This photo: ": cleaned, one line, cut, and isolated when right to left.
// Only text and finite numbers: a damaged file or reader can give NaN or objects.
const oneLine = (v) => (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) ? cleanText(v).replace(/\s+/g, ' ').trim() : '') || null;
const count = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const dims = (w, h) => (count(w) && count(h) ? `${w} × ${h}` : null);
const text = (t) => (t ? isolate(clipText(t, 60)) : null);
// The same text for a tooltip: longer, so a cut value can be read whole.
const long = (t) => (t ? isolate(clipText(t, TITLE_MAX)) : null);

// The rows show minutes, but copies whose seconds differ are not the same.
const when = (d, o) => { const t = dateText(d, o); const s = /^.{16}:(\d\d)/.exec(d)?.[1]; return t !== d && +s ? t.replace(/\d\d:\d\d/, `$&:${s}`) : t; };

/** The fields compared, in order: [label, (info, size) => text or null]. */
export const META_FIELDS = [
  ['Format', (i) => FORMAT[i.format] || (i.kind ? String(i.kind).toUpperCase() : null)],
  ['Pixel size', (i, s) => dims(s?.w, s?.h) ?? dims(i.width, i.height)],
  ['File size', (i) => (count(i.bytes) ? fileSize(i.bytes) : null)],
  ['Quality', (i) => (Number.isFinite(i.quality?.quality) ? qualityText(i.quality) : null)],
  ['Camera', (i) => (i.exif ? cameraName(i.exif.make, i.exif.model) : null)],
  ['Lens', (i) => i.exif?.lens],
  ['Software', (i) => i.exif?.software],
  ['Taken', (i) => (i.exif?.dateTimeOriginal ? when(i.exif.dateTimeOriginal, i.exif.offsetTimeOriginal) : null)],
  ['Modified', (i) => (i.exif?.modifyDate ? when(i.exif.modifyDate, i.exif.offsetTime) : null)],
  ['PNG modified', (i) => (i.format === 'png' && i.time ? `${when(i.time)} UTC` : null)],
  // The position, so copies placed apart differ; zeros are none, not a position.
  ['GPS', (i) => (i.exif?.gps ? gpsText(i.exif.gps) : null)],
  ['EXIF thumbnail', (i) => (i.exif?.thumb ? dims(i.exif.thumb.width, i.exif.thumb.height) ?? 'present' : null)],
  ['Creator tool', (i) => i.xmp?.creatorTool],
  ['Editing history', (i) => (Array.isArray(i.xmp?.history) && i.xmp.history.length ? `${i.xmp.history.length}${i.xmp.historyMore ? '+' : ''} ${i.xmp.history.length === 1 ? 'step' : 'steps'}` : null)],
  // A checked signature says how it went: "not verified" for both would match a signed copy with an unsigned one.
  ['Credentials', (i) => (i.c2pa ? `${i.c2pa.label === 'c2pa' ? 'C2PA' : 'JUMBF'}, ${(typeof i.c2pa.check?.short === 'string' && i.c2pa.check.short) || 'not verified'}` : null)],
  ['Generators', (i) => (Array.isArray(i.generators) ? [...new Set(i.generators.map((g) => g?.name).filter((n) => typeof n === 'string' && n.trim()))].sort().join(', ') || null : null)],
];

/**
 * The fields the two files state differently. Returns {rows, same, unread}:
 * rows [label, this photo's value, other copy's value] ('none' when a file
 * lacks it), same the number of fields that match (both empty ones
 * left out), unread which file could not be read ('this', 'other' or null).
 * A row with a value cut for display carries a fourth item, full: the
 * longer cleaned text of each side (up to TITLE_MAX) as {a, b}, for a tooltip.
 */
export function metaDiff(infoA, infoB, { a = null, b = null } = {}) {
  const unread = !infoA ? 'this' : !infoB ? 'other' : null;
  const rows = [];
  let same = 0;
  for (const [label, get] of META_FIELDS) {
    // An unread file still has its pixel size.
    if (unread && label !== 'Pixel size') continue;
    // Compared whole: text that differs past the cut still differs.
    const ta = oneLine(get(infoA || {}, a));
    const tb = oneLine(get(infoB || {}, b));
    if (ta == null && tb == null) continue;
    if (ta === tb) same++;
    else {
      const va = text(ta) ?? 'none';
      const vb = text(tb) ?? 'none';
      const fa = long(ta) ?? 'none';
      const fb = long(tb) ?? 'none';
      rows.push(fa !== va || fb !== vb ? [label, va, vb, { a: fa, b: fb }] : [label, va, vb]);
    }
  }
  return { rows, same, unread };
}

const cameraFields = (i) => (i?.exif ? [cameraName(i.exif.make, i.exif.model), i.exif.lens, i.exif.dateTimeOriginal, i.exif.gps, i.exif.thumb].filter(Boolean).length : 0);

/**
 * Which copy looks earlier: a point each for the larger pixel size, showing
 * more of the scene (the crop that holds the other), more camera fields,
 * higher JPEG quality or a camera's own tables, and no editor named. A copy
 * is named only with a lead of 2 points or more.
 * Returns {which: 'this' | 'other' | null, reasons, points: {this, other}}.
 */
export function earlierCopy(infoA, infoB, cmp = {}) {
  const pts = { this: [], other: [] };
  const give = (x, y, why) => {
    if (x > y) pts.this.push(why);
    else if (y > x) pts.other.push(why);
  };
  const { sizeA, sizeB, kind, frame } = cmp;
  if (count(sizeA?.w) && count(sizeA?.h) && count(sizeB?.w) && count(sizeB?.h)) {
    const pa = sizeA.w * sizeA.h;
    const pb = sizeB.w * sizeB.h;
    if (pa > pb * 1.02 || pb > pa * 1.02) give(pa, pb, 'larger');
  }
  if (kind === 'crop' && frame) {
    const otherShowsMore = frame.w > 1.001 || frame.h > 1.001;
    give(otherShowsMore ? 0 : 1, otherShowsMore ? 1 : 0, 'more');
  }
  if (infoA && infoB) {
    give(cameraFields(infoA), cameraFields(infoB), 'camera');
    const qa = infoA.quality;
    const qb = infoB.quality;
    // Only what both files state: an unknown quality or table kind gives no point.
    if (qa && qb) {
      const known = Number.isFinite(qa.quality) && Number.isFinite(qb.quality);
      if (known && Math.abs(qa.quality - qb.quality) >= 3) give(qa.quality, qb.quality, 'quality');
      else if (typeof qa.standard === 'boolean' && typeof qb.standard === 'boolean' && qa.standard !== qb.standard) give(qa.standard ? 0 : 1, qb.standard ? 0 : 1, 'tables');
    }
    const ea = Array.isArray(infoA.editors) && infoA.editors.length ? 1 : 0;
    const eb = Array.isArray(infoB.editors) && infoB.editors.length ? 1 : 0;
    give(eb, ea, 'noEditor');
  }
  const t = pts.this.length;
  const o = pts.other.length;
  const which = t - o >= 2 ? 'this' : o - t >= 2 ? 'other' : null;
  return { which, reasons: which ? pts[which] : [], points: { this: t, other: o } };
}

// ---------- all of it ----------

/** c's pixels not opaque from o laid over it, so lining up leaves them out. */
function fillFrom(c, o) {
  if (!c.m || c.m.reduce((s, v) => s + v, 0) > 0.9 * c.m.length) return;
  for (const k of ['y', 'cb', 'cr']) {
    const p = resample(o[k], o.w, o.h, whole(o), c.w, c.h);
    for (let i = 0; i < p.length; i++) if (c.m[i]) c[k][i] = p[i];
  }
}

export const ALIGNED = new Set(['same', 'scaled', 'mirror', 'crop']);

/**
 * Compare copy b with copy a (this photo): ImageData-like pixels, each at
 * most SIDE on its long side and upright. Options: infoA and infoB from
 * readFileInfo (or null), sizeA and sizeB the full pixel sizes. Steps of a
 * generator (see runSliced); the result:
 * {kind, turn, mirror, ncc, scale, frame, areas, global, T, sizeA, sizeB, meta, earlier, small, flat}.
 * kind is 'same', 'scaled' (same picture, other pixel size), 'mirror',
 * 'crop', 'unsure', 'none' or 'small' (a copy under MIN_SIDE pixels on a
 * side; small says which). A copy almost one flat colour is 'unsure', with
 * flat saying which. turn is how many quarter turns clockwise the other copy
 * was turned to line up (0 to 3; tried only when it doesn't line up as it
 * is), applied before any mirror. Areas and frame are shares of this photo's
 * width and height.
 */
export function* compareCopies(imgA, imgB, { infoA = null, infoB = null, sizeA = null, sizeB = null } = {}) {
  const a = channels(imgA);
  yield;
  let b = channels(imgB);
  yield;
  fillFrom(a, b);
  fillFrom(b, a);
  // A size that isn't two positive numbers is not used: the decoded one is.
  const sized = (s, c) => (count(s?.w) && count(s?.h) ? s : { w: c.w, h: c.h });
  sizeA = sized(sizeA, a);
  sizeB = sized(sizeB, b);
  const out = {
    kind: null, turn: 0, mirror: false, ncc: null, scale: null, frame: null,
    areas: [], global: false, T: null, sizeA, sizeB, meta: null, earlier: null, small: null, flat: null, gray: null,
  };
  out.small = which(Math.min(a.w, a.h) < MIN_SIDE, Math.min(b.w, b.h) < MIN_SIDE);
  if (!out.small) out.flat = which(spread(a) < FLAT, spread(b) < FLAT);
  if (!out.small && !out.flat) out.gray = which(chromaSpread(a) < GRAY, chromaSpread(b) < GRAY);
  yield;
  // Too small or too plain: not lined up, and no areas.
  let al = out.small || out.flat ? { kind: out.small ? 'small' : 'unsure', mirror: false, ncc: null, scale: null, frame: null }
    : yield* alignSteps(a, b);
  // No good match: the other copy may be turned (EXIF orientation lost). Try
  // each turn; the first that lines up wins and is used from here on.
  let turn = 0;
  if (!out.small && !out.flat && (al.kind === 'none' || al.kind === 'unsure')) {
    let weak = null;
    for (const q of [1, 3, 2]) {
      const t = yield* turnSteps(b, q);
      const tal = yield* alignSteps(a, t);
      if (ALIGNED.has(tal.kind)) {
        al = tal;
        b = t;
        turn = q;
        weak = null;
        break;
      }
      if (tal.kind === 'unsure' && !weak) weak = tal;
    }
    // A weak match seen only turned is unsure; its place is not kept.
    if (weak && al.kind === 'none') al = { ...weak, ra: null, rb: null, frame: null };
    // Last, a crop tighter than the search covers (as it is, not turned). It
    // may only make a crop: a weaker band match leaves the answer as it was.
    if (turn === 0 && !ALIGNED.has(al.kind)) {
      const tight = yield* tightSteps(a, b);
      if (tight) al = tight;
    }
  }
  // Pixel sizes as lined up: a quarter turn swaps the other copy's sides.
  const upB = turn % 2 ? { w: sizeB.h, h: sizeB.w } : sizeB;
  let kind = al.kind;
  if (kind === 'same' && (sizeA.w !== upB.w || sizeA.h !== upB.h)) kind = 'scaled';
  Object.assign(out, { kind, turn, mirror: al.mirror, ncc: al.ncc, scale: al.scale, frame: al.frame });
  if (ALIGNED.has(kind)) {
    if (al.mirror) b = flipCopy(b);
    // One copy black and white: its missing colour is no edit to point at.
    const tight = al.tight === true || (al.scale != null && al.scale < ALIGN.minScale - 1e-9);
    const d = yield* differences(a, b, al.ra, al.rb, out.gray === 'this' || out.gray === 'other', tight);
    Object.assign(out, { areas: d.areas, global: d.global, T: d.T });
  }
  yield;
  out.meta = metaDiff(infoA, infoB, { a: sizeA, b: sizeB });
  out.earlier = earlierCopy(infoA, infoB, out);
  return out;
}

// ---------- the result in words ----------

// Like the findings, these are leads: a match doesn't make either copy
// genuine, and "looks earlier" is a hint, never a verdict. src/app.js takes
// them from here once loaded (loadCompareFile).

/** Under every result. */
export const COMPARE_CAVEAT = 'Edits smaller than about 3% of the width, and edits made to both copies, don’t show here. Copies that match are not proof that either one is unedited.';

const pctText = (f) => `${Math.max(5, Math.min(95, Math.round(f * 20) * 5))}%`;
const sizeText = (s) => `${s.w} × ${s.h}`;

/** The sides of the picture a crop rect (shares of width and height) leaves out. */
function cutSides(r) {
  const sides = [];
  if (r.x > 0.03) sides.push('left');
  if (r.x + r.w < 0.97) sides.push('right');
  if (r.y > 0.03) sides.push('top');
  if (r.y + r.h < 0.97) sides.push('bottom');
  if (sides.length === 4) return 'without any of its edges';
  if (!sides.length) return 'with almost the same edges';
  return `without the ${joinNames(sides)} ${sides.length === 1 ? 'side' : 'sides'}`;
}

/** Which copy shows more, and how much of it the other shows. */
function cropText(frame) {
  if (frame.w > 1.001 || frame.h > 1.001) {
    // The other copy shows more: this photo is the crop.
    const inner = { x: -frame.x / frame.w, y: -frame.y / frame.h, w: 1 / frame.w, h: 1 / frame.h };
    return `The other copy shows the same scene, cut differently: this photo shows about ${pctText(inner.w * inner.h)} of it, ${cutSides(inner)}.`;
  }
  return `The other copy shows the same scene, cut differently: it shows about ${pctText(frame.w * frame.h)} of this photo, ${cutSides(frame)}.`;
}
const CROP_WHY = 'A crop can remove context that changes what a photo seems to show.';

/** When only one copy is black and white (compareCopies' gray), or ''. */
function grayText(g) {
  const who = { this: 'This photo is', other: 'The other copy is' }[g];
  return who ? `${who} black and white, or nearly, so only brightness is compared, not colour.` : '';
}

/**
 * How the other copy is turned, from the quarter turns clockwise that lined
 * it up (compareCopies' turn), or '' when it isn't.
 */
function turnText(q) {
  const how = { 1: 'a quarter turn to the left', 2: 'upside down', 3: 'a quarter turn to the right' }[q];
  return how ? `The other copy is turned ${how}. Turning alone changes nothing in the picture.` : '';
}

/** C1, C1 and C2, C1, C2 and C3, C1 to C5. */
function areaIds(n) {
  const ids = Array.from({ length: n }, (_, i) => `C${i + 1}`);
  return n > 3 ? `C1 to C${n}` : joinNames(ids);
}

const EARLIER_WHY = {
  larger: 'is larger',
  more: 'shows more of the scene',
  camera: 'keeps more camera data',
  quality: 'was saved at higher quality',
  tables: 'uses non-standard compression tables (which cameras, and some editors and platforms, write)',
  noEditor: 'names no editing software',
};

/** Which copy looks earlier, from earlierCopy() in src/compare.js. */
export function earlierText(e) {
  if (!e?.which) return 'Neither copy stands out as the earlier one.';
  const who = e.which === 'other' ? 'The other copy' : 'This photo';
  const why = joinNames(e.reasons.map((k) => EARLIER_WHY[k]).filter(Boolean));
  return `${who} looks like the earlier one: it ${why}. That is a hint, not proof: metadata can be copied, and a copy can be enlarged.`;
}

const ROW_NAMES = ['Top', 'Middle', 'Bottom'];
const COL_NAMES = ['left', 'centre', 'right'];

/** A differing area's row: where it is, and how much of the picture it covers. */
export function compareAreaText(a) {
  const col = Math.min(2, Math.max(0, Math.floor(((a.x0 + a.x1) / 2) * 3)));
  const row = Math.min(2, Math.max(0, Math.floor(((a.y0 + a.y1) / 2) * 3)));
  const name = row === 1 && col === 1 ? 'Centre' : col === 1 ? ROW_NAMES[row] : `${ROW_NAMES[row]} ${COL_NAMES[col]}`;
  const share = a.share * 100;
  return { name, sub: share < 1 ? 'Under 1% of the picture' : `About ${Math.round(share)}% of the picture` };
}

/**
 * The comparison in words: {status, title, sub, notes, earlier, caveat}.
 * status as the findings use it: 'ok', 'lead' or 'info'.
 */
export function compareCard(r) {
  const aligned = ['same', 'scaled', 'mirror', 'crop'].includes(r.kind);
  const out = { status: 'info', title: '', sub: '', notes: [], earlier: earlierText(r.earlier), caveat: COMPARE_CAVEAT };
  if (r.kind === 'small') {
    // Enough pixels across at full size, too few once shrunk: the copy is thin.
    const thin = (s) => !!s && Math.min(s.w, s.h) >= MIN_SIDE;
    const both = r.small === 'both';
    if (both ? thin(r.sizeA) && thin(r.sizeB) : thin(r.small === 'other' ? r.sizeB : r.sizeA)) {
      const who = both ? 'Both copies are' : r.small === 'other' ? 'The other copy is' : 'This photo is';
      out.title = 'Too thin to compare.';
      out.sub = `${who} too thin to compare. This check works on a smaller copy of each photo, which leaves ${both ? 'their short sides' : 'its short side'} with too few pixels to line the copies up, and ${both ? 'larger copies' : 'a larger copy'} would be shrunk the same way.`;
      return out;
    }
    const who = both ? 'Both copies have' : r.small === 'other' ? 'The other copy has' : 'This photo has';
    out.title = 'Too small to compare.';
    out.sub = `${who} too few pixels to line the copies up or see what differs. A larger copy may work.`;
    return out;
  }
  if (r.flat) {
    const who = r.flat === 'both' ? 'Both copies are' : r.flat === 'other' ? 'The other copy is' : 'This photo is';
    out.title = 'Too plain to compare.';
    out.sub = `${who} almost one flat colour, with nothing to line the copies up by. This check can’t say whether they show the same picture.`;
    return out;
  }
  if (r.kind === 'none') {
    out.title = 'Probably not the same photo.';
    out.sub = 'These two pictures don’t line up, even turned. They may show the same place from another angle, or a different photo altogether. A very tight crop, or a crop that is also turned or mirrored, may not line up either. This check only compares copies of one photo.';
    return out;
  }
  if (!aligned) {
    out.title = 'These copies couldn’t be lined up.';
    out.sub = 'They may be the same photo turned, seen at another angle, cut very tightly, or photographed off a screen. Crops down to a fifth of the width are found only when the copy is not also turned or mirrored. This check only compares copies it can line up.';
    return out;
  }
  // What sets the copies apart besides edits.
  const shape = r.kind === 'crop' ? `${cropText(r.frame)} ${CROP_WHY}`
    : r.kind === 'mirror' ? 'The other copy is the same picture, mirrored.'
      : r.kind === 'scaled' ? `The same picture at a different size (${sizeText(r.sizeA)} versus ${sizeText(r.sizeB)}).` : '';
  const turned = turnText(r.turn);
  const grayed = grayText(r.gray);
  const n = r.areas.length;
  if (n) {
    out.status = 'lead';
    out.title = n === 1 ? '1 area differs.' : `${n} areas differ.`;
    out.sub = `The copies show the same picture, but ${n === 1 ? 'one area differs' : `${n} areas differ`} by more than re-saving explains, outlined as ${areaIds(n)}. Something may have been added, removed or retouched in one of them.`;
    if (turned) out.notes.push(turned);
    if (shape) out.notes.push(shape);
    if (grayed) out.notes.push(grayed);
    return out;
  }
  if (r.global) {
    out.title = 'Too much differs to point at areas.';
    out.sub = 'The copies show the same picture, but most of it differs, as after a filter, a colour change or heavy compression.';
    if (turned) out.notes.push(turned);
    if (shape) out.notes.push(shape);
    if (grayed) out.notes.push(grayed);
    return out;
  }
  const rest = 'Apart from size and compression, nothing differs that this check can see.';
  if (turned && (r.kind === 'same' || r.kind === 'scaled')) {
    out.status = r.kind === 'same' && !grayed ? 'ok' : 'info';
    out.title = 'The same photo, turned.';
    out.sub = `${turned} ${rest}`;
    if (shape) out.notes.push(shape);
    if (grayed) out.notes.push(grayed);
    return out;
  }
  // Colour taken out is a change: no "no edits" for it.
  if (grayed && r.kind === 'same') {
    out.title = 'The same picture, without its colour.';
    out.sub = `${grayed} Apart from that, nothing differs that this check can see.`;
    return out;
  }
  if (r.kind === 'same') {
    out.status = 'ok';
    out.title = 'No edits found between the copies.';
    out.sub = `Both copies show the same picture. ${rest}`;
  } else if (r.kind === 'crop') {
    out.title = 'A different crop.';
    out.sub = `${cropText(r.frame)} ${CROP_WHY}`;
    if (turned) out.notes.push(turned);
    out.notes.push('Where the copies overlap, nothing differs that this check can see.');
    if (grayed) out.notes.push(grayed);
  } else {
    out.title = shape;
    out.sub = turned ? `${turned} ${rest}` : rest;
    if (grayed) out.notes.push(grayed);
  }
  return out;
}

/** Under what the files say differently: how many other fields match, or why none are compared. */
export function compareMetaMore(meta) {
  const n = meta.same;
  if (meta.unread) return `${meta.unread === 'this' ? 'This photo’s' : 'The other copy’s'} file couldn’t be read, so only the pixel sizes are compared.`;
  if (!meta.rows.length) return n === 1 ? '1 field matches.' : n ? `All ${n} fields match.` : 'Neither file states anything to compare.';
  return n === 1 ? '1 other field matches.' : n ? `${n} other fields match.` : '';
}

/**
 * The photo's label on the compare page, after its name: what the
 * comparison draws on it. `cmp` is app.js's state.cmp.
 */
export function compareCanvasText(cmp) {
  const r = cmp?.result;
  if (cmp?.busy) return ', while it is compared with the other copy.';
  if (!r || !['same', 'scaled', 'mirror', 'crop'].includes(r.kind)) return '. Nothing from the comparison is drawn on it.';
  if (cmp.show === 'other') return `, showing the other copy in its place, lined up on it${r.turn ? ' and turned to match' : ''}.`;
  const n = r.areas.length;
  const crop = r.kind === 'crop' ? ' The dashed frame is where the other copy’s picture reaches.' : '';
  if (!n) return `. No area that differs from the other copy is outlined.${crop}`;
  return `, outlining ${areaIds(n)}, ${n === 1 ? 'the area that differs' : 'the areas that differ'} from the other copy. ${n === 1 ? 'It is' : 'They are'} listed under Areas that differ.${crop}`;
}
