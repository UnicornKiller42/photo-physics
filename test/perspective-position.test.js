// Moving the same marks elsewhere in the photo (a crop, or marks placed past
// the frame) must not change a group's verdict, and its meeting point must
// move with the marks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGroup } from '../src/perspective.js';

const L = (ax, ay, bx, by) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
const shift = (dx, dy) => (s) => L(s.a.x + dx, s.a.y + dy, s.b.x + dx, s.b.y + dy);
const verdict = (r) => ({ status: r.status, why: r.why, together: r.together, bad: r.bad, outliers: r.outliers });

test('three parallel lines 95 px apart get one verdict at the centre and in the corner', () => {
  const W = 4000;
  const H = 3000;
  const three = (x0, y0) => [0, 1, 2].map((k) => L(x0, y0 + k * 95, x0 + 1000, y0 + k * 95));
  const centre = analyzeGroup(three(1500, 1410), W, H);
  assert.deepEqual(verdict(analyzeGroup(three(0, 0), W, H)), verdict(centre));
  assert.deepEqual(verdict(analyzeGroup(three(3000, 2900), W, H)), verdict(centre));
  // Well past the frame, as marks may go.
  assert.deepEqual(verdict(analyzeGroup(three(-20000, 15000), W, H)), verdict(centre));
});

test('a group with one line clearly off names the same lines wherever it sits', () => {
  const g = [[811.3, 469.9, 885.5, 433.7], [12.2, 256.5, 222.3, 186.8], [505.9, 465.3, 541.1, 448], [209.8, 733.2, 561.4, 551.3]]
    .map((q) => L(...q));
  const here = analyzeGroup(g, 1200, 800);
  assert.equal(here.status, 'bad');
  assert.deepEqual(here.bad, [1]);
  assert.deepEqual(verdict(analyzeGroup(g.map(shift(900, 600)), 1200, 800)), verdict(here));
  assert.deepEqual(verdict(analyzeGroup(g.map(shift(-700, -500)), 1200, 800)), verdict(here));
});
