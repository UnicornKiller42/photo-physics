// Canvas size limits for drawing a photo at full size.
//
// Safari (iOS and macOS) refuses canvases over 4096 x 4096 pixels: getContext
// or getImageData fails, throws or returns a blank image, and recent iPhones
// save 24 MP photos. Whole-photo work uses a canvas of at most
// MAX_CANVAS_PIXELS and maps coordinates back with the scales returned here.

/** The largest canvas area used anywhere, a little under Safari's limit. */
export const MAX_CANVAS_PIXELS = 16e6;

/** The longest canvas side (fitCanvas, and photos read in pieces): Chrome and Firefox
 *  refuse a side over 32,767 px whatever the area (wide panoramas). */
export const MAX_CANVAS_SIDE = 16384;

/**
 * Canvas size for a w x h image keeping the aspect ratio, at most `max` pixels
 * and no side over `side` (rounded down): a wide panorama under the area cap
 * would still be refused by Chrome and Firefox. `sx`/`sy` are the exact
 * per-axis factors after rounding (canvas = photo * s).
 * @returns {{w:number, h:number, scale:number, sx:number, sy:number}}
 */
export function fitCanvas(w, h, max = MAX_CANVAS_PIXELS, side = MAX_CANVAS_SIDE) {
  const scale = Math.min(1, Math.sqrt(max / (w * h)), side / Math.max(w, h));
  if (scale >= 1) return { w, h, scale: 1, sx: 1, sy: 1 };
  // A side that rounds up to 1 px takes room from the other one.
  let cw = Math.max(1, Math.min(side, Math.floor(w * scale)));
  const ch = Math.max(1, Math.min(side, Math.floor(h * scale), Math.floor(max / cw)));
  cw = Math.max(1, Math.min(cw, Math.floor(max / ch)));
  return { w: cw, h: ch, scale, sx: cw / w, sy: ch / h };
}

/**
 * The crop edge snapping needs around p: every pixel within `radius`, two more
 * that the edge refinement reads across a line (src/snap.js), and one for the
 * edge filter, clipped to the image. Snapping here matches snapping on the
 * whole photo.
 * @returns {{x:number, y:number, w:number, h:number}}
 */
export function snapWindow(p, radius, w, h) {
  // The pixel the point falls in, as snapToEdge searches around (snapCell).
  const cx = Math.floor(p.x), cy = Math.floor(p.y), r = radius + 3;
  const x0 = Math.max(0, Math.min(w - 1, cx - r));
  const y0 = Math.max(0, Math.min(h - 1, cy - r));
  const x1 = Math.max(x0 + 1, Math.min(w, cx + r + 1));
  const y1 = Math.max(y0 + 1, Math.min(h, cy + r + 1));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// ---------- fitting the photo into the stage ----------

/** The margin around the fitted photo: tighter on a phone-size stage. */
export const fitMargin = (stageWidth) => (stageWidth < 600 ? 12 : 28);

/**
 * Where the floating button groups stop the fit. `stage` and `rects` are
 * viewport pixels (getBoundingClientRect); the answer is stage pixels. A
 * column at the right edge sets `right`. On very short screens the group is a
 * row above the photo: the photo starts below it (`top`) or ends left of it
 * (`rowLeft`), whichever is larger (see fitPhoto). Hidden groups count zero.
 * @returns {{right:number, top:number, rowLeft:number}}
 */
export function buttonEdges(stage, rects) {
  let right = stage.width;
  let top = 0;
  let rowLeft = stage.width;
  for (const b of rects) {
    if (!b.width || !b.height) continue;
    if (b.height >= b.width) right = Math.min(right, b.left - stage.left);
    else {
      top = Math.max(top, b.bottom - stage.top);
      rowLeft = Math.min(rowLeft, b.left - stage.left);
    }
  }
  return { right, top, rowLeft };
}

/**
 * The view fitting a w x h photo into `vr` (stage pixels) with `pad`, centred
 * in what the buttons' `edges` leave. Before layout settles the area can be
 * tiny, so it never drops below 80 px a side.
 * @returns {{scale:number, tx:number, ty:number}}
 */
export function fitPhoto(w, h, vr, pad, edges = null) {
  const into = (right, top) => {
    const x1 = Math.min(vr.x + vr.w, right);
    const y0 = Math.max(vr.y, top);
    const aw = Math.max(80, x1 - vr.x);
    const ah = Math.max(80, vr.y + vr.h - y0);
    const s = Math.max(0.01, Math.min((aw - pad * 2) / w, (ah - pad * 2) / h));
    return { scale: s, tx: vr.x + (aw - w * s) / 2, ty: y0 + (ah - h * s) / 2 };
  };
  if (!edges) return into(Infinity, -Infinity);
  const below = into(edges.right, edges.top);
  // On a short screen, sitting beside a button row can cost less than below.
  if (!(edges.top > 0) || edges.rowLeft == null) return below;
  const beside = into(Math.min(edges.right, edges.rowLeft), -Infinity);
  return beside.scale > below.scale ? beside : below;
}
