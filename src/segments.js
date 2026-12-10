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
  if (!(sigma > 0)) return Float32Array.from(src);
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(r * 2 + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); sum += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  // Edges are clamped (repeat the border pixel); the interior needs no clamp.
  // Same products in the same order either way, so the output is identical.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let a = 0;
      if (x >= r && x < w - r) {
        for (let i = -r, p = row + x - r; i <= r; i++, p++) a += k[i + r] * src[p];
      } else {
        for (let i = -r; i <= r; i++) a += k[i + r] * src[row + Math.min(w - 1, Math.max(0, x + i))];
      }
      tmp[row + x] = a;
    }
  }
  for (let y = 0; y < h; y++) {
    const row = y * w;
    if (y >= r && y < h - r) {
      for (let x = 0; x < w; x++) {
        let a = 0;
        for (let i = -r, p = row - r * w + x; i <= r; i++, p += w) a += k[i + r] * tmp[p];
        out[row + x] = a;
      }
    } else {
      for (let x = 0; x < w; x++) {
        let a = 0;
        for (let i = -r; i <= r; i++) a += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
        out[row + x] = a;
      }
    }
  }
  return out;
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
  const minLength = opt.minLength ?? Math.max(20, Math.round(Math.max(w, h) * 0.025));
  const minMag = opt.minMag ?? 5.2; // LSD's default: q = 2 at 22.5 degrees
  const img = blur(gray, w, h, 0.8);

  // 2x2 gradient, as in LSD; values sit at pixel corners.
  const mag = new Float32Array(w * h);
  const ang = new Float32Array(w * h);
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      const A = img[i], B = img[i + 1], C = img[i + w], D = img[i + w + 1];
      const gx = (B + D - A - C) / 2;
      const gy = (C + D - A - B) / 2;
      mag[i] = Math.hypot(gx, gy);
      ang[i] = Math.atan2(gx, -gy); // level-line angle
    }
  }

  // Seeds in order of decreasing gradient magnitude (coarse bucket sort).
  const BINS = 1024;
  let maxMag = 0;
  for (let i = 0; i < mag.length; i++) if (mag[i] > maxMag) maxMag = mag[i];
  const buckets = Array.from({ length: BINS }, () => []);
  for (let i = 0; i < mag.length; i++) {
    if (mag[i] > minMag) buckets[Math.min(BINS - 1, Math.floor((mag[i] / maxMag) * BINS))].push(i);
  }

  const used = new Uint8Array(w * h);
  const segs = [];
  const stack = [];
  const region = [];
  for (let b = BINS - 1; b >= 0; b--) {
    for (const seed of buckets[b]) {
      if (used[seed]) continue;
      // Grow a region of neighbours with a similar level-line angle.
      region.length = 0;
      stack.length = 0;
      stack.push(seed);
      used[seed] = 1;
      let sx = Math.cos(ang[seed]), sy = Math.sin(ang[seed]);
      let theta = ang[seed];
      while (stack.length) {
        const p = stack.pop();
        region.push(p);
        const px = p % w, py = (p - px) / w;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= h - 1) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx;
            if (nx < 0 || nx >= w - 1) continue;
            const q = ny * w + nx;
            if (used[q] || mag[q] <= minMag) continue;
            let d = Math.abs(ang[q] - theta);
            if (d > Math.PI) d = 2 * Math.PI - d;
            if (d > TAU) continue;
            used[q] = 1;
            stack.push(q);
            sx += Math.cos(ang[q]);
            sy += Math.sin(ang[q]);
            theta = Math.atan2(sy, sx);
          }
        }
      }
      if (region.length < minLength * 0.75) continue;
      const seg = fitSegment(region, w, mag);
      if (seg && seg.length >= minLength && seg.length >= seg.width * 5) segs.push(seg);
    }
  }
  return segs;
}

/** Principal axis of a pixel region, weighted by gradient magnitude. */
function fitSegment(region, w, mag) {
  let sw = 0, mx = 0, my = 0;
  for (const p of region) {
    const x = (p % w) + 0.5, y = Math.floor(p / w) + 0.5, m = mag[p];
    sw += m; mx += m * x; my += m * y;
  }
  mx /= sw; my /= sw;
  let cxx = 0, cyy = 0, cxy = 0;
  for (const p of region) {
    const x = (p % w) + 0.5 - mx, y = Math.floor(p / w) + 0.5 - my, m = mag[p];
    cxx += m * x * x; cyy += m * y * y; cxy += m * x * y;
  }
  const t = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const ux = Math.cos(t), uy = Math.sin(t);
  let lo = Infinity, hi = -Infinity, wsum = 0;
  for (const p of region) {
    const x = (p % w) + 0.5 - mx, y = Math.floor(p / w) + 0.5 - my;
    const s = x * ux + y * uy;
    if (s < lo) lo = s;
    if (s > hi) hi = s;
    wsum += Math.abs(-x * uy + y * ux);
  }
  const length = hi - lo;
  const width = Math.max(1, (2 * wsum) / region.length);
  // A region that is long but sparse (a curve or texture) is not a line.
  if (region.length < length * 0.7) return null;
  return {
    a: { x: mx + ux * lo, y: my + uy * lo },
    b: { x: mx + ux * hi, y: my + uy * hi },
    length,
    width,
  };
}
