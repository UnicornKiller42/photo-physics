// segBox, the region boxes' extent: a loop, so a segment count far past what
// a spread into Math.min takes still gives the box, and the same values as
// the spread for ordinary counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segBox } from '../src/vanish.js';

const seg = (ax, ay, bx, by) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
const spread = (segs) => ({
  x0: Math.min(...segs.map((s) => Math.min(s.a.x, s.b.x))),
  y0: Math.min(...segs.map((s) => Math.min(s.a.y, s.b.y))),
  x1: Math.max(...segs.map((s) => Math.max(s.a.x, s.b.x))),
  y1: Math.max(...segs.map((s) => Math.max(s.a.y, s.b.y))),
});

test('segBox handles a very large segment count', () => {
  // One shared segment repeated keeps memory small; the extremes sit inside.
  const n = 500_000;
  const segs = new Array(n).fill(seg(10, 20, 30, 40));
  segs[123_456] = seg(-5, 25, 12, 22);
  segs[400_000] = seg(15, 99, 31, -7);
  segs[n - 1] = seg(11, 21, 77, 23);
  assert.throws(() => spread(segs), RangeError);
  assert.deepEqual(segBox(segs), { x0: -5, y0: -7, x1: 77, y1: 99 });
});

test('segBox gives what the spread gave', () => {
  const cases = [
    [seg(1, 2, 3, 4)],
    [seg(3, 4, 1, 2), seg(-0, 0, 0, -0)],
    [seg(0, -0, 5, 6), seg(-1, NaN, 2, 3)],
    [],
  ];
  for (const segs of cases) {
    const want = spread(segs), got = segBox(segs);
    assert.deepEqual(Object.keys(got), Object.keys(want));
    for (const k of Object.keys(want)) assert.ok(Object.is(got[k], want[k]), `${k}: ${got[k]} vs ${want[k]}`);
  }
});
