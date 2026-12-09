// Canvas size limits shared by every place that draws a photo at full size.
//
// Safari (iOS and macOS) refuses canvases larger than 16,777,216 pixels
// (4096 x 4096): getContext or getImageData then fails, throws or returns a
// blank image. iPhone 15 and later save 24 MP photos by default, so a canvas
// the size of the photo does not work there. Anything that needs the whole
// photo at once draws it into a canvas of at most MAX_CANVAS_PIXELS, and maps
// coordinates back with the scale factors returned here.

/** The largest canvas area used anywhere, a little under Safari's limit. */
export const MAX_CANVAS_PIXELS = 16e6;

/**
 * The canvas size for a w x h image that keeps the aspect ratio and holds at
 * most `max` pixels. Sizes are rounded down, so cw * ch never exceeds `max`.
 * `scale` is the nominal factor; `sx` and `sy` are the exact factors along
 * each axis after rounding (canvas = photo * s, photo = canvas / s).
 * @returns {{w:number, h:number, scale:number, sx:number, sy:number}}
 */
export function fitCanvas(w, h, max = MAX_CANVAS_PIXELS) {
  const scale = Math.min(1, Math.sqrt(max / (w * h)));
  if (scale >= 1) return { w, h, scale: 1, sx: 1, sy: 1 };
  // A side that rounds up to 1 px takes room from the other one.
  let cw = Math.max(1, Math.floor(w * scale));
  const ch = Math.max(1, Math.min(Math.floor(h * scale), Math.floor(max / cw)));
  cw = Math.max(1, Math.min(cw, Math.floor(max / ch)));
  return { w: cw, h: ch, scale, sx: cw / w, sy: ch / h };
}

/**
 * The window of the photo that edge snapping needs around point p: every
 * pixel within `radius` of it, plus one pixel for the edge filter, clipped to
 * the w x h image. Snapping on this crop gives the same answer as snapping on
 * the whole photo, without drawing the whole photo.
 * @returns {{x:number, y:number, w:number, h:number}}
 */
export function snapWindow(p, radius, w, h) {
  const cx = Math.round(p.x), cy = Math.round(p.y), r = radius + 1;
  const x0 = Math.max(0, Math.min(w - 1, cx - r));
  const y0 = Math.max(0, Math.min(h - 1, cy - r));
  const x1 = Math.max(x0 + 1, Math.min(w, cx + r + 1));
  const y1 = Math.max(y0 + 1, Math.min(h, cy + r + 1));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
