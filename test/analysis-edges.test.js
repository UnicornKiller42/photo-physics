import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGrain } from '../src/grain.js';
import { blur } from '../src/segments.js';
import { undistortSegments } from '../src/lens.js';
import { analyzeLines } from '../src/auto.js';

test('grain on images too small for one block reports an empty grid, not a negative one', () => {
  for (const [w, h] of [[1, 1], [2, 5], [3, 3], [5, 40], [40, 5]]) {
    const r = analyzeGrain(new Float32Array(w * h).fill(128), w, h);
    assert.ok(r.cols >= 0 && r.rows >= 0, `${w}x${h}: ${r.cols}x${r.rows}`);
    assert.equal(r.blocks.length, 0);
    assert.equal(r.level, 'none');
  }
});

test('blur with no width returns the image unchanged instead of NaN', () => {
  const src = Float32Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  for (const sigma of [0, -0, NaN]) {
    const out = blur(src, 3, 3, sigma);
    assert.deepEqual([...out], [...src]);
    assert.notEqual(out, src, 'a copy, like any other blur');
  }
});

test('undistortSegments drops segments the lens model cannot map', () => {
  // With k1 = -1.5 the division model has no image beyond r = 0.82
  // half-diagonals, so a corner segment would come back at infinity.
  const W = 100, H = 100;
  const segs = [
    { a: { x: 40, y: 50 }, b: { x: 60, y: 50 }, length: 20 },
    { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, length: 10 },
  ];
  const out = undistortSegments(segs, -1.5, W, H);
  assert.equal(out.length, 1);
  assert.equal(out[0].orig, segs[0]);
  for (const s of out) for (const v of [s.a.x, s.a.y, s.b.x, s.b.y, s.length]) assert.ok(Number.isFinite(v));
});

test('analyzeLines maps the working image onto the full photo per axis', () => {
  // 1600 x 1001 shrinks to 1024 x 641: the ratio is 0.64 across but
  // 641 / 1001 down, so the bottom edge must land on 1001, not 1001.56.
  const w = 1600, h = 1001, lw = 1024, lh = 641;
  const found = [{ a: { x: 0, y: lh }, b: { x: lw, y: lh }, length: lw }];
  const { segs } = analyzeLines(found, new Float32Array(lw * lh), lw, lh, w, h);
  assert.equal(segs[0].a.y, h);
  assert.equal(segs[0].b.x, w);
  assert.equal(segs[0].length, w);
});
