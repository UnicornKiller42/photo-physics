// The automatic fit (and the Fit button, and the 0 key) keeps the photo clear
// of the floating zoom and undo buttons on phones, and leaves the desktop
// framing as it was. fitPhoto, buttonEdges and fitMargin in src/canvas.js are
// the pure math; app.js measures the stage and the button groups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitPhoto, buttonEdges, fitMargin } from '../src/canvas.js';

const EPS = 1e-9;
// The photo's rect on screen under view v.
const placed = (w, h, v) => ({ x0: v.tx, y0: v.ty, x1: v.tx + w * v.scale, y1: v.ty + h * v.scale });
const overlaps = (a, b) => a.x0 < b.x1 - EPS && b.x0 < a.x1 - EPS && a.y0 < b.y1 - EPS && b.y0 < a.y1 - EPS;
// A getBoundingClientRect-style rect.
const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
// The fit as app.js computed it before the buttons were measured here.
function plainFit(w, h, vr, pad) {
  const s = Math.max(0.01, Math.min((vr.w - pad * 2) / w, (vr.h - pad * 2) / h));
  return { scale: s, tx: vr.x + (vr.w - w * s) / 2, ty: vr.y + (vr.h - h * s) / 2 };
}
const close = (a, b) => {
  for (const k of ['scale', 'tx', 'ty']) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k}: ${a[k]} vs ${b[k]}`);
};

// 375×812 phone, portrait: top bar 56, sheet at peek leaving 400 px of
// photo. Zoom column 44 wide, 12 from the right edge, three 44 px buttons;
// undo and redo below it while marking.
const STAGE = rect(0, 0, 375, 756);
const ZOOM = rect(319, 68, 44, 132);
const UNDO = rect(319, 208, 44, 88);
const HIDDEN = rect(0, 0, 0, 0);
const PHONE_VR = { x: 0, y: 56, w: 375, h: 400 };

test('margins: tight on a phone-size stage, roomy on the desktop', () => {
  assert.equal(fitMargin(375), 12);
  assert.equal(fitMargin(599), 12);
  assert.equal(fitMargin(600), 28);
  assert.equal(fitMargin(1180), 28);
});

test('the button column is read from its real rect; hidden groups count for nothing', () => {
  assert.deepEqual(buttonEdges(STAGE, [ZOOM, HIDDEN]), { right: 319, top: 0, rowLeft: 375 });
  assert.deepEqual(buttonEdges(STAGE, [ZOOM, UNDO]), { right: 319, top: 0, rowLeft: 375 });
  // A mouse phone-size window: 40 px buttons, 12 from the edge.
  assert.deepEqual(buttonEdges(STAGE, [rect(323, 68, 40, 120)]), { right: 323, top: 0, rowLeft: 375 });
  // A stage that does not start at the viewport's left edge.
  assert.deepEqual(buttonEdges(rect(100, 52, 400, 600), [rect(444, 80, 44, 132)]), { right: 344, top: 0, rowLeft: 400 });
  // Nothing shown: no edges at all.
  assert.deepEqual(buttonEdges(STAGE, []), { right: 375, top: 0, rowLeft: 375 });
});

test('on a phone no photo shape lands under the zoom or undo buttons', () => {
  const edges = buttonEdges(STAGE, [ZOOM, UNDO]);
  const pad = fitMargin(STAGE.width);
  const btns = [ZOOM, UNDO].map((b) => ({ x0: b.left, y0: b.top, x1: b.right, y1: b.bottom }));
  for (const [w, h] of [[4032, 3024], [3024, 4032], [1080, 1920], [6000, 1000], [1000, 6000], [1000, 1000]]) {
    const v = fitPhoto(w, h, PHONE_VR, pad, edges);
    const p = placed(w, h, v);
    for (const b of btns) assert.ok(!overlaps(p, b), `${w}×${h} clear of the buttons`);
    // The margin holds on the button side too, and the photo stays whole in the visible part.
    assert.ok(p.x1 <= ZOOM.left - pad + EPS, `${w}×${h} keeps ${pad} px from the column`);
    assert.ok(p.x0 >= PHONE_VR.x + pad - EPS && p.y0 >= PHONE_VR.y + pad - EPS);
    assert.ok(p.y1 <= PHONE_VR.y + PHONE_VR.h - pad + EPS);
  }
});

test('the phone fit is the one the app already made with the column left out of the width', () => {
  const edges = buttonEdges(STAGE, [ZOOM]);
  close(fitPhoto(4032, 3024, PHONE_VR, 12, edges), plainFit(4032, 3024, { ...PHONE_VR, w: 319 }, 12));
  close(fitPhoto(1080, 1920, PHONE_VR, 12, edges), plainFit(1080, 1920, { ...PHONE_VR, w: 319 }, 12));
});

test('without button edges the desktop fit is unchanged', () => {
  const vr = { x: 0, y: 56, w: 1180, h: 760 };
  for (const [w, h] of [[4032, 3024], [3024, 4032], [6000, 1000]]) {
    close(fitPhoto(w, h, vr, fitMargin(1180)), plainFit(w, h, vr, 28));
  }
});

test('a notch wider than the column keeps the safe edge; a column wider than the notch wins', () => {
  // Landscape notch: the visible part ends 44 px in; the column 56 px in.
  const vr = { x: 44, y: 56, w: 375 - 88, h: 300 };
  const v = fitPhoto(4000, 1000, vr, 12, { right: 319, top: 0, rowLeft: 375 });
  assert.ok(placed(4000, 1000, v).x1 <= 319 - 12 + EPS);
  // A column further out than the safe edge changes nothing.
  close(fitPhoto(4000, 1000, vr, 12, { right: 360, top: 0 }), plainFit(4000, 1000, vr, 12));
});

test('on very short screens the buttons lie in a row above the photo; the fit goes below it or beside it, whichever is larger', () => {
  const stage = rect(0, 0, 667, 323);
  const row = rect(523, 60, 132, 44);
  const edges = buttonEdges(stage, [row]);
  assert.deepEqual(edges, { right: 667, top: 104, rowLeft: 523 });
  const vr = { x: 0, y: 52, w: 667, h: 200 };
  const box = { x0: row.left, y0: row.top, x1: row.right, y1: row.bottom };
  for (const [w, h] of [[6000, 1000], [4032, 3024], [1000, 1000], [1000, 3000]]) {
    const v = fitPhoto(w, h, vr, 12, edges);
    const p = placed(w, h, v);
    assert.ok(!overlaps(p, box), `${w}×${h} clear of the row`);
    assert.ok(p.y0 >= vr.y + 12 - EPS && p.y1 <= vr.y + vr.h - 12 + EPS, `${w}×${h} inside the visible part`);
    const below = fitPhoto(w, h, vr, 12, { right: 667, top: 104 });
    assert.ok(v.scale >= below.scale - EPS, `${w}×${h} never smaller than starting below the row`);
  }
  // A short-screen 4:3 photo is height-bound: beside the row it is larger.
  const p43 = fitPhoto(4032, 3024, vr, 12, edges);
  assert.ok(p43.scale > fitPhoto(4032, 3024, vr, 12, { right: 667, top: 104 }).scale);
  assert.ok(placed(4032, 3024, p43).x1 <= 523 - 12 + EPS);
  // A very wide panorama is width-bound: it keeps the full width, below the row.
  assert.ok(placed(6000, 1000, fitPhoto(6000, 1000, vr, 12, edges)).y0 >= 104 + 12 - EPS);
});

test('a tiny stage before layout settles still gives a usable view', () => {
  const v = fitPhoto(4000, 3000, { x: 0, y: 0, w: 10, h: 10 }, 12, { right: 0, top: 50 });
  assert.ok(v.scale > 0 && Number.isFinite(v.tx) && Number.isFinite(v.ty));
});
