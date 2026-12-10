// What a sheet move frames again once the user has left a finding or edited
// its marks, and where the label of an arrow to an off-screen point stands.
// The app.js pieces are lifted from its source and run against stand-ins, as
// in drag-reframe.test.js.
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

// The view state, reframeBox, openMark and the sheet's onTarget sharing one
// scope; the sheet calls onTarget whenever it is sent to a detent.
function makeApp({ view = 'detail', focus = null, cards = [], framedBox = null, autoFit = false } = {}) {
  const reframe = slice('function reframeBox() {', '\n}\n');
  const openMark = slice('function openMark(mode', '\n}\n');
  const onTarget = slice('onTarget: (d, { from, drag } = {}) => {', '\n  },');
  const log = [];
  const ui = { view, focus, cards, check: focus?.check || null };
  const app = new Function('ui', 'log', `
    let autoFit = ${autoFit};
    let framedBox = ${JSON.stringify(framedBox)};
    const state = { img: {} };
    let tourStep = -1;
    const fitView = (a) => { autoFit = true; framedBox = null; log.push(['fit', a]); };
    const zoomToBox = (b, a) => {
      if (!b) { fitView(a); return; }
      autoFit = false; framedBox = b; log.push(['frame', b, a]);
    };
    const handlers = { ${onTarget} };
    let detent = 'half';
    const sheet = { to(d) { const from = detent; detent = d; handlers.onTarget(d, { from, drag: false }); } };
    const setMarking = () => {};
    const showView = (v) => { ui.view = v; };
    const setMode = () => {};
    const setHint = () => {};
    const moveFocus = () => {};
    const renderTour = () => {};
    const canvas = {};
    const document = { activeElement: null };
    const $ = () => ({});
    ${reframe}
    ${openMark}
    return {
      openMark, sheet, reframeBox,
      get framedBox() { return framedBox; },
      get autoFit() { return autoFit; },
    };
  `)(ui, log);
  return { app, ui, log };
}

test('marking from a finding keeps the view: no sheet move frames the old box', () => {
  const box = [100, 100, 400, 300];
  const { app, ui, log } = makeApp({ focus: { check: 'shadows', box }, cards: [{ id: 'shadows', box }], framedBox: box });
  app.openMark('shadow', { animate: false });
  assert.equal(ui.view, 'mark');
  assert.equal(app.framedBox, null);
  assert.equal(app.autoFit, false);
  // openMark's own move to peek, and later moves while marking.
  assert.deepEqual(log, []);
  app.sheet.to('half');
  app.sheet.to('peek');
  assert.deepEqual(log, []);
});

test('marking from the fit keeps following the sheet with the fit', () => {
  const { app, log } = makeApp({ view: 'home', autoFit: true });
  app.openMark('lines', { animate: false });
  assert.deepEqual(log, [['fit', true]]);
});

test('an open finding is framed on its box as the marks stand now', () => {
  const old = [100, 100, 400, 300];
  const now = [50, 80, 600, 500];
  const cards = [{ id: 'shadows', box: old }];
  const { app, log } = makeApp({ focus: { check: 'shadows', box: old }, cards, framedBox: old });
  // A mark added or moved while the page stays open: the card's box grows.
  cards[0] = { id: 'shadows', box: now };
  app.sheet.to('peek');
  assert.deepEqual(log, [['frame', now, true]]);
  // Every mark deleted: no area left, so the photo fits.
  cards[0] = { id: 'shadows', box: null };
  log.length = 0;
  app.sheet.to('half');
  assert.deepEqual(log, [['fit', true]]);
  assert.equal(app.framedBox, null);
});

test('a tour step, or a finding no longer listed, frames the box it framed', () => {
  const box = [10, 20, 30, 40];
  const tour = makeApp({ view: 'home', focus: { check: 'shadows', box, tour: true }, cards: [{ id: 'shadows', box: [0, 0, 9, 9] }], framedBox: box });
  assert.deepEqual(tour.app.reframeBox(), box);
  const gone = makeApp({ focus: { check: 'grain', box }, cards: [], framedBox: box });
  assert.deepEqual(gone.app.reframeBox(), box);
});

test('the sheet reframes through reframeBox; every way off a finding drops the framing', () => {
  assert.match(slice('onTarget: (d, { from, drag } = {}) => {', '\n  },'), /else if \(framedBox\) zoomToBox\(reframeBox\(\), true\);/);
  // Home and another finding fit or frame anew; a new photo fits.
  assert.match(slice('function goHome(', '\n}\n'), /ui\.focus = null;[\s\S]*fitView\(animate\);/);
  assert.match(slice('function openDetail(', '\n}\n'), /if \(c\.box\) zoomToBox\(c\.box, animate\);\n {2}else fitView\(animate\);/);
  const load = slice('function loadImage(', '\n}\n');
  assert.match(load, /ui\.focus = null;\n {4}framedBox = null;/);
  assert.ok(load.indexOf('framedBox = null;') < load.indexOf("sheet?.to('peek'"));
  // The tour's ways back to the calm photo fit it.
  assert.match(slice('function tourHide(', '\n}\n'), /fitView\(animate\);/);
  assert.match(slice('function closeTour(', '\n}\n'), /if \(was\) fitView\(animate\);/);
});

// ---------- the arrow to a point off screen ----------

function makeArrow(vr, rect = { width: 375, height: 812 }) {
  const code = slice('function offscreenArrow(', '\n}\n');
  const texts = [];
  const ctx = {
    save() {}, restore() {}, translate() {}, rotate() {}, beginPath() {}, moveTo() {}, lineTo() {},
    closePath() {}, fill() {}, strokeText() {},
    measureText: (t) => ({ width: t.length * 7 }),
    fillText: (t, x, y) => texts.push({ t, x, y }),
  };
  const fn = new Function('ctx', 'MONO', 'stageRect', 'visibleRect', 'toScreen', `${code}; return offscreenArrow;`)(
    ctx, '', () => rect, () => vr, (p) => p);
  return (target) => { texts.length = 0; fn(target, 'L', '#0f0'); return texts[0]; };
}

test('an arrow label stays below the top bar and the hint pill, not at a fixed 64', () => {
  // On a phone while marking: the hint pill reaches 130 px down the stage.
  const vr = { x: 0, y: 130, w: 319, h: 400 };
  const arrow = makeArrow(vr);
  const above = arrow({ x: 160, y: -500 });
  assert.ok(above.y >= vr.y + 11, `label baseline ${above.y} below the pill's edge at ${vr.y}`);
  assert.ok(above.y <= vr.y + vr.h - 8);
  // Nothing over the top (a report figure): the label is not pushed down to 64.
  const low = makeArrow({ x: 0, y: 0, w: 375, h: 600 })({ x: 187.5, y: -500 });
  assert.ok(low.y < 64 && low.y >= 11, `label baseline ${low.y}`);
  // A point on screen gets no arrow.
  assert.equal(arrow({ x: 100, y: 300 }), undefined);
  assert.doesNotMatch(slice('function offscreenArrow(', '\n}\n'), /Math\.max\(64,/);
});
