// Groups ticked On ground whose vanishing points (nearly) coincide: two such
// points cannot fix the horizon's tilt, and a third group is not tested
// against them, since any line through the point midway between two
// vanishing points closer than twice the tolerance passes within tolerance
// of both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHorizon, horizonSegment } from '../src/perspective.js';

const W = 1000, H = 1000;

test('two ground groups that point the same way do not draw a horizon', () => {
  // Left and right kerb of one street, marked as groups A and B: their
  // vanishing points sit 0.02 degrees apart. The line through them used to
  // be drawn at whatever tilt the marking noise gave (here 37 degrees).
  const r = analyzeHorizon([[1.5, 0.1, 1], [1.5004, 0.1003, 1]], W, H);
  assert.equal(r.status, 'need-more');
  assert.equal(r.close, true);
  assert.equal(r.line, null);
  assert.equal(horizonSegment(r.line, W, H), null);
});

test('two well-separated ground groups still draw their horizon', () => {
  const r = analyzeHorizon([[1.5, 0.1, 1], [-2, 0.1, 1]], W, H);
  assert.equal(r.status, 'need-more');
  assert.ok(!r.close);
  assert.ok(horizonSegment(r.line, W, H));
});

test('the line between close and apart is twice the tolerance', () => {
  // Two directions on the unit sphere, sep degrees apart as seen from the
  // camera. The fixtures above sit 0.02 degrees or far apart, so a rule of
  // "closer than 0.05 degrees" passed them as well as the real one.
  const at = (deg) => { const t = (deg * Math.PI) / 180; return [Math.sin(t), 0, Math.cos(t)]; };
  const pair = (sep) => [at(17), at(17 + sep)];
  for (const [tol, sep, close] of [[1.5, 2.9, true], [1.5, 3.1, false], [1, 1.9, true], [1, 2.1, false]]) {
    const r = tol === 1.5 ? analyzeHorizon(pair(sep), W, H) : analyzeHorizon(pair(sep), W, H, tol);
    assert.equal(r.status, 'need-more', `${sep} degrees at ${tol}`);
    assert.equal(!!r.close, close, `${sep} degrees at ${tol}`);
    assert.equal(r.line === null, close, `${sep} degrees at ${tol}`);
  }
});

test('three ground groups, two pointing the same way, are not a test', () => {
  // The third group climbs steeply. With two of the three points on one
  // spot, any third point lies on a line through them, so this passed as
  // "share one horizon".
  const r = analyzeHorizon([[1.5, 0.1, 1], [1.5004, 0.1003, 1], [-0.3, -0.9, 1]], W, H);
  assert.equal(r.status, 'need-more');
  assert.equal(r.close, true);
  assert.ok(horizonSegment(r.line, W, H), 'the line through the two directions is still drawn');
  // A fourth direction, on the horizon of the first and third, makes it a test.
  const ok = analyzeHorizon([[1.5, 0.1, 1], [1.5004, 0.1003, 1], [-0.3, -0.9, 1], [-0.3 + 1.8 * 3, -0.9 + 1.0 * 3, 1]], W, H);
  assert.equal(ok.status, 'ok');
  assert.ok(!ok.close);
});

test('the same direction twice, one at infinity, counts once', () => {
  // (1, 0, 0) and (-1, 0, 0) are one point at infinity.
  const r = analyzeHorizon([[1, 0, 0], [-1, 0, 1e-6], [0, 0.2, 1]], W, H);
  assert.equal(r.status, 'need-more');
  assert.equal(r.close, true);
});

test('with four groups, a culprit is not named when two of the rest coincide', () => {
  // A and B point one way; C and D each miss the line of A and the other.
  // Without C, the rest is A, B and D: no test, so C is not the culprit, and
  // neither is D, for the same reason.
  const r = analyzeHorizon([[1.5, 0.1, 1], [1.5004, 0.1003, 1], [-2, 0.1, 1], [0, 0.6, 1]], W, H);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.outliers, []);
});
