// Grain in smooth areas.
//
// Sensor noise ("grain") is easiest to see where the scene is smooth (sky,
// walls). This finds such areas and measures it with Immerkaer's fast
// estimator (CVIU 64(2), 1996): a kernel cancels smooth shading, keeps
// pixel-to-pixel noise, and the mean absolute response gives sigma.
//
// Very low grain is common in AI images but also in denoised, resized or
// compressed photos, so alone it proves nothing. A smooth area with much less
// grain than others of the same brightness and texture is a stronger lead
// (pasted, generated or retouched), though JPEG flattens plain areas first.

export const BLOCK = 32;
const STRUCTURE_MAX = 2.0; // mean 4-pixel slope (levels per pixel) for "smooth"
// Noise this strong fails the slope test first (slope is about 0.28 sigma), so
// a "smooth" block above it is a fine pixel pattern (checkerboard, dithering).
const SIGMA_MAX = 25;
const C = Math.sqrt(Math.PI / 2) / 6;

/** The block grid analyzeGrain measures on a w x h image. */
export function grainGrid(w, h) {
  return { cols: Math.max(0, Math.floor((w - 6) / BLOCK)), rows: Math.max(0, Math.floor((h - 6) / BLOCK)) };
}

/**
 * Grey levels (bit-identical to toGray in segments.js) and channel clipping
 * for the first `m` RGBA pixels. clip[i] is 1 where any channel is 0 or 255:
 * a blown red sign has an ordinary grey level, but its grain is diluted.
 * It is 2 where the pixel is not fully opaque: a transparent pixel reads as
 * black, and a semi-transparent one's colour is rounded by the browser, so
 * neither holds the photo's grain.
 */
