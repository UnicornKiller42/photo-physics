// Two cast pairs count as one when each lies within the smaller of their
// tolerances, capped at 1 degree, of the other's line (sameLine in
// src/solver.js). The other tests only use pairs exactly on one line, so they
// still passed with the cap raised or the tolerance ignored. Here a second
// pair sits just inside and just outside the limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeShadows } from '../src/solver.js';

const rad = (d) => (d * Math.PI) / 180;
const A = (deg) => ({ s: { x: 0, y: 0 }, o: { x: 100, y: 0 }, deg });
/** A pair on a line through A's shadow point, turned by `off` degrees. */
const turned = (off, deg) => ({
  s: { x: 200 * Math.cos(rad(off)), y: 200 * Math.sin(rad(off)) },
  o: { x: 300 * Math.cos(rad(off)), y: 300 * Math.sin(rad(off)) },
  deg,
});
// Far off both lines, so it always counts on its own.
const B = (deg) => ({ s: { x: 0, y: 500 }, o: { x: 50, y: 400 }, deg });
const distinct = (off, deg) => analyzeShadows([A(deg), turned(off, deg), B(deg)]).distinct;

test('pairs within 1 degree of one line count once, even at a wide tolerance', () => {
  assert.equal(distinct(0.8, 3), 2);
  assert.equal(distinct(1.2, 3), 3);
});

test('a tolerance under 1 degree narrows the limit', () => {
  assert.equal(distinct(0.4, 0.5), 2);
  assert.equal(distinct(0.6, 0.5), 3);
  // No tolerance reads as the smallest, 0.5 degrees.
  assert.equal(distinct(0.4, 0), 2);
  assert.equal(distinct(0.6, 0), 3);
});
