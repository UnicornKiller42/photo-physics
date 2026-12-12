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
  // The marks keep clear of the button rects; the photo may fill behind them.
  assert.match(code, /const full = visibleRect\(false\);/);
  assert.match(code, /frameBox\(padBox\(box, false\), full, pad, fitTarget\(\)\.scale, state\.w, state\.h, full,\s*framingContent\(box\), buttonRects\(r\), margin\)/);
  assert.match(code, /animateViewTo\(/);
  // No pan or zoom clamp elsewhere would spring the view back to the fit
  // afterwards: pinch, the wheel and the buttons share one range, 40 down to
  // half the fit, and a view already outside that range is left where it is.
  assert.equal(src.match(/Math\.min\(Math\.max\(40, v\.scale\), Math\.max\(Math\.min\(0\.02, v\.scale\), Math\.min\(zoomFloor\(\) \|\| 0, v\.scale\), v\.scale \* f\)\)/g).length, 2);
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
  const [w, h] = [1600, 500];
  const fitS = fitScale(vr, w, h, 28);
  // A wide finding on a panorama: zoomed in far enough to crop the sides,
  // but the photo is still shorter than the screen, and covering the screen
  // would push the box off it.
  const box = [200, 250, 900, 450];
  const v = frameBox(box, vr, 40, fitS, w, h);
  assert.ok(h * v.scale < vr.h, 'the photo is shorter than the screen');
  assert.ok(inside(onScreen(box, v), vr));
  const e = emptyBands(box, w, h, v, vr);
  assert.ok(Math.abs(e.top - e.bottom) < EPS, 'the same band above and below');
  assert.equal(e.left + e.right, 0, 'the sides still covered');
});

test('a small finding the zoom cap leaves short of the screen zooms in until the photo covers it', () => {
  const vr = { x: 0, y: 48, w: 500, h: 720 };
  const [w, h] = [1600, 1000];
  const fitS = fitScale(vr, w, h, 28);
  // At the capped zoom (2.4× the fit) the photo is 666 px tall in 720.
  const box = [200, 700, 500, 950];
  assert.ok(h * Math.min(4, fitS * 2.4) < vr.h);
  const v = frameBox(box, vr, 40, fitS, w, h);
  assert.ok(Math.abs(v.scale - vr.h / h) < EPS, 'just enough to cover');
  assert.ok(inside(onScreen(box, v), vr), 'the box still on screen');
  assert.deepEqual(emptyBands(box, w, h, v, vr), { left: 0, top: 0, right: 0, bottom: 0 });
});

// ---------- content clear of the real button rects, no empty strip ----------
// Measured at 4c5f73f: the box was kept out of a full-height column, so a box
// reaching the photo's right edge pinned that edge to the column and left a
// 49–57 px strip of empty canvas down the right, on phones and on desktop.

// The marks (and their labels) must not sit under a button rect.
const PHONE_BUTTONS = [{ x0: 319, y0: 64, x1: 363, y1: 196 }];
const PHONE_MARGIN = { l: 10, t: 22, r: 10, b: 10 };
const DESK_MARGIN = { l: 10, t: 22, r: 48, b: 10 };
const pts = (list) => list.map(([x, y]) => [x, y, x, y]);
function underButtons(content, v, buttons, m) {
  return content.some(([x0, y0, x1, y1]) => {
    const r = [x0 * v.scale + v.tx - m.l, y0 * v.scale + v.ty - m.t, x1 * v.scale + v.tx + m.r, y1 * v.scale + v.ty + m.b];
    return buttons.some((q) => r[0] < q.x1 && r[2] > q.x0 && r[1] < q.y1 && r[3] > q.y0);
  });
}

