// Framing a finding (zoomToBox → frameBox in src/app.js). The box may reach
// past the photo when the shadows' light area lies outside it; the view then
// zooms out below the fit, down to half of it, and the pan never leaves empty
// canvas on screen that the box does not need. frameBox is lifted from the
// source and run on its own.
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

const frameBox = new Function(`${slice('function frameBox(', '\n}\n')}; return frameBox;`)();

// The fit as fitTarget computes it (phone margin 12, desktop 28).
const fitScale = (vr, w, h, m) => Math.min((vr.w - m * 2) / w, (vr.h - m * 2) / h);
// A rect in photo pixels, on screen under view v.
const onScreen = ([x0, y0, x1, y1], v) => [x0 * v.scale + v.tx, y0 * v.scale + v.ty, x1 * v.scale + v.tx, y1 * v.scale + v.ty];
const EPS = 1e-6;
const inside = (r, vr) => r[0] >= vr.x - EPS && r[1] >= vr.y - EPS && r[2] <= vr.x + vr.w + EPS && r[3] <= vr.y + vr.h + EPS;
// Empty canvas on screen beyond the content (photo and box together), per side.
function emptyBands(box, w, h, v, vr) {
  const e = onScreen([Math.min(0, box[0]), Math.min(0, box[1]), Math.max(w, box[2]), Math.max(h, box[3])], v);
  return {
    left: Math.max(0, e[0] - vr.x),
    top: Math.max(0, e[1] - vr.y),
    right: Math.max(0, vr.x + vr.w - e[2]),
    bottom: Math.max(0, vr.y + vr.h - e[3]),
  };
}

// 375×812 phone: top bar 56, sheet at half height, button column 56 wide.
const PHONE = { x: 0, y: 56, w: 319, h: 400 };

test('a light area far below a portrait photo: zooms out past the fit, so photo and light both show', () => {
  const [w, h] = [800, 1200];
  const fitS = fitScale(PHONE, w, h, 12);
  // Shadows over most of the photo, the light's nearest point well below it.
  const box = [0, 0, 800, 1970];
  const v = frameBox(box, PHONE, 20, fitS, w, h);
  assert.ok(v.scale < fitS, 'below the fit');
  assert.ok(v.scale >= fitS * 0.5 - EPS, 'not below half the fit');
  assert.ok(inside(onScreen([0, 0, w, h], v), PHONE), 'the whole photo is on screen');
  assert.ok(inside(onScreen(box, v), PHONE), 'the whole box is on screen');
  // The old rule (never below the fit, centred on the box) cut the photo's top off.
  const old = { scale: fitS, ty: PHONE.y + PHONE.h / 2 - 985 * fitS };
  assert.ok(old.ty < PHONE.y, 'the old framing pushed the photo off the top');
});

test('the floor is half the fit: a box that still does not fit fills the screen, no empty band', () => {
  const [w, h] = [800, 1200];
  const fitS = fitScale(PHONE, w, h, 12);
  const box = [0, 0, 800, 3200];
  const v = frameBox(box, PHONE, 20, fitS, w, h);
  assert.ok(Math.abs(v.scale - fitS * 0.5) < EPS);
  const e = emptyBands(box, w, h, v, PHONE);
  assert.equal(e.top + e.bottom, 0, 'content covers the screen top to bottom');
  // Centred on the part of the box on the photo: the photo starts at the
  // top of the screen and the rest of the screen shows the way to the light.
  assert.ok(Math.abs(v.ty - PHONE.y) < EPS);
});

test('a light just below the photo: the box fits above the fit scale and ends at the screen edge', () => {
  const [w, h] = [1000, 800];
  const fitS = fitScale(PHONE, w, h, 12);
  const box = [228, 428, 572, 972]; // shadows near the bottom, light 100 px below, padded
  const v = frameBox(box, PHONE, 20, fitS, w, h);
  assert.ok(v.scale > fitS, 'zoomed in on the finding');
  assert.ok(inside(onScreen(box, v), PHONE), 'the box is on screen');
  const e = emptyBands(box, w, h, v, PHONE);
  assert.deepEqual(e, { left: 0, top: 0, right: 0, bottom: 0 }, 'no empty canvas');
});

test('a box inside the photo never zooms out past the fit, and the photo stays whole at the fit', () => {
  const [w, h] = [1000, 800];
  const fitS = fitScale(PHONE, w, h, 12);
  // As wide as the photo: no zooming in, and no zooming out either.
  const box = [0, 100, 1000, 700];
  const v = frameBox(box, PHONE, 20, fitS, w, h);
  assert.equal(v.scale, fitS);
  assert.ok(inside(onScreen([0, 0, w, h], v), PHONE), 'the whole photo is on screen');
});

test('desktop: a finding in a corner keeps its zoom but shows no canvas beyond the photo', () => {
  const vr = { x: 0, y: 48, w: 1000, h: 700 };
  const [w, h] = [2000, 1500];
  const fitS = fitScale(vr, w, h, 28);
  const box = [1800, 1300, 2000, 1500];
  const v = frameBox(box, vr, 40, fitS, w, h);
  assert.equal(v.scale, Math.min(4, fitS * 2.4), 'same zoom as before');
  assert.ok(inside(onScreen(box, v), vr));
  assert.deepEqual(emptyBands(box, w, h, v, vr), { left: 0, top: 0, right: 0, bottom: 0 });
  // A finding in the middle is centred exactly as before.
  const mid = [900, 650, 1100, 850];
  const m = frameBox(mid, vr, 40, fitS, w, h);
  assert.ok(Math.abs(m.tx - (vr.x + vr.w / 2 - 1000 * m.scale)) < EPS);
  assert.ok(Math.abs(m.ty - (vr.y + vr.h / 2 - 750 * m.scale)) < EPS);
});

