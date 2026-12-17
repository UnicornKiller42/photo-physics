import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCanvas, snapWindow, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } from '../src/canvas.js';
import { snapToEdge } from '../src/snap.js';
import { aiSupport } from '../src/detector.js';
import { AI_UNSUPPORTED } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { REVOKE_DELAY } from '../src/report.js';

const SAFARI_LIMIT = 4096 * 4096;

test('the canvas cap stays under Safari\'s limit', () => {
  assert.equal(MAX_CANVAS_PIXELS, 16e6);
  assert.ok(MAX_CANVAS_PIXELS < SAFARI_LIMIT);
});

test('photos under the cap keep their full size', () => {
  assert.deepEqual(fitCanvas(4000, 3000), { w: 4000, h: 3000, scale: 1, sx: 1, sy: 1 });
  assert.deepEqual(fitCanvas(4000, 4000), { w: 4000, h: 4000, scale: 1, sx: 1, sy: 1 }); // exactly 16 MP
});

test('24 and 48 MP iPhone photos fit under the cap, same aspect ratio', () => {
  for (const [w, h] of [[5712, 4284], [4284, 5712], [8064, 6048], [6000, 4000], [20000, 1000], [1, 40e6]]) {
    const f = fitCanvas(w, h);
    assert.ok(f.w * f.h <= MAX_CANVAS_PIXELS, `${w}x${h} -> ${f.w}x${f.h}`);
    assert.ok(f.w * f.h > MAX_CANVAS_PIXELS * 0.999 || f.w === 1 || f.h === 1 || Math.max(f.w, f.h) === MAX_CANVAS_SIDE, `${w}x${h} uses the room it has`);
    assert.ok(f.scale < 1);
    assert.ok(Math.abs(f.w / f.h - w / h) / (w / h) < 0.01 || f.w === 1, 'aspect ratio kept');
    // Exact per-axis factors, and the nominal one within a pixel of them.
    assert.equal(f.sx, f.w / w);
    assert.equal(f.sy, f.h / h);
    if (f.w > 1 && f.h > 1) assert.ok(Math.abs(f.w - w * f.scale) < 1 && Math.abs(f.h - h * f.scale) < 1);
  }
});

test('coordinates map back to the photo through sx and sy', () => {
  const w = 5712, h = 4284, f = fitCanvas(w, h);
  // The far corner of the reduced canvas is the far corner of the photo.
  assert.ok(Math.abs(f.w / f.sx - w) < 1e-9);
  assert.ok(Math.abs(f.h / f.sy - h) < 1e-9);
  // A point mapped down and back lands where it started.
  const p = { x: 1234.5, y: 3210.25 };
  const q = { x: (p.x * f.sx) / f.sx, y: (p.y * f.sy) / f.sy };
  assert.ok(Math.abs(q.x - p.x) < 1e-9 && Math.abs(q.y - p.y) < 1e-9);
  // A grain block of 16 px at canvas (x, y) covers 16 / s photo pixels.
  assert.ok(16 / f.sx > 16 && 16 / f.sx < 16 * 1.25);
});

test('a custom cap works too', () => {
  const f = fitCanvas(6000, 4000, 6e6);
  assert.deepEqual([f.w, f.h], [3000, 2000]);
  assert.equal(f.scale, 0.5);
});

function noisyEdges(w, h) {
  const g = new Float32Array(w * h);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    g[y * w + x] = (x < 37 ? 30 : 200) + (y > 50 ? 40 : 0) + rnd() * 10;
  }
  return g;
}

function crop(g, w, win) {
  const out = new Float32Array(win.w * win.h);
  for (let y = 0; y < win.h; y++) for (let x = 0; x < win.w; x++) out[y * win.w + x] = g[(y + win.y) * w + x + win.x];
  return out;
}

test('snapping on the local window gives the same point as on the whole image', () => {
  const w = 90, h = 80, g = noisyEdges(w, h);
  const pts = [{ x: 40.2, y: 20.7 }, { x: 34, y: 52 }, { x: 1, y: 1 }, { x: 88.5, y: 79.2 }, { x: 10, y: 10 }, { x: 38, y: 0.4 }];
  for (const r of [3, 6, 12, 40]) {
    for (const p of pts) {
      const whole = snapToEdge(g, w, h, p, r);
      const win = snapWindow(p, r, w, h);
      assert.ok(win.x >= 0 && win.y >= 0 && win.x + win.w <= w && win.y + win.h <= h, 'window inside the image');
      const s = snapToEdge(crop(g, w, win), win.w, win.h, { x: p.x - win.x, y: p.y - win.y }, r);
      assert.deepEqual({ x: s.x + win.x, y: s.y + win.y }, whole, `r=${r} p=${p.x},${p.y}`);
    }
  }
});