test('phone, Rue Monge case notes: a box ending at the photo\'s right edge leaves no strip, marks clear of the buttons', () => {
  const [w, h] = [1440, 1139];
  const fitS = fitScale(PHONE_FULL, w, h, 12);
  const box = [600, 500, 1440, 1139];
  // The line ends and middles of groups A and B; one end sits at x 1438.
  const content = pts([[718.8, 638.9], [852.5, 1125], [764.9, 674.6], [1046, 1120.4], [1054, 684.6],
    [1233.8, 727.6], [1274.7, 771.4], [1438.2, 819.8], [1328, 1000]]);
  const v = frameBox(box, PHONE, 20, fitS, w, h, PHONE_FULL, content, PHONE_BUTTONS, PHONE_MARGIN);
  assert.deepEqual(emptyBands(box, w, h, v, PHONE_FULL), { left: 0, top: 0, right: 0, bottom: 0 }, 'no empty strip');
  assert.ok(!underButtons(content, v, PHONE_BUTTONS, PHONE_MARGIN), 'no mark under the buttons');
  assert.ok(v.scale > fitS, 'still zoomed in on the finding');
  // The edge-pinned box alone (the old rule) left the strip.
  const old = frameBox(box, PHONE, 20, fitS, w, h);
  assert.ok(emptyBands(box, w, h, old, PHONE_FULL).right > 40);
});

test('phone, Shadows detail: shadows at the photo\'s right edge fill the screen; a mark level with the buttons is nudged clear', () => {
  const [w, h] = [1200, 1600];
  const fitS = fitScale(PHONE_FULL, w, h, 12);
  // Shadows and the light point to the right of the photo's middle.
  const raw = [760, 600, 1150, 980];
  const box = [690, 530, 1200, 1050]; // padded, clipped at the photo's right edge
  const content = pts([[760, 600], [1150, 640], [800, 900], [1100, 980], [950, 760]]);
  const v = frameBox(box, PHONE, 20, fitS, w, h, PHONE_FULL, content, PHONE_BUTTONS, PHONE_MARGIN);
  assert.deepEqual(emptyBands(box, w, h, v, PHONE_FULL), { left: 0, top: 0, right: 0, bottom: 0 });
  assert.ok(!underButtons(content, v, PHONE_BUTTONS, PHONE_MARGIN));
  assert.ok(inside(onScreen(raw, v), PHONE_FULL), 'all the marks on screen');
});

test('phone: a mark at the right edge below the buttons stays where centring puts it', () => {
  const [w, h] = [1200, 900];
  const fitS = fitScale(PHONE_FULL, w, h, 12);
  const box = [800, 300, 1200, 600];
  const content = pts([[850, 380], [1190, 520]]);
  const v = frameBox(box, PHONE, 20, fitS, w, h, PHONE_FULL, content, PHONE_BUTTONS, PHONE_MARGIN);
  // Nothing to clear: the pan is the plain covered, centred one.
  const plain = frameBox(box, PHONE_FULL, 20, fitS, w, h, PHONE_FULL, content, [], PHONE_MARGIN);
  assert.deepEqual(v, plain);
  assert.deepEqual(emptyBands(box, w, h, v, PHONE_FULL), { left: 0, top: 0, right: 0, bottom: 0 });
  assert.ok(onScreen([1190, 520, 1190, 520], v)[0] > 319, 'the mark is beside the column\'s x range, below it');
});

// 1024×768 desktop: the stage beside the panel is 640×720 under a 48 px bar,
// and the zoom buttons stand in its bottom-right corner only.
const DESK = { x: 0, y: 48, w: 640, h: 720 };
const DESK_VR = { ...DESK, w: 584 };
const DESK_BUTTONS = [{ x0: 584, y0: 632, x1: 624, y1: 752 }];

test('desktop, Shadows detail at the right edge: no full-height strip for corner buttons', () => {
  const [w, h] = [1600, 1200];
  const fitS = fitScale(DESK, w, h, 28);
  const box = [1300, 250, 1600, 800];
  const content = pts([[1420, 330], [1560, 400], [1450, 600], [1580, 700]]);
  const v = frameBox(box, DESK_VR, 40, fitS, w, h, DESK, content, DESK_BUTTONS, DESK_MARGIN);
  assert.deepEqual(emptyBands(box, w, h, v, DESK), { left: 0, top: 0, right: 0, bottom: 0 });
  assert.ok(!underButtons(content, v, DESK_BUTTONS, DESK_MARGIN));
  const old = frameBox(box, DESK_VR, 40, fitS, w, h, DESK);
  assert.ok(emptyBands(box, w, h, old, DESK).right > 40, 'the full-height column left a strip');
});

