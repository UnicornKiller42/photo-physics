// Report edge cases: labels on the figure flip against the figure, not the
// screen; a very tall photo still gives a page Safari can encode; damaged
// analysis files give readable messages; and an opened image lets go of its
// file's bytes. The app.js pieces are lifted from its source and run against
// stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAnalysis, renderReport, figureBox, FORMAT, FIGURE_WIDTH, MAX_FIGURE_HEIGHT, MAX_PAGE_PIXELS } from '../src/report.js';
import { MAX_CANVAS_SIDE } from '../src/canvas.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

test('report figure labels flip against the figure, and the screen bounds come back', () => {
  const code = slice('function renderFigure(show) {', '\n}\n');
  const seen = [];
  const screen = { x: 0, y: 110, w: 319, h: 400 };
  const run = new Function('screen', 'seen', `
    let ctx = { scale() {}, drawImage() {} };
    let rectOverride = null;
    let tagArea = { w: 375, h: 700 };
    let tagBounds = screen;
    const state = { w: 800, h: 1600, view: { scale: 1, tx: 0, ty: 0 }, selected: null, hover: null, pending: null };
    let tagQueue = null;
    const placed = [];
    const placeLabels = () => placed.push(tagQueue);
    const reportMod = { FIGURE_WIDTH: ${FIGURE_WIDTH} };
    const fitCanvas = () => ({ scale: 1 });
    const MAX_CANVAS_SIDE = ${MAX_CANVAS_SIDE};
    const stopViewAnim = () => {};
    const photoFor = () => ({});
    const document = { createElement: () => ({ getContext: () => ({ scale() {}, drawImage() {} }) }) };
    const note = () => seen.push({ tagBounds, tagArea, tagQueue, rectOverride: { ...rectOverride } });
    const drawAuto = note, drawRegions = note, drawShadows = note, drawLines = note, drawReflections = note;
    ${code}
    const cv = renderFigure(new Set(['shadows']));
    return { cv, tagBounds, tagArea, tagQueue, placed };
  `);
  const out = run(screen, seen);
  assert.equal(seen.length, 1);
  const r = seen[0].rectOverride;
  // What visibleRect() returns under rectOverride: the whole figure.
  assert.deepEqual(seen[0].tagBounds, { x: 0, y: 0, w: r.width, h: r.height });
  assert.equal(seen[0].tagArea, null);
  assert.equal(out.tagBounds, screen);
  assert.deepEqual(out.tagArea, { w: 375, h: 700 });
  // Labels queue while the marks draw and are placed once at the end, and
  // the queue is gone afterwards.
  assert.ok(Array.isArray(seen[0].tagQueue));
  assert.equal(out.placed.length, 1);
  assert.equal(out.placed[0], seen[0].tagQueue);
  assert.equal(out.tagQueue, null);
  assert.match(slice('function visibleRect(', '\n}\n'), /if \(rectOverride\) return \{ x: 0, y: 0, w: r\.width, h: r\.height \};/);
});

// A canvas stand-in that records where the figure is drawn.
function fakeDom() {
  const draws = [];
  const ctx = new Proxy({}, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') return (s) => ({ width: String(s).length * 18 });
      if (k === 'drawImage') return (img, x, y, w, h) => draws.push({ img, x, y, w, h });
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  globalThis.Path2D = class { arc() {} roundRect() {} };
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext() { ctx.canvas = this; return ctx; } }),
    createElementNS: () => ({ setAttribute() {}, children: [] }),
  };
  return draws;
}

const meta = (w, h, cards = []) => ({ name: 'tall.png', w, h, hash: null, date: '', ids: [], summary: { status: 'ok', title: 'Nothing found', sub: '' }, cards });

test('a very tall screenshot gives a page under Safari\'s canvas limit, photo scaled with its marks', () => {
  const draws = fakeDom();
  // A 1170 × 20000 screenshot, its figure rendered 1000 wide.
  const figure = { width: 1000, height: Math.round(20000 * 1000 / 1170) };
  const cards = [{ id: 'grain', status: 'lead', items: [{ key: 'patch', status: 'lead', box: [0, 0, 1170, 20000] }] }];
  const page = renderReport(figure, meta(1170, 20000, cards));
  assert.ok(page.width * page.height <= MAX_PAGE_PIXELS, `${page.width} × ${page.height}`);
  assert.ok(page.height <= MAX_FIGURE_HEIGHT + 3000);
  const d = draws.filter((x) => x.img === figure).pop();
  assert.ok(d.h <= MAX_FIGURE_HEIGHT);
  // Aspect kept, centred in the column.
  assert.ok(Math.abs(d.w / d.h - figure.width / figure.height) < 0.01);
  assert.ok(Math.abs(d.x - 40 - (FIGURE_WIDTH - d.w) / 2) <= 1);
});

test('a normal photo keeps the full column width', () => {
  const draws = fakeDom();
  const figure = { width: 1000, height: 750 };
  renderReport(figure, meta(4000, 3000));
  const d = draws.filter((x) => x.img === figure).pop();
  assert.deepEqual([d.x, d.w, d.h], [40, FIGURE_WIDTH, 750]);
  assert.deepEqual(figureBox(1000, 750), { x: 0, w: FIGURE_WIDTH, h: 750 });
  const tall = figureBox(1000, 20000);
  assert.equal(tall.h, MAX_FIGURE_HEIGHT);
  assert.equal(tall.w, 150);
});

test('null entries in an analysis give a readable error, not a TypeError', () => {
  const cases = [
    [{ shadows: [null] }, /invalid shadow/],
    [{ lineGroups: [null] }, /invalid line group/],
    [{ lineGroups: [{ lines: [null] }] }, /invalid line\./],
    [{ reflections: [7] }, /invalid reflection/],
  ];
  for (const [extra, re] of cases) {
    let err;
    try { parseAnalysis({ format: FORMAT, ...extra }); } catch (e) { err = e; }
    assert.equal(err?.constructor, Error, JSON.stringify(extra));
    assert.match(err.message, re);
  }
});

test('loading an analysis shows a plain message for engine errors', async () => {
  const code = slice('async function loadAnalysisFile(file) {', '\n}\n');
  const hints = [];
  const make = (thrown) => new Function('hints', 'thrown', `
    const state = { img: {}, anaRun: 0, fileRun: 0 };
    const setHint = (t) => hints.push(t);
    const reportMod = { parseAnalysis: () => { throw thrown; } };
    ${code}
    return loadAnalysisFile;
  `)(hints, thrown);
  const file = { text: async () => '{}' };
  await make(new TypeError("Cannot read properties of null (reading 'kind')"))(file);
  await make(new Error('The analysis contains an invalid point.'))(file);
  assert.deepEqual(hints, ['That file could not be read as a Photo Physics analysis.', 'The analysis contains an invalid point.']);
});

test('an opened image drops its error handler and the file bytes', () => {
  const code = slice('function loadImage(url', '\n}\n');
  const onload = code.slice(code.indexOf('img.onload = async () => {'));
  assert.match(onload.slice(0, 300), /img\.onerror = null;\s*(\/\/[^\n]*\n\s*)*bytes = null;/);
});
