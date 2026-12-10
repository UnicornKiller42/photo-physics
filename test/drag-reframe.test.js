// A sheet dragged to another detent reframes the photo as a tap on the grip
// does: the finding the view is framed on, or the fit, unless the user has
// panned or zoomed since. And a label is left out while its point is off the
// canvas, except in report figures. The sheet runs on a stub page; the
// app.js pieces are lifted from its source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// ---------- the sheet, on a stub page (reduced motion: no springs) ----------

async function makeSheet() {
  const listeners = (o) => {
    o.on = {};
    o.addEventListener = (t, f) => { (o.on[t] ||= []).push(f); };
    o.removeEventListener = () => {};
    return o;
  };
  const node = (extra = {}) => listeners({
    style: { setProperty() {}, removeProperty() {} },
    dataset: {}, classList: { add() {}, remove() {} }, attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    contains(n) { return n === this; }, focus() {}, querySelector: () => null,
    ...extra,
  });
  globalThis.window = listeners({ innerHeight: 812, matchMedia: () => ({ matches: true }), getSelection: () => null });
  globalThis.document = { activeElement: null };
  const grip = node();
  const header = node();
  const scroller = node({ scrollTop: 0, scrollHeight: 700, clientHeight: 700 });
  const el = node({ offsetHeight: 754 });
  el.contains = (n) => n === el || n === grip || n === header || n === scroller;
  const calls = [];
  const { createSheet } = await import('../src/sheet.js');
  const sheet = createSheet(el, { grip, header, scroller, peek: () => 160, onTarget: (d, how) => calls.push({ d, ...how }) });
  sheet.enable(true);
  return { el, header, sheet, calls };
}

// A finger on the header from y0 to y1, held still before it lets go (no fling).
async function dragHeader({ el, header }, y0, y1) {
  const ev = (y) => ({ touches: [{ clientX: 100, clientY: y }], target: header, cancelable: true, preventDefault() {} });
  for (const f of el.on.touchstart) f(ev(y0));
  for (const k of [1 / 3, 2 / 3, 1]) for (const f of el.on.touchmove) f(ev(y0 + (y1 - y0) * k));
  await new Promise((r) => setTimeout(r, 100));
  for (const f of el.on.touchend) f({});
}

test('a drag let go at another detent tells the app where the sheet went, and from where', async () => {
  const s = await makeSheet();
  s.sheet.to('full', { animate: false });
  s.calls.length = 0;
  // Full is at y 0, half at 754 - 422 = 332: a drag of 330 px down.
  await dragHeader(s, 100, 430);
  assert.equal(s.sheet.detent, 'half');
  assert.deepEqual(s.calls, [{ d: 'half', from: 'full', drag: true }]);
  // A short drag springs back to where it started.
  s.calls.length = 0;
  await dragHeader(s, 400, 430);
  assert.equal(s.sheet.detent, 'half');
  assert.deepEqual(s.calls, [{ d: 'half', from: 'half', drag: true }]);
  // A move by the app is not a drag.
  s.calls.length = 0;
  s.sheet.to('peek', { animate: false });
  assert.deepEqual(s.calls, [{ d: 'peek', from: 'half', drag: false }]);
});

// ---------- the app's side ----------

function makeOnTarget({ autoFit = false, framedBox = null } = {}) {
  const body = slice('onTarget: (d, { from, drag } = {}) => {', '\n  },');
  const log = [];
  // reframeBox (see finding-reframe.test.js) is the framed box here: no
  // finding's page is open with marks changed under it.
  const fn = new Function('state', 'autoFit', 'framedBox', 'fitView', 'zoomToBox', 'reframeBox',
    `return ({ ${body} }).onTarget;`)(
    { img: {} }, autoFit, framedBox,
    (a) => log.push(['fit', a]),
    (b, a) => log.push(['frame', b, a]),
    () => framedBox);
  return (d, how) => { log.length = 0; fn(d, how); return log.slice(); };
}

