// Grain in smooth areas.
//
// Camera sensors add fine noise ("grain") everywhere, and it is easiest to
// see where the scene itself is smooth: sky, walls, plain surfaces. This
// module finds such areas and measures the noise in them with Immerkaer's
// fast estimator (Computer Vision and Image Understanding 64(2), 1996): the
// image is filtered with a kernel that cancels smooth shading and keeps
// pixel-to-pixel noise, and the mean absolute response gives sigma.
//
// What it can and cannot tell:
// - Very low grain is common in AI-generated images, but also in photos that
//   were denoised, resized or strongly compressed. On its own it proves nothing.
// - A smooth area with much less grain than other smooth areas of the same
//   brightness and texture is a stronger lead, though JPEG compression
//   flattens plain areas first: it may also have been pasted, generated or
//   retouched.

export const BLOCK = 32;
const STRUCTURE_MAX = 2.0; // mean 4-pixel slope (levels per pixel) for "smooth"
// Random noise strong enough to give a sigma near this fails the slope test
// first (slope is about 0.28 sigma), so a "smooth" block above it is a fine
// pixel pattern the 4-pixel slope steps over (a checkerboard, dithering),
// not grain.
const SIGMA_MAX = 25;
const C = Math.sqrt(Math.PI / 2) / 6;

/** The block grid analyzeGrain measures on a w x h image. */
export function grainGrid(w, h) {
  return { cols: Math.max(0, Math.floor((w - 6) / BLOCK)), rows: Math.max(0, Math.floor((h - 6) / BLOCK)) };
}

/**
 * Grey levels and channel clipping from RGBA, for the first `m` pixels.
 * gray is as toGray in segments.js, to the bit. clip[i] is 1 where any
 * channel is at 0 or 255: a blown red sign (R = 255, G and B fine) has an
 * ordinary grey level, but no grain survives in its red channel, so its grey
 * grain is diluted all the same.
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {Float32Array} gray
 * @param {Uint8Array} clip
 * @param {number} m
 */
export function readPixels(rgba, gray, clip, m) {
  for (let i = 0, j = 0; i < m; i++, j += 4) {
    const r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    clip[i] = r === 0 || r === 255 || g === 0 || g === 255 || b === 0 || b === 255 ? 1 : 0;
  }
}

/** readPixels over a whole w x h RGBA image. */
export function toGrayClip(rgba, w, h) {
  const gray = new Float32Array(w * h), clip = new Uint8Array(w * h);
  readPixels(rgba, gray, clip, w * h);
  return { gray, clip };
}

/** Image rows that block row `by` reads: from by * BLOCK to (by + 1) * BLOCK + 4. */
export const rowSpan = (by) => ({ y0: by * BLOCK, y1: (by + 1) * BLOCK + 5 });

/**
 * Measures one row of blocks. `gray` may hold only part of the image: the
 * rows from `top` on, at least those rowSpan(by) names. Smooth blocks are
 * pushed to `out`; returns how many blocks were not clipped. A pixel counts
 * as clipped when its grey level is below 1 or above 254, or when `clip`
 * (laid out as gray, from readPixels) marks a channel at 0 or 255.
 * Blocks skipped only for a channel at 0 or 255 (their grey level is fine:
 * a strongly coloured sign, not black or blown) are added to
 * `skips.colour`, so the app can say why too little was measured.
 * Smooth-looking blocks skipped as a fine pixel pattern (sigma above
 * SIGMA_MAX) are added to `skips.pattern` when skips is given.
 * @param {Float32Array} gray luminance 0..255
 * @param {number} w image width
 * @param {number} top image row that gray starts at
 * @param {number} by block row
 * @param {number} cols blocks per row
 * @param {Array} out
 * @param {Uint8Array} [clip] per-pixel channel clipping; without it only
 *   the grey level is checked
 * @param {{colour:number, pattern?:number}} [skips] counts blocks skipped
 *   for colour alone, and for a fine pixel pattern
 */
