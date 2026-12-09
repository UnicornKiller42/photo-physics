// The automatic pass that runs when an image opens: straight-line structure
// (vanishing points and horizon) and grain in smooth areas. Browser glue
// around the pure modules segments.js, vanish.js and grain.js.

import { toGray, detectSegments } from './segments.js';
import { groupByVanishingPoint, autoHorizon } from './vanish.js';
import { analyzeGrain } from './grain.js';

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
  const segs = detectSegments(small, lw, lh).map((s) => ({
    a: { x: s.a.x / k, y: s.a.y / k },
    b: { x: s.b.x / k, y: s.b.y / k },
    length: s.length / k,
  }));

  onStep('Grouping lines by vanishing point…');
  await tick();
  const groups = groupByVanishingPoint(segs, w, h);
  const horizon = autoHorizon(groups, w, h);

  onStep('Measuring grain in smooth areas…');
  await tick();
  const gk = Math.min(1, Math.sqrt(MAX_GRAIN_PIXELS / (w * h)));
  const gw = Math.round(w * gk);
  const gh = Math.round(h * gk);
  const grain = analyzeGrain(toGray(pixels(img, gw, gh), gw, gh), gw, gh);
  grain.scale = gk;
  grain.reduced = gk < 1;

  return { segCount: segs.length, groups, horizon, grain };
}
