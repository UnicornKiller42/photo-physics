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

function mag(g, w, h, x, y) {
  const at = (xx, yy) => g[Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))];
  const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1) + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
  const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1) + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
  return Math.hypot(gx, gy);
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
  return best ? { x: best.x + 0.5, y: best.y + 0.5 } : { x: p.x, y: p.y };
}

// Largest search radius in photo pixels: the search costs radius squared,
// and 3200 px (a panorama zoomed far out) took seconds and a 41 MP canvas.
export const MAX_SNAP_RADIUS = 96;

/** How far, in photo pixels, a point may snap at view scale `scale`
 *  (screen px per photo px): about 8 screen px. 0 means no snapping, as
 *  when zoomed in far enough to see single pixels. */
export function snapRadius(scale) {
  const r = Math.round(8 / scale);
  return r >= 1 ? Math.min(MAX_SNAP_RADIUS, r) : 0;
}
