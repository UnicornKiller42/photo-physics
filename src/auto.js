// The automatic pass that runs when an image opens: straight-line structure
// (lens distortion, vanishing points and horizon) and grain in smooth areas.
// Browser glue around the pure modules segments.js, lens.js, vanish.js and
// grain.js.

import { toGray, detectSegments } from './segments.js';
import { groupByVanishingPoint, autoHorizon } from './vanish.js';
import { analyzeGrain } from './grain.js';
import { measureDistortion, undistortSegments, distort } from './lens.js';

const LINE_SIDE = 1024; // working size for line detection
const MAX_GRAIN_PIXELS = 24e6; // larger images are measured on a reduced copy

const tick = () => new Promise((r) => setTimeout(r, 0));

function pixels(img, w, h) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

/**
 * @param {HTMLImageElement} img
 * @param {number} w natural width
 * @param {number} h natural height
 * @param {(step:string)=>void} [onStep] progress callback
 */
export async function runAuto(img, w, h, onStep = () => {}) {
  onStep('Finding straight edges…');
  await tick();
  const k = Math.min(1, LINE_SIDE / Math.max(w, h));
  const lw = Math.max(1, Math.round(w * k));
  const lh = Math.max(1, Math.round(h * k));
  const small = toGray(pixels(img, lw, lh), lw, lh);
  const found = detectSegments(small, lw, lh);

  onStep('Measuring lens distortion and grouping lines…');
  await tick();
  const { segs, lens, groups, horizon } = analyzeLines(found, small, lw, lh, w, h);

  onStep('Measuring grain in smooth areas…');
  await tick();
  const gk = Math.min(1, Math.sqrt(MAX_GRAIN_PIXELS / (w * h)));
  const gw = Math.round(w * gk);
  const gh = Math.round(h * gk);
  const grain = analyzeGrain(toGray(pixels(img, gw, gh), gw, gh), gw, gh);
  grain.scale = gk;
  grain.reduced = gk < 1;

  return { segCount: segs.length, groups, horizon, grain, lens };
}

/**
 * The line pass, without the DOM: lens distortion from long edges, then
 * vanishing-point groups and the horizon test, on straightened edges when
 * the lens clearly bends them.
 * @param {Array} found segments detected in the working-size grey image
 * @param {Float32Array} small that grey image
 * @param {number} lw working width
 * @param {number} lh working height
 * @param {number} w full width
 * @param {number} h full height
 * @param {object} [opt] options for autoHorizon
 */
export function analyzeLines(found, small, lw, lh, w, h, opt = {}) {
  const k = Math.min(1, LINE_SIDE / Math.max(w, h)); // as in runAuto
  const segs = found.map((s) => ({
    a: { x: s.a.x / k, y: s.a.y / k },
    b: { x: s.b.x / k, y: s.b.y / k },
    length: s.length / k,
  }));
  // k1 is in units of the half-diagonal, so it carries over to full size.
  const lens = measureDistortion(found, lw, lh, { gray: small });
  lens.corrected = lens.significant;
  // With a bent lens, group the straightened edges, then put the results
  // back where the edges are in the photo for drawing.
  const work = lens.corrected ? undistortSegments(segs, lens.k1, w, h) : segs;
  const groups = groupByVanishingPoint(work, w, h);
  const horizon = autoHorizon(groups, w, h, opt);
  if (lens.corrected) toPhoto(groups, horizon, lens.k1, w, h);
  return { segs, lens, groups, horizon };
}

/** Results computed on undistorted edges, moved back into the photo for
 *  drawing. Vanishing points keep `vph` in corrected coordinates for the
 *  analysis; `vp` becomes where that point appears in the photo. */
function toPhoto(groups, horizon, k1, w, h) {
  const back = (s) => s.orig || s;
  const where = (vp) => (vp.infinite ? vp : distort(vp, k1, w, h) || { infinite: true, dx: vp.x - w / 2, dy: vp.y - h / 2 });
  for (const g of groups) { g.segments = g.segments.map(back); g.vp = where(g.vp); }
  for (const r of horizon.regions || []) {
    for (const g of r.groups) { g.segments = g.segments.map(back); g.vp = where(g.vp); }
    const all = r.groups.flatMap((g) => g.segments);
    r.x0 = Math.min(...all.map((s) => Math.min(s.a.x, s.b.x)));
    r.y0 = Math.min(...all.map((s) => Math.min(s.a.y, s.b.y)));
    r.x1 = Math.max(...all.map((s) => Math.max(s.a.x, s.b.x)));
    r.y1 = Math.max(...all.map((s) => Math.max(s.a.y, s.b.y)));
  }
  const un = groups.unassigned || [];
  for (let i = 0; i < un.length; i++) un[i] = back(un[i]);
}