export function grainRow(gray, w, top, by, cols, out, clip, skips) {
  let total = 0;
  const n = BLOCK * BLOCK;
  for (let bx = 0; bx < cols; bx++) {
    const x0 = 1 + bx * BLOCK, y0 = 1 + by * BLOCK;
    let sum = 0, mean = 0, slope = 0, clipped = 0, dark = 0;
    for (let y = y0; y < y0 + BLOCK; y++) {
      const r = (y - top) * w;
      // The 3x3 window slides along the row: each step reads one new
      // column, the rest are the previous step's values.
      let i = r + x0;
      let a = gray[i - w - 1], b = gray[i - w];
      let d = gray[i - 1], v = gray[i];
      let f = gray[i + w - 1], g = gray[i + w];
      for (let x = x0; x < x0 + BLOCK; x++, i++) {
        const c = gray[i - w + 1], e = gray[i + 1], hh = gray[i + w + 1];
        mean += v;
        if (v < 1 || v > 254) { dark++; clipped++; } // black or blown grey
        else if (clip && clip[i]) clipped++; // a single channel at 0 or 255
        // 3x3 kernel [1 -2 1; -2 4 -2; 1 -2 1]
        const k = a - 2 * b + c
          - 2 * d + 4 * v - 2 * e
          + f - 2 * g + hh;
        sum += Math.abs(k);
        // Structure: slope over 4 pixels, which averages noise away.
        slope += (Math.abs(gray[i + 4] - v) + Math.abs(gray[i + 4 * w] - v)) / 8;
        a = b; b = c; d = v; v = e; f = g; g = hh;
      }
    }
    mean /= n;
    slope /= n;
    // Clipped: no grain survives in black shadows or blown highlights. A
    // block with a blown part beside a grainy one (sky over a roofline, a
    // window in a wall) can have an ordinary mean, but its grain is diluted,
    // and a row of such blocks reads as a clean patch.
    if (mean < 12 || mean > 243 || dark > n / 4) continue;
    // Grey level fine, but a channel pinned: a strongly coloured area.
    if (clipped > n / 4) { if (skips) skips.colour++; continue; }
    total++;
    if (slope >= STRUCTURE_MAX) continue;
    const sigma = (C * sum) / n;
    if (sigma > SIGMA_MAX) { if (skips) skips.pattern = (skips.pattern || 0) + 1; continue; }
    out.push({ x: bx, y: by, sigma, mean, slope });
  }
  return total;
}

/**
 * Sigma as the app shows it: two decimals, rounded down, so a value just
 * under a level's threshold (0.996 is "low", not "grainy") never shows as
 * the threshold itself.
 */
export const sigmaText = (s) => (Math.floor(s * 100 + 1e-9) / 100).toFixed(2);

/**
 * The verdict from the measured blocks, as analyzeGrain returns it.
 * `colour` is how many of the cols * rows - total skipped blocks were
 * skipped only for a channel at 0 or 255 (grainRow's skips.colour); the
 * rest were too dark or too bright. `pattern` is how many smooth-looking
 * blocks grainRow skipped as a fine pixel pattern (skips.pattern).
 *
 * `why` says why level is 'none' (null otherwise): 'flat' when enough
 * blocks were measured but most are perfectly flat (and pattern blocks are
 * no more than the measured ones), 'pattern' when there would have been
 * enough but for blocks skipped as a pixel pattern, and
 * 'few' for everything else (the app tells small, dark and coloured photos
 * apart from cols, rows, total and colour).
 *
 * With level 'none' there are no patches: an area can only have far less
 * grain than the rest when the rest has measurable grain, and a card that
 * says "no grain to measure" next to an odd-area lead contradicts itself.
 */
