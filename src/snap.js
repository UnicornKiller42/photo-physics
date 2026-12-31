// Snap a marked point to the nearest strong edge, so hand-placed endpoints
// land on the actual edge rather than a pixel or two beside it.
// Works on a grayscale array (row-major, values 0..255).

export function toGray(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    g[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  }
  return g;
}

// Sobel gradient [gx, gy] at (x, y), clamping reads at the border.
function sobel(g, w, h, x, y) {
  const at = (xx, yy) => g[Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))];
  const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1) + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
  const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1) + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
  return [gx, gy];
}

function mag(g, w, h, x, y) {
  return Math.hypot(...sobel(g, w, h, x, y));
}

// Sobel peaks beside an edge, not on it: a step edge gives two equal peaks
// either side of the boundary, a 1-px line two peaks one pixel either side of
// the line (and ~0 on it). Snap to the boundary or the line between them, not
// to whichever peak the scan met first. Steps across the edge only.
function refinePeak(g, w, h, b) {
  const m = mag(g, w, h, b.x, b.y);
  const [gx, gy] = sobel(g, w, h, b.x, b.y);
  const [ux, uy] = Math.abs(gx) >= Math.abs(gy) ? [1, 0] : [0, 1];
  const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
  const side = (s) => (inside(b.x + s * ux, b.y + s * uy) ? mag(g, w, h, b.x + s * ux, b.y + s * uy) : 0);
  const mp = side(1), mm = side(-1);
  // Both neighbours strong and neither above it: a soft edge peaking on this
  // pixel, so it stays (stepping to one side would shift it half a pixel).
  if (mp >= 0.9 * m || mm >= 0.9 * m) {
    if (mp >= 0.9 * m && mm >= 0.9 * m && Math.max(mp, mm) <= m) return { x: b.x + 0.5, y: b.y + 0.5 };
    const s = mp >= mm ? 1 : -1;
    return { x: b.x + 0.5 + s * ux / 2, y: b.y + 0.5 + s * uy / 2 };
  }
  for (const s of [1, -1]) {
    const x1 = b.x + s * ux, y1 = b.y + s * uy, x2 = b.x + 2 * s * ux, y2 = b.y + 2 * s * uy;
    if (!inside(x1, y1)) continue;
    const m1 = s === 1 ? mp : mm;
    if (inside(x2, y2) && m1 < 0.5 * m && mag(g, w, h, x2, y2) >= 0.9 * m) return { x: x1 + 0.5, y: y1 + 0.5 };
  }
  return { x: b.x + 0.5, y: b.y + 0.5 };
}

/** The photo pixel a point falls in: pixel (x, y) covers [x, x + 1) x [y, y + 1).
 *  A snap depends only on this pixel, not on where inside it the point sits,
 *  so the loupe can key its preview on it and still match the snap on release. */
export function snapCell(p) {
  return { x: Math.floor(p.x), y: Math.floor(p.y) };
}

// Returns the refined point, or the original when no edge is clearly present.
// `minContrast` is the smallest Sobel magnitude that counts as an edge.
export function snapToEdge(gray, w, h, p, radius = 6, minContrast = 60) {
  if (!(radius >= 1)) return { x: p.x, y: p.y };
  // Search around the pixel the point falls in, and measure distances from
  // that pixel's centre to each candidate's centre, the point it snaps to.
  const { x: cx, y: cy } = snapCell(p);
  let best = null;
  let bestScore = 0;
  for (let y = cy - radius; y <= cy + radius; y++) {
    for (let x = cx - radius; x <= cx + radius; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const d = Math.hypot(x - cx, y - cy);
      if (d > radius) continue;
      const m = mag(gray, w, h, x, y);
      if (m < minContrast) continue;
      const score = m * (1 - 0.5 * d / radius);
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
  }
  return best ? refinePeak(gray, w, h, best) : { x: p.x, y: p.y };
}

// Largest search radius in photo pixels: the search costs radius squared,
// and 3200 px (a panorama zoomed far out) took seconds and a 41 MP canvas.
export const MAX_SNAP_RADIUS = 96;

/**
 * Marks with their tolerance widened for how exactly their points could be
 * placed: 1.5 screen pixels each, at the zoom it was placed at (px, photo
 * pixels per screen pixel, kept with it) or, when unknown, with the photo
 * `size` (its longer side) shown 1000 pixels long. long: at least ten
 * times the allowance. short: the marks that are not, by index, without
 * those whose points share one spot.
 */
export function widen(list, size) {
  const px = (p) => Math.max(1, Math.min(size / 200, p.px > 0 ? p.px : size / 1000));
  const short = [];
  const marks = list.map((k, i) => {
    const a = k.s || k.p || k.a, b = k.o || k.n || k.b;
    const off = 1.5 * (px(a) + px(b)) / Math.hypot(b.x - a.x, b.y - a.y);
    if (off > 0.1 && off < 1e9) short.push(i);
    return { ...k, long: off <= 0.1, deg: Math.hypot(k.deg ?? 1, Math.atan(off) * 180 / Math.PI) };
  });
  return { marks, short };
}

/** How far, in photo pixels, a point may snap at view scale `scale`
 *  (screen px per photo px): about 8 screen px. 0 means no snapping, as
 *  when zoomed in far enough to see single pixels. */
export function snapRadius(scale) {
  const r = Math.round(8 / scale);
  return r >= 1 ? Math.min(MAX_SNAP_RADIUS, r) : 0;
}