test('a tiny photo keeps a fit above 4×', () => {
  const vr = { x: 0, y: 48, w: 1000, h: 700 };
  const fitS = fitScale(vr, 100, 80, 28);
  assert.ok(fitS > 4);
  assert.equal(frameBox([10, 10, 50, 50], vr, 40, fitS, 100, 80).scale, fitS);
  assert.ok(frameBox([10, 10, 50, 120], vr, 40, fitS, 100, 80).scale >= Math.min(fitS, 4) - EPS);
});

test('zoomToBox frames through frameBox with the zoom box that may leave the photo', () => {
  const code = slice('function zoomToBox(', '\n}\n');
  // The box fits beside the button column; the photo may fill behind it.
  assert.match(code, /frameBox\(padBox\(box, false\), visibleRect\(true\), pad, fitTarget\(\)\.scale, state\.w, state\.h, visibleRect\(false\)\)/);
  assert.match(code, /animateViewTo\(/);
  // No pan or zoom clamp elsewhere would spring the view back to the fit
  // afterwards: pinch and the buttons share the wide 0.02–40 range.
  assert.equal(src.match(/Math\.min\(40, Math\.max\(0\.02, v\.scale \* f\)\)/g).length, 2);
});

// The same phone with the full visible width, the strip under the button
// column included: the box keeps clear of the column, the photo need not.
const PHONE_FULL = { x: 0, y: 56, w: 375, h: 400 };
const COLUMN = PHONE.x + PHONE.w;

test('phone: the photo fills the strip behind the buttons while the box stays clear of them', () => {
  const [w, h] = [1200, 900];
  const fitS = fitScale(PHONE, w, h, 12);
  // A finding towards the right of a wide photo, zoomed in past the fit.
  const box = [700, 300, 1050, 600];
  const v = frameBox(box, PHONE, 20, fitS, w, h, PHONE_FULL);
  assert.ok(v.scale > fitS);
  assert.ok(inside(onScreen(box, v), PHONE), 'the box is beside the column, not under it');
  assert.deepEqual(emptyBands(box, w, h, v, PHONE_FULL), { left: 0, top: 0, right: 0, bottom: 0 }, 'no empty strip under the buttons');
  // Framed against the narrow rect alone, the photo stopped short of the
  // screen's edge and left a strip under the buttons empty.
  const old = frameBox(box, PHONE, 20, fitS, w, h);
  assert.ok(emptyBands(box, w, h, old, PHONE_FULL).right > 20);
});

test('phone: a box at the photo\'s right edge keeps clear of the buttons, leaving less of a strip', () => {
  const [w, h] = [1200, 900];
  const fitS = fitScale(PHONE, w, h, 12);
  const box = [800, 300, 1150, 600];
  const v = frameBox(box, PHONE, 20, fitS, w, h, PHONE_FULL);
  const old = frameBox(box, PHONE, 20, fitS, w, h);
  assert.ok(inside(onScreen(box, v), PHONE), 'the box stays clear of the column');
  const e = emptyBands(box, w, h, v, PHONE_FULL);
  const eOld = emptyBands(box, w, h, old, PHONE_FULL);
  assert.ok(Math.abs(eOld.right - (PHONE_FULL.w - COLUMN)) < EPS, 'the old framing left the whole strip empty');
  assert.ok(e.right < eOld.right, 'less of it now');
  assert.ok(v.tx > old.tx, 'and less of the photo cut off on the left');
});

test('desktop: a light area beside the photo lands beside the zoom buttons, not under them', () => {
  const full = { x: 0, y: 48, w: 1000, h: 700 };
  const vr = { ...full, w: 944 }; // the zoom column reaches 56 px in from the right
  const [w, h] = [2000, 1500];
  const fitS = fitScale(full, w, h, 28);
  const box = [1100, 600, 2300, 1100]; // shadows and the light to the right of the photo
  const v = frameBox(box, vr, 40, fitS, w, h, full);
  assert.ok(inside(onScreen(box, v), vr), 'the whole box, light included, is clear of the buttons');
  // Without the column reserved the light's end lay under the buttons.
  const old = frameBox(box, full, 40, fitS, w, h);
  assert.ok(onScreen(box, old)[2] > vr.x + vr.w);
});

test('content shorter than the screen is centred, not pinned to one edge', () => {
  const vr = { x: 0, y: 48, w: 500, h: 720 };
  const [w, h] = [1600, 1000];
  const fitS = fitScale(vr, w, h, 28);
  // A finding near the bottom: wide enough zoomed in to crop the sides, but
  // the photo is still shorter than the screen.
  const box = [200, 700, 500, 950];
  const v = frameBox(box, vr, 40, fitS, w, h);
  assert.ok(h * v.scale < vr.h, 'the photo is shorter than the screen');
  assert.ok(inside(onScreen(box, v), vr));
  const e = emptyBands(box, w, h, v, vr);
  assert.ok(Math.abs(e.top - e.bottom) < EPS, 'the same band above and below');
  assert.equal(e.left + e.right, 0, 'the sides still covered');
});
