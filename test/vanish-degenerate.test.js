// groupByVanishingPoint on awkward input: a few very long edges that cannot
// form a group must not hide the groups after them, and segments without a
// direction (zero length, NaN) must not join or block any group.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupByVanishingPoint } from '../src/vanish.js';

const W = 1000, H = 800;
const seg = (a, b) => ({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y) });
// A segment of the given length starting at (x, y), aimed at vp.
const toward = (vp, x, y, len) => {
  const dx = vp.x - x, dy = vp.y - y, d = Math.hypot(dx, dy);
  return seg({ x, y }, { x: x + (dx / d) * len, y: y + (dy / d) * len });
};
const V1 = { x: 3000, y: 300 };
const V2 = { x: 400, y: -3000 };
const eight = () => Array.from({ length: 8 }, (_, i) => toward(V1, 100, 80 + i * 90, 120));
const three = () => [0, 1, 2].map((i) => toward(V2, 100 + i * 100, 700, 300));

test('three long edges that cannot form a group do not hide a group of eight', () => {
  // The three long edges (2700 px) outweigh the eight short ones (960 px),
  // so they win the sampling, but three edges are below minCount (4).
  const long = [100, 400, 700].map((y) => toward(V1, 0, y, 900));
  const short = Array.from({ length: 8 }, (_, i) => toward(V2, 100 + i * 100, 700, 120));
  const g = groupByVanishingPoint([...long, ...short], W, H, { minSupport: 400 });
  assert.equal(g.length, 1);
  assert.equal(g[0].segments.length, 8);
  assert.ok(Math.hypot(g[0].vp.x - V2.x, g[0].vp.y - V2.y) < 1);
  assert.equal(g.unassigned.length, 3);
});

test('a zero-length segment does not make up the count of a group', () => {
  const dot = seg({ x: 50, y: 50 }, { x: 50, y: 50 });
  const g = groupByVanishingPoint([...three(), dot], W, H, { minSupport: 400 });
  assert.equal(g.length, 0);
  assert.equal(g.unassigned.length, 4);
});

test('zero-length segments join no group and are kept as unassigned', () => {
  const dots = [0, 1, 2].map((i) => seg({ x: 50 + i * 10, y: 50 }, { x: 50 + i * 10, y: 50 }));
  const g = groupByVanishingPoint([...eight(), ...dots], W, H, { minSupport: 400 });
  assert.equal(g.length, 1);
  assert.equal(g[0].segments.length, 8);
  assert.ok(g[0].segments.every((s) => s.length > 0));
  assert.equal(g.unassigned.length, 3);
});

test('one segment with NaN length does not stop the grouping', () => {
  const bad = { a: { x: NaN, y: 0 }, b: { x: 1, y: 1 }, length: NaN };
  const g = groupByVanishingPoint([...eight(), bad], W, H, { minSupport: 400 });
  assert.equal(g.length, 1);
  assert.equal(g[0].segments.length, 8);
  assert.deepEqual(g.unassigned, [bad]);
});

test('no segments, or all parallel in the image, give no error', () => {
  assert.deepEqual(groupByVanishingPoint([], W, H), []);
  const par = Array.from({ length: 10 }, (_, i) => seg({ x: 100, y: 50 + i * 60 }, { x: 900, y: 50 + i * 60 }));
  const g = groupByVanishingPoint(par, W, H);
  assert.equal(g.length, 1);
  assert.equal(g[0].vp.infinite, true);
  assert.equal(g[0].vertical, false);
});