test('desktop: a mark that would land under the corner buttons moves the least it must', () => {
  const [w, h] = [3000, 2400];
  const fitS = fitScale(DESK, w, h, 28);
  const box = [1200, 1000, 1500, 1300];
  // Centred, this mark would land under the buttons.
  const free = frameBox(box, DESK, 40, fitS, w, h, DESK, pts([[1350, 1150]]), [], DESK_MARGIN);
  const at = onScreen([1350, 1150, 1350, 1150], free);
  const hidden = { x: (DESK_BUTTONS[0].x0 + DESK_BUTTONS[0].x1) / 2, y: (DESK_BUTTONS[0].y0 + DESK_BUTTONS[0].y1) / 2 };
  const mark = [1350 + (hidden.x - at[0]) / free.scale, 1150 + (hidden.y - at[1]) / free.scale];
  const content = pts([[1350, 1150], mark]);
  const v = frameBox(box, DESK_VR, 40, fitS, w, h, DESK, content, DESK_BUTTONS, DESK_MARGIN);
  assert.ok(!underButtons(content, v, DESK_BUTTONS, DESK_MARGIN));
  assert.deepEqual(emptyBands(box, w, h, v, DESK), { left: 0, top: 0, right: 0, bottom: 0 });
  assert.equal(v.scale, free.scale, 'no zooming out for it');
  const moved = Math.hypot(v.tx - free.tx, v.ty - free.ty);
  assert.ok(moved < 100, `a small nudge (${moved.toFixed(1)} px)`);
});

test('a mark in the photo\'s corner under the buttons: only then an empty strip, and the mark is clear', () => {
  const [w, h] = [1600, 1200];
  const fitS = fitScale(DESK, w, h, 28);
  const box = [1300, 900, 1600, 1200];
  const content = pts([[1560, 1160], [1400, 1000]]);
  const plain = frameBox(box, DESK_VR, 40, fitS, w, h, DESK, content, [], DESK_MARGIN);
  assert.ok(underButtons(content, plain, DESK_BUTTONS, DESK_MARGIN), 'covering the screen puts it under the buttons');
  const v = frameBox(box, DESK_VR, 40, fitS, w, h, DESK, content, DESK_BUTTONS, DESK_MARGIN);
  assert.ok(!underButtons(content, v, DESK_BUTTONS, DESK_MARGIN), 'the corner mark is clear');
  assert.ok(inside(onScreen([1560, 1160, 1560, 1160], v), DESK), 'and on screen');
  const e = emptyBands(box, w, h, v, DESK);
  assert.ok(e.right + e.bottom > 0 && e.right + e.bottom < 80, 'a narrow strip (the label\'s width), accepted only here');
});

test('zoomToBox measures the marks and the real button rects', () => {
  const fc = slice('function framingContent(', '\n}\n');
  // Marks, line middles (where labels stand) and the light point, inside the box.
  const state = {
    constraints: [{ type: 'cast', s: { x: 100, y: 100 }, o: { x: 150, y: 120 } }, { type: 'attached', p: { x: 900, y: 900 }, n: { x: 910, y: 910 } }],
    groups: [{ segments: [{ a: { x: 120, y: 200 }, b: { x: 180, y: 260 } }] }],
    reflections: [],
    shadowResult: { consistent: true },
  };
  const fn = new Function('state', 'shadowLightPoint', `${fc}; return framingContent;`)(state, () => ({ x: 190, y: 90 }));
  assert.deepEqual(fn([90, 80, 200, 270]), pts([[100, 100], [150, 120], [120, 200], [180, 260], [150, 230], [190, 90]]));
  // A box with no marks in it (a grain patch, a region) is its own content.
  assert.deepEqual(fn([400, 400, 500, 500]), [[400, 400, 500, 500]]);
  const br = slice('function buttonRects(', '\n}\n');
  const rects = [{ left: 584, top: 632, right: 624, bottom: 752, width: 40, height: 120 }, { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }];
  const run = new Function('stage', `${br}; return buttonRects;`)({ querySelectorAll: () => rects.map((b) => ({ getBoundingClientRect: () => b })) });
  assert.deepEqual(run({ left: 0, top: 0 }), [{ x0: 580, y0: 628, x1: 628, y1: 756 }]);
});

