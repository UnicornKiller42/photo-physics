// vpAngle and offHorizon take homogeneous points, where v and -v are one
// point (a vanishing point on either side of the camera is the same
// direction), and they must not give NaN when rounding puts a cosine or sine
// a hair past 1. Both feed the merge, consensus and horizon thresholds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vpAngle, offHorizon } from '../src/vanish.js';

// acos near 1 keeps about 1e-6 degrees.
const close = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-5, `${what}: ${a}, not ${b}`);
const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };

test('vpAngle reads v and -v as one point, and an angle past 90 as its supplement', () => {
  close(vpAngle([1, 2, 3], [-1, -2, -3]), 0, 'opposite signs');
  close(vpAngle([1, 0, 1], [-2, 0, -2]), 0, 'opposite signs, scaled');
  close(vpAngle([1, 0, 0], [-1, 1, 0]), 45, '135 degrees apart as vectors');
  close(vpAngle([1, 0, 0], [0, 0, -1]), 90, 'square');
});

test('vpAngle of a point with itself is 0, not NaN, when the cosine rounds past 1', () => {
  // (1, 2, 3) against (3, 6, 9) gives a cosine of 1 + 4e-16 in doubles.
  for (const [a, b] of [[[1, 2, 3], [3, 6, 9]], [[1, 2, 3], [-3, -6, -9]], [[1, 1, 1], [1, 1, 1]]]) {
    const d = vpAngle(a, b);
    assert.ok(Number.isFinite(d), `${a} ${b}: ${d}`);
    close(d, 0, `${a} ${b}`);
  }
});

test('offHorizon is the same on either side of the plane, and either sign of the point', () => {
  const line = [0, 0, 1];
  close(offHorizon([1, 0, 0], line), 0, 'on the plane');
  close(offHorizon([1, 0, 1], line), 45, 'above');
  close(offHorizon([1, 0, -1], line), 45, 'below');
  close(offHorizon([-1, 0, 1], line), 45, 'below, other sign');
  close(offHorizon([0, 0, -3], line), 90, 'straight down the normal');
});

test('offHorizon along the normal is 90, not NaN, when the sine rounds past 1', () => {
  // unit(1, 1, 1) dotted with itself is 1 + 2e-16 in doubles.
  for (const v of [[1, 1, 1], [-1, -1, -1], [1, 2, 3]]) {
    const d = offHorizon(v, unit(v));
    assert.ok(Number.isFinite(d), `${v}: ${d}`);
    close(d, 90, `${v}`);
  }
});
