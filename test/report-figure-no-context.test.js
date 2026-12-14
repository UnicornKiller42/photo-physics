// iOS Safari hands out no 2D context once the page's canvas memory is used up,
// which a large photo with its reduced copies can reach. Saving the report
// then fails, but the screen must keep its own drawing context: before, the
// figure's null context replaced it and every later frame threw, so the photo
// stopped redrawing. The renderFigure piece is lifted from src/app.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FIGURE_WIDTH } from '../src/report.js';
import { fitCanvas, MAX_CANVAS_SIDE } from '../src/canvas.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const a = src.indexOf('function renderFigure(show) {');
const code = src.slice(a, src.indexOf('\n}\n', a) + 3);

function attempt() {
  const run = new Function('FIGURE_WIDTH', 'fitCanvas', 'MAX_CANVAS_SIDE', `
    const screen = { screen: true, scale() {}, drawImage() {} };
    let ctx = screen;
    let rectOverride = null, tagArea = null, tagBounds = null, tagQueue = null;
    const view = { scale: 0.2, tx: 5, ty: 7 };
    const state = { w: 8000, h: 6000, view, selected: null, hover: null, pending: null };
    const reportMod = { FIGURE_WIDTH };
    const released = [];
    const releaseCanvas = (cv) => { released.push(cv); if (cv) { cv.width = 0; cv.height = 0; } };
    const stopViewAnim = () => {}, placeLabels = () => {};
    const photoFor = () => ({});
    const drawAuto = () => {}, drawRegions = () => {}, drawShadows = () => {}, drawLines = () => {}, drawReflections = () => {};
    const made = [];
    const document = { createElement: () => { const cv = { getContext: () => null }; made.push(cv); return cv; } };
    ${code}
    let error = null;
    try { renderFigure(new Set(['shadows'])); } catch (e) { error = e; }
    return { error, ctx, screen, state, view, rectOverride, made, released };
  `);
  return run(FIGURE_WIDTH, fitCanvas, MAX_CANVAS_SIDE);
}

test('a figure canvas with no context fails without taking the screen context', () => {
  const out = attempt();
  assert.ok(out.error, 'the report build is told it failed');
  assert.equal(out.ctx, out.screen, 'the screen keeps drawing with its own context');
  assert.equal(out.state.view, out.view, 'the view is left as it was');
  assert.equal(out.rectOverride, null);
});

test('the unusable figure canvas is freed at once', () => {
  const out = attempt();
  assert.equal(out.made.length, 1);
  assert.ok(out.released.includes(out.made[0]), 'Safari counts canvas memory until it is freed');
});