// ---------- measured at c63ac09 ----------
// Phone 375×812 (visible y 52–390 above the sheet), "Stone bollards,
// doctored", Shadows detail: S6's object sits 13 px below the photo's top, so
// keeping room above it for a label (which flips below at the top bar
// anyway) pushed the photo 30 px down from the top bar.
const DOC_FULL = { x: 0, y: 52, w: 375, h: 338 };
const DOC_VR = { ...DOC_FULL, w: 319 };
// S3, S5, S6 (shadow and object each): a conflict spread over the top right.
const DOC_MARKS = [[1882, 790], [1877, 487], [1307, 244], [1494.6, 44.5], [1405, 206.9], [1615, 13]];

test('phone, doctored bollards Shadows detail: no band under the top bar, dots on screen and clear of the buttons', () => {
  const [w, h] = [1920, 1278];
  const fitS = fitScale(DOC_VR, w, h, 12);
  const box = [1167.14, 0, 1920, 929.86]; // padBox of S3, S5, S6, clipped at the photo's top and right
  const content = pts(DOC_MARKS);
  const v = frameBox(box, DOC_VR, 20, fitS, w, h, DOC_FULL, content, PHONE_BUTTONS, PHONE_MARGIN);
  assert.deepEqual(emptyBands(box, w, h, v, DOC_FULL), { left: 0, top: 0, right: 0, bottom: 0 }, 'no empty band');
  assert.ok(!underButtons(content, v, PHONE_BUTTONS, PHONE_MARGIN), 'no mark or label under the buttons');
  for (const [x, y] of DOC_MARKS) {
    const [sx, sy] = onScreen([x, y, x, y], v);
    assert.ok(sx >= DOC_FULL.x && sx <= DOC_FULL.x + DOC_FULL.w && sy >= DOC_FULL.y && sy <= DOC_FULL.y + DOC_FULL.h, `mark ${x},${y} on screen`);
  }
  // S6's object as far below the top bar as the photo allows: the photo's
  // top meets the bar.
  assert.ok(Math.abs(v.ty - DOC_FULL.y) < EPS);
  assert.ok(v.scale >= fitS);
});

test('a mark near the photo\'s edge needs only as much room as the photo has there', () => {
  // The same finding without the buttons in the way: nothing to move.
  const [w, h] = [1920, 1278];
  const fitS = fitScale(DOC_VR, w, h, 12);
  const box = [1167.14, 0, 1920, 929.86];
  const v = frameBox(box, DOC_FULL, 20, fitS, w, h, DOC_FULL, pts(DOC_MARKS), [], PHONE_MARGIN);
  assert.deepEqual(emptyBands(box, w, h, v, DOC_FULL), { left: 0, top: 0, right: 0, bottom: 0 });
});

test('phone, bollards pairing: when every view leaves some canvas, the one that leaves the least', () => {
  const [w, h] = [1920, 1278];
  const fitS = fitScale(DOC_VR, w, h, 12);
  const marks = [[1100, 480], [832, 195], [960, 427], [835, 265], [1882, 790], [1877, 487]];
  const box = [643, 6, 1920, 979];
  const content = pts(marks);
  const v = frameBox(box, DOC_VR, 20, fitS, w, h, DOC_FULL, content, PHONE_BUTTONS, PHONE_MARGIN);
  assert.ok(!underButtons(content, v, PHONE_BUTTONS, PHONE_MARGIN));
  const e = emptyBands(box, w, h, v, DOC_FULL);
  // c63ac09 showed a 38 px band at the top; a zoom-out step that kept the
  // photo whole would leave more (63 px above and 4 below).
  assert.ok(e.left + e.top + e.right + e.bottom < 30, `less canvas (${JSON.stringify(e)})`);
});

