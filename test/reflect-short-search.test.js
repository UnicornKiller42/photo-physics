// When some pairs head the wrong way at the least-squares point, the
// oriented check searches for another point every pair fits. Pairs too
// short to show their direction (see reflect-short-pair.test.js) take part
// in that search as plain lines, so a point that fits them all is found
// rather than one that fits only the long pairs and misses a short one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGroup } from '../src/perspective.js';

const W = 1000, H = 1000;
const P = (a) => a.map(([ax, ay, bx, by, deg]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg }));
const O = { oriented: true };

// Three long pairs heading down towards a point below the frame, with 5 degree
// tolerance, and an object at the waterline whose pair is 3 px long.
const LONG = [[181, 506, 254, 811, 5], [118, 317, 139, 396, 5], [172, 360, 216, 598, 5]];
const SHORT = [118, 313, 119, 316, 2];

test('a point that fits the long pairs and the short one is found', () => {
  const r = analyzeGroup(P([...LONG, SHORT]), W, H, O);
  assert.equal(r.status, 'ok', JSON.stringify({ reversed: r.reversed, errors: r.errors }));
  assert.ok(r.errors[3] <= 2, `short pair within its tolerance: ${r.errors[3]}`);
  assert.ok(r.vp.y > H, 'the pairs head down to a point below the frame');
});

test('a pair with both points on one spot stays out of the search', () => {
  const r = analyzeGroup(P([...LONG, SHORT, [500, 500, 500, 500, 2]]), W, H, O);
  assert.equal(r.status, 'ok', JSON.stringify({ reversed: r.reversed, errors: r.errors }));
  assert.ok(r.vph.every(Number.isFinite));
});