test('a finding still framed is framed again when a drag settles at another detent', () => {
  const box = [1167, 0, 1920, 930];
  const on = makeOnTarget({ framedBox: box });
  // Opened at full (framed for half already), dragged to half or peek.
  assert.deepEqual(on('half', { from: 'full', drag: true }), [['frame', box, true]]);
  assert.deepEqual(on('peek', { from: 'half', drag: true }), [['frame', box, true]]);
  // The same for a tap on the grip or a move by the app.
  assert.deepEqual(on('half', { from: 'peek', drag: false }), [['frame', box, true]]);
  // A drag that springs back moves nothing; at full the photo is covered.
  assert.deepEqual(on('half', { from: 'half', drag: true }), []);
  assert.deepEqual(on('full', { from: 'half', drag: true }), []);
});

test('the fit follows the sheet; a view the user moved stays where it is', () => {
  assert.deepEqual(makeOnTarget({ autoFit: true })('half', { from: 'full', drag: true }), [['fit', true]]);
  // Panned or zoomed by hand after the finding opened: neither fit nor framing.
  assert.deepEqual(makeOnTarget({ autoFit: false, framedBox: null })('half', { from: 'full', drag: true }), []);
});

test('framing records its box, the fit and every hand move clear it', () => {
  assert.match(slice('function zoomToBox(', '\n}\n'), /autoFit = false;\n {2}framedBox = box;/);
  assert.match(slice('function fit() {', '\n}\n'), /autoFit = true;\n {2}framedBox = null;/);
  assert.match(slice('function fitView(', '\n}\n'), /autoFit = true;\n {2}framedBox = null;/);
  assert.match(slice('function viewMoved() {', '\n}\n'), /autoFit = false;\n {2}framedBox = null;/);
  assert.match(slice('function zoomAt(', '\n}\n'), /viewMoved\(\);/);
  assert.match(slice('function zoomStep(', '\n}\n'), /viewMoved\(\);/);
  // Pinch, pan and the keyboard cursor pushing the view along.
  const move = slice("canvas.addEventListener('pointermove'", '\n});\n');
  assert.equal(move.match(/viewMoved\(\);/g).length, 2);
  assert.match(src, /state\.view\.ty \+= d\.dy;\n {4}viewMoved\(\);/);
  // Only zoomToBox leaves the fit without being a hand move.
  assert.equal(src.match(/autoFit = false;/g).length, 2);
});

// ---------- labels for points off the canvas ----------

function makeTag(bounds, area) {
  const code = slice('let tagBounds = null;', '\n}\n');
  const drawn = [];
  const ctx = {
    globalAlpha: 1,
    measureText: (t) => ({ width: t.length * 8.5 }),
    beginPath() {},
    roundRect: (x, y, w, h) => drawn.push({ x, y, w, h }),
    fill() {},
    fillText() {},
  };
  const tag = new Function('ctx', 'MONO', 'bounds', 'area', `${code}; tagBounds = bounds; tagArea = area; return tag;`)(ctx, '', bounds, area);
  return (p) => { drawn.length = 0; tag(p, 'S1', '#fff'); return drawn[0]; };
}

test('a label is left out while its point is off the canvas', () => {
  const area = { w: 375, h: 812 };
  const tag = makeTag({ x: 0, y: 52, w: 319, h: 338 }, area);
  // S1's dot at x -12: no label standing alone at the left edge.
  assert.equal(tag({ x: -12, y: 200 }), undefined);
  assert.equal(tag({ x: 400, y: 200 }), undefined);
  assert.equal(tag({ x: 100, y: -3 }), undefined);
  assert.equal(tag({ x: 100, y: 900 }), undefined);
  // On the canvas, at its edge too, the label is drawn as before.
  assert.deepEqual(tag({ x: 0, y: 200 }), { x: 9, y: 180, w: 25, h: 15 });
  assert.ok(tag({ x: 100, y: 200 }));
});

test('report figures keep every label: they draw with no canvas area set', () => {
  // No area (as while a report figure renders): a point off it still gets one.
  assert.ok(makeTag(null, null)({ x: -12, y: 200 }));
  const draw = slice('function draw() {', '\n}\n');
  assert.match(draw, /tagArea = \{ w: r\.width, h: r\.height \};/);
  const fig = slice('rectOverride = { width: fw / z', 'return cv;');
  assert.match(fig, /tagArea = null;\n {2}try \{/);
  assert.match(fig, /tagArea = saved\.tagArea;/);
  assert.match(src, /const saved = \{ ctx, [^\n]*, tagArea \};/);
});