export function grainResult(blocks, cols, rows, total, colour = 0, pattern = 0) {
  const measured = blocks.length;
  const sig = blocks.map((b) => b.sigma).sort((a, b) => a - b);
  const median = measured ? sig[Math.floor(measured / 2)] : null;
  let level = 'none';
  // Most measured blocks are exactly planar, with no pixel-to-pixel
  // variation at all (a flat colour, a ramp along one axis, the sides of a
  // single drawn edge): no camera leaves that, and there is no grain to
  // judge, rather than very clean grain.
  const enough = Math.max(8, total * 0.03);
  // Float32 grey levels of a diagonal colour gradient miss a true plane by
  // about 1e-6; one pixel a single level off in a block already gives 0.003.
  const flat = median !== null && median < 1e-3;
  if (!flat && measured >= enough) level = median >= 1 ? 'grainy' : median >= 0.5 ? 'low' : 'clean';
  // Flat and pattern blocks both: the larger kind gives the reason.
  const why = level !== 'none' ? null
    : flat && measured >= enough && measured >= pattern ? 'flat'
      : pattern > 0 && measured + pattern >= enough ? 'pattern' : 'few';
  const patches = level === 'none' ? [] : findPatches(blocks);
  return { blocks, cols, rows, measured, total, colour, median, level, patches, why };
}

/**
 * @param {Float32Array} gray luminance 0..255, native resolution
 * @param {number} w
 * @param {number} h
 * @param {Uint8Array} [clip] channel clipping from toGrayClip; pass it when
 *   the image is in colour, or a blown single channel goes unnoticed
 * @returns {{blocks: Array<{x,y,sigma,mean,slope}>, cols:number, rows:number, measured:number,
 *   total:number, colour:number, median:number|null, level:'none'|'grainy'|'low'|'clean', patches: Array,
 *   why:'flat'|'pattern'|'few'|null}}
 */
export function analyzeGrain(gray, w, h, clip) {
  const { cols, rows } = grainGrid(w, h);
  const blocks = [];
  let total = 0;
  const skips = { colour: 0, pattern: 0 };
  for (let by = 0; by < rows; by++) total += grainRow(gray, w, 0, by, cols, blocks, clip, skips);
  return grainResult(blocks, cols, rows, total, skips.colour, skips.pattern);
}

/**
 * Smooth areas whose grain is far below that of smooth areas of similar
 * brightness and texture elsewhere in the image. Returns connected patches of at least
 * six such blocks, largest first.
 */
export function findPatches(blocks) {
  if (blocks.length < 24) return [];
  // Reference grain per brightness band (10 levels wide) and texture class,
  // from all smooth blocks. Fine texture (plaster, fabric) keeps more
  // variation through JPEG than a plain sky of the same brightness, so the
  // two are not compared. Grain itself gives a slope of about 0.28 sigma,
  // and only the slope beyond that is texture: a clean patch in a grainy
  // sky stays in the sky's class.
  const band = (b) => Math.floor(b.mean / 10) * 2 + (b.slope - 0.28 * b.sigma < 0.6 ? 0 : 1);
  const bands = new Map();
  for (const b of blocks) {
    const k = band(b);
    if (!bands.has(k)) bands.set(k, []);
    bands.get(k).push(b.sigma);
  }
  const ref = new Map();
  for (const [k, v] of bands) {
    if (v.length < 12) continue;
    v.sort((p, q) => p - q);
    ref.set(k, v[Math.floor(v.length / 2)]);
  }
  const odd = new Set();
  for (const b of blocks) {
    const r = ref.get(band(b));
    if (r !== undefined && r >= 0.6 && b.sigma < r * 0.4) odd.add(`${b.x},${b.y}`);
  }
  // Connected components (4-neighbourhood).
  const seen = new Set();
  const patches = [];
  for (const key of odd) {
    if (seen.has(key)) continue;
    const comp = [];
    const stack = [key];
    seen.add(key);
    while (stack.length) {
      const k = stack.pop();
      comp.push(k);
      const [x, y] = k.split(',').map(Number);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nk = `${x + dx},${y + dy}`;
        if (odd.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push(nk); }
      }
    }
    if (comp.length >= 6) {
      const xs = comp.map((k) => +k.split(',')[0]);
      const ys = comp.map((k) => +k.split(',')[1]);
      patches.push({ blocks: comp.length, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs) + 1, y1: Math.max(...ys) + 1 });
    }
  }
  return patches.sort((a, b) => b.blocks - a.blocks);
}
