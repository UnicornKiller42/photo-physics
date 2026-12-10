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

/** The longest canvas side used where a photo is read in pieces: Chrome and
 *  Firefox refuse a canvas with a side over 32,767 px whatever its area, and
 *  a stitched panorama can be that wide while under MAX_CANVAS_PIXELS. */
export const MAX_CANVAS_SIDE = 16384;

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

// ---------- fitting the photo into the stage ----------

/** The margin around the fitted photo: tighter on a phone-size stage. */
export const fitMargin = (stageWidth) => (stageWidth < 600 ? 12 : 28);

/**
 * Where the floating button groups (zoom, and undo while marking) stop the
 * fit, from their on-screen rects. `stage` and `rects` are in viewport pixels,
 * as getBoundingClientRect gives them; the answer is in stage pixels. A group
 * taller than wide is a column at the right edge: the photo ends at its left
 * edge (`right`). Very short phone screens lay the group out as a row above
 * the photo: the photo starts below it (`top`), or ends left of it
 * (`rowLeft`), whichever leaves it larger (see fitPhoto). Hidden groups
 * measure zero and count for nothing.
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
 * The view that fits a w x h photo whole into the visible rect `vr` (stage
 * pixels) with `pad` around it, centred in what is left once the buttons'
 * `edges` (see buttonEdges) are taken out. Without edges it is the plain
 * fit. Before layout settles the area can be tiny: it never drops below
 * 80 px a side, and the scale stays positive.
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
  // A row of buttons is short and wide: on a short screen, keeping the photo
  // beside it can cost far less height than starting below it.
  if (!(edges.top > 0) || edges.rowLeft == null) return below;
  const beside = into(Math.min(edges.right, edges.rowLeft), -Infinity);
  return beside.scale > below.scale ? beside : below;
}
