import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPhoto } from '../src/auto.js';
import { distort, undistort } from '../src/lens.js';

const W = 1200, H = 800, K1 = -0.2;

// A photo segment and its corrected copy, as undistortSegments makes them.
const seg = (ax, ay, bx, by) => {
  const orig = { a: { x: ax, y: ay }, b: { x: bx, y: by } };
  return { a: undistort(orig.a, K1, W, H), b: undistort(orig.b, K1, W, H), orig };
};
const boxOf = (segs) => ({
  x0: Math.min(...segs.map((s) => Math.min(s.a.x, s.b.x))), y0: Math.min(...segs.map((s) => Math.min(s.a.y, s.b.y))),
  x1: Math.max(...segs.map((s) => Math.max(s.a.x, s.b.x))), y1: Math.max(...segs.map((s) => Math.max(s.a.y, s.b.y))),
});
const run = (regions) => { const groups = []; toPhoto(groups, { regions }, K1, W, H); return regions; };

test('a face box still holds its upright edge after mapping back to the photo', () => {
  // Level edges of the face, and an upright edge to the right of all of them.
  const inl = [seg(150, 150, 300, 170), seg(150, 260, 300, 270), seg(160, 360, 300, 365)];
  const up = seg(420, 120, 420, 420);
  const box = boxOf([...inl, up]);
  const [r] = run([{ kind: 'face', ...box, groups: [{ segments: inl, vp: { infinite: true, dx: 1, dy: 0 } }] }]);
  const ends = [up.a, up.b].map((p) => distort(p, K1, W, H));
  for (const p of ends) {
    assert.ok(p.x >= r.x0 - 1e-6 && p.x <= r.x1 + 1e-6, `x ${p.x} in [${r.x0}, ${r.x1}]`);
    assert.ok(p.y >= r.y0 - 1e-6 && p.y <= r.y1 + 1e-6, `y ${p.y} in [${r.y0}, ${r.y1}]`);
  }
  // And the photo edges themselves.
  for (const s of [...inl.map((q) => q.orig), up.orig]) for (const p of [s.a, s.b]) {
    assert.ok(p.x >= r.x0 - 1e-6 && p.x <= r.x1 + 1e-6 && p.y >= r.y0 - 1e-6 && p.y <= r.y1 + 1e-6);
  }
});

test('a region with no edges keeps a finite box', () => {
  const [r] = run([{ x0: 10, y0: 20, x1: 30, y1: 40, groups: [{ segments: [], vp: { infinite: true, dx: 1, dy: 0 } }] }]);
  for (const k of ['x0', 'y0', 'x1', 'y1']) assert.ok(Number.isFinite(r[k]), `${k} = ${r[k]}`);
  assert.deepEqual([r.x0, r.y0, r.x1, r.y1], [10, 20, 30, 40]);
});

test('a region with 200k edges maps without overflowing the stack', () => {
  const segments = [];
  for (let i = 0; i < 200000; i++) {
    const x = 100 + (i % 500), y = 100 + (i % 300);
    segments.push({ a: { x, y }, b: { x: x + 2, y: y + 1 }, orig: { a: { x, y }, b: { x: x + 2, y: y + 1 } } });
  }
  const [r] = run([{ x0: 0, y0: 0, x1: 1, y1: 1, groups: [{ segments, vp: { infinite: true, dx: 1, dy: 0 } }] }]);
  assert.deepEqual([r.x0, r.y0, r.x1, r.y1], [100, 100, 601, 400]);
});
