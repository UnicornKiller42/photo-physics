// analyzeHorizon: a vanishing point with NaN, Infinity or all zeros does not
// count. It used to turn the line and every miss into NaN, and NaN > tol is
// false, so three points far off one line still came out 'ok'.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHorizon } from '../src/perspective.js';

const W = 1600, H = 1000;
// Three apart, not on one line: 'bad' on their own.
const off = [[-2, 0, 1], [2, 0.6, 1], [0.3, -0.5, 1]];
// Three apart on the line y = 0.1: 'ok'.
const on = [[-2, 0.1, 1], [2, 0.1, 1], [0.3, 0.1, 1]];

test('three off-line points stay bad with a NaN point among them', () => {
  assert.equal(analyzeHorizon(off, W, H).status, 'bad');
  for (const odd of [[NaN, 0, 1], [Infinity, 0, 1], [0, 0, 0], [1, -Infinity, 0]]) {
    const r = analyzeHorizon([...off, odd], W, H);
    assert.equal(r.status, 'bad', String(odd));
    assert.ok(r.line.every(Number.isFinite));
    assert.ok(r.errors.every(Number.isFinite));
    assert.equal(r.errors.length, 4);
    assert.deepEqual(r.skipped, [3]);
  }
});

test('a NaN point does not make two good ones a test, and indices keep their place', () => {
  const r = analyzeHorizon([on[0], [NaN, NaN, NaN], on[1]], W, H);
  assert.equal(r.status, 'need-more');
  assert.deepEqual(r.skipped, [1]);
  const ok = analyzeHorizon([[NaN, 0, 1], ...on], W, H);
  assert.equal(ok.status, 'ok');
  assert.equal(ok.errors[0], 0);
  assert.equal(analyzeHorizon([[NaN, 0, 1], [NaN, 1, 1]], W, H).status, 'need-more');
});

test('outlier indices point into the original list past a skipped point', () => {
  // Four on y = 0.1 apart from each other plus one far off, a NaN first.
  const r = analyzeHorizon([[NaN, 0, 1], ...on, [3, 0.1, 1], [0, 0.9, 1]], W, H);
  assert.equal(r.status, 'bad');
  assert.equal(r.outliers[0], 5);
});
