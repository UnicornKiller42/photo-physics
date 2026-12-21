// clampDeg in src/solver.js keeps a shadow's tolerance between MIN_DEG and
// MAX_DEG, and a missing one (an older saved analysis, a hand-edited file)
// reads as MIN_DEG. No test called it with real numbers, so its bounds and
// its fallback could change unnoticed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampDeg, wedgeHalfPlanes, MIN_DEG, MAX_DEG } from '../src/solver.js';

test('a tolerance is kept between half a degree and 60 degrees', () => {
  assert.equal(MIN_DEG, 0.5);
  assert.equal(MAX_DEG, 60);
  assert.equal(clampDeg(0.5), 0.5);
  assert.equal(clampDeg(0.2), 0.5);
  assert.equal(clampDeg(-3), 0.5);
  assert.equal(clampDeg(3), 3);
  assert.equal(clampDeg('2.5'), 2.5);
  assert.equal(clampDeg(60), 60);
  assert.equal(clampDeg(61), 60);
  assert.equal(clampDeg(Infinity), 60);
});

test('a missing or unreadable tolerance reads as the smallest', () => {
  for (const v of [undefined, null, NaN, 'wide', 0]) assert.equal(clampDeg(v), 0.5, String(v));
  // So its wedge is the narrowest one, not NaN.
  const s = { x: 10, y: 20 }, o = { x: 40, y: -30 };
  const narrow = wedgeHalfPlanes(s, o, 0.5);
  const missing = wedgeHalfPlanes(s, o, undefined);
  for (const h of missing) assert.ok(Number.isFinite(h.nx + h.ny + h.c));
  assert.deepEqual(missing, narrow);
});