test('the snap window holds the filter neighbours of a point past the middle of its pixel', () => {
  // A step edge between columns 23 and 24; a point at x = 30.7 searches
  // columns 24..36, and the filter at column 24 needs column 23.
  const w = 60, h = 40, r = 6, g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = x >= 24 ? 255 : 0;
  for (const p of [{ x: 30.7, y: 20.5 }, { x: 30.5, y: 20.9 }]) {
    const whole = snapToEdge(g, w, h, p, r);
    assert.deepEqual(whole, { x: 24, y: Math.floor(p.y) + 0.5 }); // the boundary (refinePeak)
    const win = snapWindow(p, r, w, h);
    const s = snapToEdge(crop(g, w, win), win.w, win.h, { x: p.x - win.x, y: p.y - win.y }, r);
    assert.deepEqual({ x: s.x + win.x, y: s.y + win.y }, whole);
  }
});

test('the snap window holds what the edge refinement reads across a thin line', () => {
  // A 1-px line at column 37: from x = 30.5 the search (radius 6) meets the
  // peak beside it at column 36, and the refinement reads columns 37 and 38.
  const w = 60, h = 40, r = 6, g = new Float32Array(w * h).fill(255);
  for (let y = 0; y < h; y++) g[y * w + 37] = 0;
  const p = { x: 30.5, y: 20.5 };
  const whole = snapToEdge(g, w, h, p, r);
  assert.deepEqual(whole, { x: 37.5, y: 20.5 });
  const win = snapWindow(p, r, w, h);
  const s = snapToEdge(crop(g, w, win), win.w, win.h, { x: p.x - win.x, y: p.y - win.y }, r);
  assert.deepEqual({ x: s.x + win.x, y: s.y + win.y }, whole);
});

test('the snap window is small, whatever the photo size', () => {
  const win = snapWindow({ x: 3000, y: 2000 }, 8, 8064, 6048);
  assert.deepEqual(win, { x: 2989, y: 1989, w: 23, h: 23 });
});

test('the AI check is offered only with WebAssembly SIMD and OffscreenCanvas 2d', () => {
  // Node has SIMD but no OffscreenCanvas.
  assert.equal(aiSupport({ WebAssembly }).ok, false);
  class OC { getContext(t) { return t === '2d' ? {} : null; } }
  class NoCtx { getContext() { return null; } }
  assert.deepEqual(aiSupport({ WebAssembly, OffscreenCanvas: OC }), { ok: true, missing: [] });
  assert.deepEqual(aiSupport({ WebAssembly: { validate: () => false }, OffscreenCanvas: OC }).missing, ['wasm-simd']);
  assert.deepEqual(aiSupport({ OffscreenCanvas: OC }).missing, ['wasm-simd']);
  assert.deepEqual(aiSupport({ WebAssembly, OffscreenCanvas: NoCtx }).missing, ['offscreen-canvas']);
  assert.deepEqual(aiSupport({ WebAssembly: { validate() { throw new Error('x'); } } }).missing, ['wasm-simd', 'offscreen-canvas']);
});

test('an unsupported browser gets a plain card, no download offer', () => {
  const c = plainCard('ai', [{ check: 'ai', key: 'unsupported', status: 'info' }]);
  assert.equal(c.summary, AI_UNSUPPORTED.summary);
  assert.match(c.body[0], /iOS 16\.4 or newer/);
  assert.match(AI_UNSUPPORTED.short, /iOS 16\.4 or newer/);
  assert.doesNotMatch(c.summary + c.body.join(' '), /200 MB|Check now/);
});

test('download blob URLs outlive the iOS download prompt', () => {
  assert.ok(REVOKE_DELAY >= 40000);
});

test('odd shapes: tiny, thin strips and very large photos stay inside the cap', () => {
  for (const [w, h] of [[1, 1], [2, 4000], [12000, 100], [9000, 6700], [100000, 1], [1, 100000], [60000, 400]]) {
    const f = fitCanvas(w, h);
    assert.ok(f.w >= 1 && f.h >= 1, `${w}x${h}: at least one pixel each way`);
    assert.ok(f.w <= w && f.h <= h, `${w}x${h}: never larger than the photo`);
    assert.ok(f.w * f.h <= MAX_CANVAS_PIXELS, `${w}x${h}: under the cap`);
    assert.ok(Number.isInteger(f.w) && Number.isInteger(f.h));
  }
  // A 60 MP scan is reduced to the cap, keeping its shape.
  const big = fitCanvas(9000, 6700);
  assert.ok(big.w * big.h > 0.99 * MAX_CANVAS_PIXELS);
  assert.ok(Math.abs(big.w / big.h - 9000 / 6700) < 0.001);
  // The on-screen copy of a very large photo uses a smaller cap.
  const screen = fitCanvas(9000, 6700, 8e6);
  assert.ok(screen.w * screen.h <= 8e6 && screen.w > 3000);
});