// Desktop 1024×768, "Stone bollards, Moscow", Shadows detail: the light's
// nearest point was kept clear of the zoom buttons, but the green area drawn
// beyond it reached under them (622–639 × 616–665 against 584–624 × 632–752).
const MOSCOW_LIGHT = [[1873.6, 1247.2], [1907.2, 1280.5], [1911.8, 1369.5], [1872.1, 1330.1]];

test('framingContent counts the light area\'s corners near its nearest point', () => {
  const fc = slice('function framingContent(', '\n}\n');
  const region = [...MOSCOW_LIGHT.map(([x, y]) => ({ x, y })), { x: 1e7, y: 1e7 }];
  const state = {
    constraints: [{ type: 'cast', s: { x: 1100, y: 480 }, o: { x: 832, y: 195 } }, { type: 'cast', s: { x: 1882, y: 790 }, o: { x: 600, y: 150 } }],
    groups: [],
    reflections: [],
    shadowResult: { consistent: true, front: [], behind: region },
  };
  const fn = new Function('state', 'shadowLightPoint', `${fc}; return framingContent;`)(state, () => region[0]);
  const got = fn([600, 150, 1882, 1247.2]);
  for (const [x, y] of MOSCOW_LIGHT) assert.ok(got.some((r) => r[0] === x && r[1] === y), `corner ${x},${y}`);
  assert.ok(!got.some((r) => r[0] === 1e7), 'not a far corner');
  // Without a light point in the box, no area either.
  const none = new Function('state', 'shadowLightPoint', `${fc}; return framingContent;`)(state, () => null);
  assert.equal(none([600, 150, 1882, 1247.2]).length, 4);
});

test('desktop, Moscow Shadows detail: the green light area stays clear of the zoom buttons', () => {
  const [w, h] = [1920, 1278];
  const full = { x: 0, y: 52, w: 640, h: 716 };
  const vr = { ...full, w: 584 };
  const buttons = [{ x0: 580, y0: 628, x1: 628, y1: 756 }];
  const fitS = fitScale(full, w, h, 28);
  const box = [369.24, 0, 1920, 1278];
  const marks = [[1100, 480], [832, 195], [960, 427], [660, 150], [1882, 790], [1877, 487], [640, 450], [600, 470]];
  const light = pts(MOSCOW_LIGHT);
  const v = frameBox(box, vr, 40, fitS, w, h, full, [...pts(marks), ...light], buttons, DESK_MARGIN);
  assert.ok(!underButtons(light, v, buttons, { l: 0, t: 0, r: 0, b: 0 }), 'the area is clear of the buttons');
  assert.ok(!underButtons(pts(marks), v, buttons, DESK_MARGIN));
  for (const r of light) assert.ok(inside(onScreen(r, v), full), 'and on screen');
  // With only its nearest point as content, the area ran under them.
  const old = frameBox(box, vr, 40, fitS, w, h, full, [...pts(marks), light[0]], buttons, DESK_MARGIN);
  assert.ok(underButtons(light, old, buttons, { l: 0, t: 0, r: 0, b: 0 }));
});

// ---------- measured at bf77346 ----------
// The same doctored bollards Shadows detail with the sheet at its peek
// (visible y 52–602): capped at 2.4× the fit (0.369), the photo was 471 px
// tall in 550 and left a 39 px band above and below it. Covering takes
// 550 / 1278 = 0.430, and every mark still fits beside the buttons.
const PEEK_FULL = { x: 0, y: 52, w: 375, h: 550 };
const PEEK_VR = { ...PEEK_FULL, w: 319 };

