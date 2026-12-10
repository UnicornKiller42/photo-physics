// A small photo's report figure is drawn at the report's width, so the page
// does not stretch a tiny figure (and its marks and labels) into a blur. The
// renderFigure piece is lifted from src/app.js and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIGURE_WIDTH, figureBox } from '../src/report.js';
import { fitCanvas, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } from '../src/canvas.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const a = src.indexOf('function renderFigure(show) {');
const code = src.slice(a, src.indexOf('\n}\n', a) + 3);

function figure(w, h) {
  const run = new Function('w', 'h', 'FIGURE_WIDTH', 'fitCanvas', 'MAX_CANVAS_SIDE', `
    const draws = [];
    let ctx = null;
    let rectOverride = null, tagArea = null, tagBounds = null, tagQueue = null;
    const state = { w, h, view: { scale: 1, tx: 0, ty: 0 }, selected: null, hover: null, pending: null };
    const reportMod = { FIGURE_WIDTH };
    const stopViewAnim = () => {}, placeLabels = () => {};
    const photoFor = () => ({ photo: true });
    const drawAuto = () => {}, drawRegions = () => {}, drawShadows = () => {}, drawLines = () => {}, drawReflections = () => {};
    const document = { createElement: () => {
      const g = { s: 1, scale(x) { this.s *= x; }, drawImage(img, x, y, dw, dh) { draws.push({ img, smooth: this.imageSmoothingEnabled, w: dw * this.s, h: dh * this.s }); } };
      return { getContext: () => g };
    } };
    ${code}
    const cv = renderFigure(new Set());
    return { cv, draws };
  `);
  return run(w, h, FIGURE_WIDTH, fitCanvas, MAX_CANVAS_SIDE);
}

test('a 50 x 50 photo gives a figure as wide as the report, drawn without blur', () => {
  const { cv, draws } = figure(50, 50);
  assert.equal(cv.width, FIGURE_WIDTH);
  assert.equal(cv.height, FIGURE_WIDTH);
  // The page then draws it at its own size: no stretching.
  assert.equal(figureBox(cv.width, cv.height).w, cv.width);
  const photo = draws.find((d) => d.img.photo);
  assert.ok(Math.abs(photo.w - FIGURE_WIDTH) < 1e-6 && Math.abs(photo.h - FIGURE_WIDTH) < 1e-6);
  assert.equal(photo.smooth, false, 'a 20x enlargement keeps sharp pixels');
});

test('a slightly small photo is smoothed, and a large one is scaled down and smoothed', () => {
  for (const [w, h] of [[600, 400], [4000, 3000]]) {
    const { cv, draws } = figure(w, h);
    assert.equal(cv.width, FIGURE_WIDTH);
    assert.equal(cv.height, Math.round((h * FIGURE_WIDTH) / w));
    assert.equal(draws.find((d) => d.img.photo).smooth, true, `${w} x ${h}`);
  }
});

test('a small but very tall photo is still capped by area', () => {
  const { cv } = figure(10, 400000);
  assert.ok(cv.width * cv.height <= MAX_CANVAS_PIXELS, `${cv.width} x ${cv.height}`);
  assert.ok(cv.width < FIGURE_WIDTH);
});

// Chrome and Firefox refuse a canvas with a side over 32,767 px whatever its
// area, so a thin strip must be capped by its long side as well.
test('a thin, very tall strip keeps both sides within the canvas limit', () => {
  for (const [w, h] of [[120, 9000], [400, 30000], [9000, 120]]) {
    const { cv, draws } = figure(w, h);
    assert.ok(Math.max(cv.width, cv.height) <= MAX_CANVAS_SIDE, `${w} x ${h}: ${cv.width} x ${cv.height}`);
    assert.ok(cv.width * cv.height <= MAX_CANVAS_PIXELS, `${w} x ${h}: ${cv.width} x ${cv.height}`);
    // The photo still fills the figure, keeping its aspect ratio.
    const photo = draws.find((d) => d.img.photo);
    assert.ok(Math.abs(photo.w - cv.width) <= 1 && Math.abs(photo.h - cv.height) <= 1, `${w} x ${h}`);
    assert.ok(Math.abs(cv.height - (cv.width * h) / w) <= 1 || Math.abs(cv.width - (cv.height * w) / h) <= 1, `${w} x ${h}`);
  }
});