export function readPixels(rgba, gray, clip, m) {
  for (let i = 0, j = 0; i < m; i++, j += 4) {
    const r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    clip[i] = rgba[j + 3] !== 255 ? 2
      : r === 0 || r === 255 || g === 0 || g === 255 || b === 0 || b === 255 ? 1 : 0;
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
 * Measures one row of blocks. `gray` may hold only the rows from `top` on (at
 * least rowSpan(by)). Pushes smooth blocks to `out`; returns how many were not
 * clipped. A pixel is clipped when its grey is below 1 or above 254, or `clip`
 * marks a channel. Blocks skipped only for a channel (strong colour) count in
 * `skips.colour`, fine pixel patterns (sigma above SIGMA_MAX) in
 * `skips.pattern`, and blocks with a pixel that is not fully opaque in
 * `skips.clear` (not part of the photo, so not in the returned count either),
 * so the app can say why too little was measured.
 * @param {Float32Array} gray luminance 0..255
 * @param {number} top image row that gray starts at
 * @param {Uint8Array} [clip] per-pixel channel clipping; without it only
 *   the grey level is checked
 * @param {{colour:number, pattern?:number, clear?:number}} [skips] counts
 *   blocks skipped for colour alone, for a fine pixel pattern, and for
 *   transparency
 */
export function grainRow(gray, w, top, by, cols, out, clip, skips) {
  let total = 0;
  const n = BLOCK * BLOCK;
  for (let bx = 0; bx < cols; bx++) {
    const x0 = 1 + bx * BLOCK, y0 = 1 + by * BLOCK;
    let sum = 0, mean = 0, slope = 0, clipped = 0, dark = 0, clear = 0;
    for (let y = y0; y < y0 + BLOCK; y++) {
      const r = (y - top) * w;
      // The 3x3 window slides: each step reads one new column.
      let i = r + x0;
      let a = gray[i - w - 1], b = gray[i - w];
      let d = gray[i - 1], v = gray[i];
      let f = gray[i + w - 1], g = gray[i + w];
      for (let x = x0; x < x0 + BLOCK; x++, i++) {
        const c = gray[i - w + 1], e = gray[i + 1], hh = gray[i + w + 1];
        mean += v;
        if (v < 1 || v > 254) { dark++; clipped++; } // black or blown grey
        else if (clip && clip[i]) clipped++; // a single channel at 0 or 255
        if (clip && clip[i] === 2) clear++; // not fully opaque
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
    // Transparent (cut-out background) or see-through: not the photo at all.
    if (clear) { if (skips) skips.clear = (skips.clear || 0) + 1; continue; }
    mean /= n;
    slope /= n;
    // No grain survives in black shadows or blown highlights. A half-blown
    // block (sky over a roofline) can have an ordinary mean but diluted grain,
    // and a row of them reads as a clean patch.
    // Negated so a non-finite grey level (NaN) is skipped too, not measured.
    if (!(mean >= 12 && mean <= 243) || dark > n / 4) continue;
    // Grey level fine, but a channel pinned: a strongly coloured area.
    if (clipped > n / 4) { if (skips) skips.colour++; continue; }
    total++;
    if (!(slope < STRUCTURE_MAX)) continue;
    const sigma = (C * sum) / n;
    if (!Number.isFinite(sigma)) continue;
    if (sigma > SIGMA_MAX) { if (skips) skips.pattern = (skips.pattern || 0) + 1; continue; }
    out.push({ x: bx, y: by, sigma, mean, slope });
  }
  return total;
}

/** Sigma as shown: two decimals rounded down, so 0.996 ("low") never shows
 *  as the threshold 1.00. */
export const sigmaText = (s) => (Math.floor(s * 100 + 1e-9) / 100).toFixed(2);

/**
 * The verdict from the measured blocks. `colour` counts skipped blocks with
 * only a channel clipped (the rest were too dark or too bright); `pattern`
 * counts fine-pattern blocks; `clear` counts transparent blocks, which are
 * neither measured nor in `total`.
 *
 * `why` explains level 'none' (else null): 'flat' when enough were measured
 * but most are perfectly flat (and pattern blocks are no more than the
 * measured ones), 'pattern' when pattern blocks alone cost enough, else 'few'.
 *
 * Level 'none' has no patches: an odd area needs measurable grain around it.
 * (paletteGrain gives why 'palette' when the file holds at most 256 colours.)
 */
export function grainResult(blocks, cols, rows, total, colour = 0, pattern = 0, clear = 0) {
  const measured = blocks.length;
  const sig = blocks.map((b) => b.sigma).sort((a, b) => a - b);
  const median = measured ? sig[Math.floor(measured / 2)] : null;
  let level = 'none';
  // Mostly exactly planar blocks (flat colour, a ramp): no camera leaves that,
  // so there is no grain to judge rather than very clean grain.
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
  return { blocks, cols, rows, measured, total, colour, clear, median, level, patches, why };
}

/**
 * The result for a file that holds at most 256 colours (a GIF, or a PNG with
 * a colour palette). Saving a photo that way replaces its grain with colour
 * steps or dithering, which read as more grain or less than the photo had and
 * can outline areas that were never odd, so nothing is measured: level 'none',
 * why 'palette', and no blocks or patches. The grid size and scale stay.
 */
export function paletteGrain(gr) {
  if (!gr || gr.why === 'palette') return gr;
  return { ...gr, blocks: [], measured: 0, median: null, level: 'none', patches: [], why: 'palette' };
}

/**
 * @param {Float32Array} gray luminance 0..255, native resolution
 * @param {Uint8Array} [clip] channel clipping from toGrayClip; pass it when
 *   the image is in colour, or a blown single channel goes unnoticed
 * @returns {{blocks: Array<{x,y,sigma,mean,slope}>, cols:number, rows:number, measured:number,
 *   total:number, colour:number, clear:number, median:number|null, level:'none'|'grainy'|'low'|'clean', patches: Array,
 *   why:'flat'|'pattern'|'few'|null}}
 */
export function analyzeGrain(gray, w, h, clip) {
  const { cols, rows } = grainGrid(w, h);
  const blocks = [];
  let total = 0;
  const skips = { colour: 0, pattern: 0, clear: 0 };
  for (let by = 0; by < rows; by++) total += grainRow(gray, w, 0, by, cols, blocks, clip, skips);
  return grainResult(blocks, cols, rows, total, skips.colour, skips.pattern, skips.clear);
}

/** Connected patches of at least six smooth blocks with far less grain than
 *  similar brightness and texture elsewhere, largest first. */
export function findPatches(blocks) {
  if (blocks.length < 24) return [];
  // Reference grain per brightness band (10 levels) and texture class. Fine
  // texture keeps more variation through JPEG than plain sky, so they are not
  // compared. Grain itself gives slope of about 0.28 sigma; only the excess is
  // texture, so a clean patch in grainy sky stays in the sky's class.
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