test('phone, doctored bollards Shadows detail at the peek: the photo covers the screen, no bands above and below', () => {
  const [w, h] = [1920, 1278];
  const fitS = fitScale(PEEK_VR, w, h, 12);
  assert.ok(Math.abs(fitS - 0.1537) < 1e-3);
  const box = [1167.14, 0, 1920, 929.86];
  const content = pts(DOC_MARKS);
  // The old view: the box's capped scale, centred, 39 px bands.
  const s0 = fitS * 2.4;
  assert.ok(Math.abs(s0 - 0.36875) < 1e-3 && (PEEK_FULL.h - h * s0) / 2 > 38);
  const v = frameBox(box, PEEK_VR, 20, fitS, w, h, PEEK_FULL, content, PHONE_BUTTONS, PHONE_MARGIN);
  assert.ok(v.scale >= PEEK_FULL.h / h - EPS && v.scale <= 4, `covering scale (${v.scale.toFixed(4)})`);
  assert.deepEqual(emptyBands(box, w, h, v, PEEK_FULL), { left: 0, top: 0, right: 0, bottom: 0 }, 'no empty band');
  assert.ok(!underButtons(content, v, PHONE_BUTTONS, PHONE_MARGIN), 'no mark or label under the buttons');
  for (const [x, y] of DOC_MARKS) {
    const [sx, sy] = onScreen([x, y, x, y], v);
    assert.ok(sx >= PEEK_FULL.x && sx <= PEEK_FULL.x + PEEK_FULL.w && sy >= PEEK_FULL.y && sy <= PEEK_FULL.y + PEEK_FULL.h, `mark ${x},${y} on screen`);
  }
});

test('the covering scale gives way when the marks would not fit on screen', () => {
  // Marks spread across the whole width: covering the height would crop them.
  const [w, h] = [1920, 1278];
  const fitS = fitScale(PEEK_VR, w, h, 12);
  const box = [0, 300, 1920, 900];
  const content = pts([[40, 400], [1880, 800]]);
  const v = frameBox(box, PEEK_VR, 20, fitS, w, h, PEEK_FULL, content, PHONE_BUTTONS, PHONE_MARGIN);
  assert.ok(v.scale < PEEK_FULL.h / h, 'no zooming in past the marks');
  for (const r of content) assert.ok(inside(onScreen(r, v), PEEK_FULL));
});

// ---------- measured at 368da61 ----------
// Desktop 1024×768 (stage 640×716 under a 52 px bar), "Stone bollards, wrong
// pairing", Shadows detail. The padded box is clipped at the photo's right
// edge, so centring the covering scale (0.560) on it put S3 at x ~654, off
// the 640 stage: the cover was turned down and the photo sat in a 47 px band
// above and below. A pan of tx about −436…−424 keeps S1–S3 on screen and
// still covers.
test('desktop, bollards pairing Shadows detail: the covering scale pans its marks on screen', () => {
  const [w, h] = [1920, 1278];
  const full = { x: 0, y: 52, w: 640, h: 716 };
  const vr = { ...full, w: 584 };
  const buttons = [{ x0: 580, y0: 628, x1: 628, y1: 756 }];
  const fitS = fitScale(full, w, h, 28);
  const box = [643, 6, 1920, 979]; // padBox of S1–S3, clipped at the right
  const marks = [[1100, 480], [832, 195], [960, 427], [835, 265], [1882, 790], [1877, 487]];
  const content = pts(marks);
  const v = frameBox(box, vr, 40, fitS, w, h, full, content, buttons, DESK_MARGIN);
  assert.ok(Math.abs(v.scale - full.h / h) < EPS, `covering scale (${v.scale.toFixed(4)})`);
  assert.deepEqual(emptyBands(box, w, h, v, full), { left: 0, top: 0, right: 0, bottom: 0 }, 'no empty band');
  assert.ok(!underButtons(content, v, buttons, DESK_MARGIN), 'no mark or label under the buttons');
  for (const [x, y] of marks) {
    const [sx, sy] = onScreen([x, y, x, y], v);
    // Each dot on screen with its own room (labels flip left at the edge),
    // to the half pixel frameBox allows.
    const r = 10 - 0.5;
    assert.ok(sx >= full.x + r && sx <= full.x + full.w - r && sy >= full.y + r && sy <= full.y + full.h - r, `mark ${x},${y} on screen`);
  }
  // Centred on the box, the cover put S3 past the stage's right edge.
  const centred = full.x + full.w / 2 - ((box[0] + box[2]) / 2) * v.scale;
  assert.ok(1882 * v.scale + centred > full.x + full.w, 'the centred pan lost S3');
});
