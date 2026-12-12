// The odd-one-out search for shadows must count pairs along one line once,
// as the conflict check does. A, B and C are three pairs on different lines:
// A and B clash, C agrees with each of them. With three real pairs the app
// names no odd one out, because it would be two against one. Drawing A a
// second time along its own line adds no evidence, yet it used to make B
// "the likeliest odd one out", and drawing B twice named A instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeShadows } from '../src/solver.js';

const pair = (sx, sy, ox, oy) => ({ s: { x: sx, y: sy }, o: { x: ox, y: oy }, deg: 2 });
const A = pair(0, 0, 100, 0);
const A2 = pair(-100, 0, -50, 0); // on A's line
const B = pair(300, 100, 300, 200);
const B2 = pair(300, -300, 300, -200); // on B's line
const C = pair(720, -120, 620, -20);

test('the three real pairs clash and name no odd one out', () => {
  assert.equal(analyzeShadows([A, B]).consistent, false);
  assert.equal(analyzeShadows([A, C]).consistent, true);
  assert.equal(analyzeShadows([B, C]).consistent, true);
  const r = analyzeShadows([A, B, C]);
  assert.equal(r.consistent, false);
  assert.deepEqual(r.outliers, []);
});

test('a pair drawn twice along one line does not decide the odd one out', () => {
  for (const marks of [[A, A2, B, C], [A, B, B2, C]]) {
    const r = analyzeShadows(marks);
    assert.equal(r.consistent, false);
    assert.equal(r.distinct, 3);
    assert.deepEqual(r.outliers, []);
  }
});

test('four pairs on different lines with one off still name it', () => {
  // D points at the same light as A and C (near x 600 on A's line).
  const D = pair(600, 400, 600, 300);
  const r = analyzeShadows([A, B, C, D]);
  assert.equal(r.consistent, false);
  assert.deepEqual(r.outliers, [1]);
});
