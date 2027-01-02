// Review of the small interaction modules. refine is lifted from src/app.js
// and run against a stand-in canvas; the demo scene is drawn on a no-op
// context and its preset marks are run through the checks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toGray, snapToEdge } from '../src/snap.js';
import * as snapMod from '../src/snap.js';
import { snapWindow } from '../src/canvas.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// A photo with a vertical step edge at x = edge (dark left, light right).
function refineKit(scale, w, h, edge) {
  const made = [];
  const document = {
    createElement: () => {
      const cv = { width: 0, height: 0 };
      made.push(cv);
      cv.getContext = () => {
        let win = null;
        return {
          clearRect() {},
          drawImage(img, x, y, ww, hh) { win = { x, y, w: ww, h: hh }; },
          getImageData(x, y, ww, hh) {
            const d = new Uint8ClampedArray(ww * hh * 4);
            for (let j = 0; j < hh; j++) for (let i = 0; i < ww; i++) {
              const v = win.x + i < edge ? 20 : 220;
              d.set([v, v, v, 255], (j * ww + i) * 4);
            }
            return { data: d };
          },
        };
      };
      return cv;
    },
  };
  const state = { snap: true, img: {}, w, h, view: { scale, tx: 0, ty: 0 } };
  const refine = new Function('state', 'document', 'snapWindow', 'toGray', 'snapToEdge', 'snapRadius',
    `let snapCanvas = null; ${slice('function refine(p) {', '\n}\n')} return refine;`)(
    state, document, snapWindow, toGray, snapToEdge, snapMod.snapRadius);
  return { refine, made };
}

test('zoomed far in, a snap never jumps more than about 8 screen pixels', () => {
  for (const scale of [4, 8, 16, 40]) {
    const { refine } = refineKit(scale, 400, 300, 100);
    // Placed 2 photo pixels right of the edge: at zoom 40 that is 80 px away on screen.
    const p = { x: 102.5, y: 150.5 };
    const s = refine(p);
    const moved = Math.hypot(s.x - p.x, s.y - p.y) * scale;
    assert.ok(moved <= 12, `scale ${scale}: moved ${moved.toFixed(1)} screen px`);
  }
});

test('zoomed in a little, the snap still finds an edge nearby', () => {
  const { refine } = refineKit(1, 400, 300, 100);
  const s = refine({ x: 104.2, y: 150.5 });
  assert.ok(Math.abs(s.x - 100) <= 1, `x=${s.x}`);
});

test('zoomed far out on a huge panorama, a snap reads a small window and returns fast', () => {
  // 120000 x 8000: fitted on a phone the view scale is about 0.003.
  const { refine, made } = refineKit(0.0025, 120000, 8000, 60010);
  const t = performance.now();
  refine({ x: 60000.5, y: 4000.5 });
  const ms = performance.now() - t;
  const cv = made[0];
  assert.ok(!cv || cv.width * cv.height <= 300 * 300, `snap canvas ${cv?.width} x ${cv?.height}`);
  assert.ok(ms < 2000, `took ${ms.toFixed(0)} ms`); // the canvas size above is the real guard
});

test('the demo scene\'s preset marks give three findings that do not add up', async () => {
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const had = globalThis.document;
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, toDataURL: () => 'data:,' }) };
  try {
    const d = (await import('../src/demo.js')).renderDemo();
    const { analyzeShadows } = await import('../src/solver.js');
    const P = await import('../src/perspective.js');
    const shadows = analyzeShadows(d.shadows, { x: d.width / 2, y: d.height / 2 });
    const groups = d.groups.map((g) => P.analyzeGroup(g.segments.map((s) => ({ ...s, deg: P.LINE_DEG })), d.width, d.height));
    const horizon = P.analyzeHorizon(groups.filter((r) => r.vph).map((r) => r.vph), d.width, d.height);
    const refl = P.analyzeGroup(d.reflections.map((r) => ({ ...r, deg: 2 })), d.width, d.height, { oriented: true });
    assert.equal(shadows.consistent, false, 'the post lit from the wrong side');
    assert.deepEqual(shadows.outliers, [3]);
    assert.ok(groups.every((r) => r.status === 'ok'), 'each group of lines meets at one point');
    assert.equal(horizon.status, 'bad', 'the crate\'s vanishing point is off the horizon');
    assert.deepEqual(horizon.outliers, [2]);
    assert.equal(refl.status, 'bad', 'the shifted reed');
    assert.deepEqual(refl.bad, [3]);
  } finally {
    globalThis.document = had;
  }
});

test('the snap reach is about 8 screen pixels, capped, and none for a bad scale', () => {
  assert.equal(snapMod.snapRadius(1), 8);
  assert.equal(snapMod.snapRadius(0.5), 16);
  assert.equal(snapMod.snapRadius(20), 0);
  assert.equal(snapMod.snapRadius(0.001), snapMod.MAX_SNAP_RADIUS);
  assert.equal(snapMod.snapRadius(NaN), 0);
});
