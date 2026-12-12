// groupByVanishingPoint: a best point whose refit loses its edges must not
// end the search and hide the groups after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupByVanishingPoint } from '../src/vanish.js';

const W = 2000, H = 1000;
const seg = (a, b) => ({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y) });
const V = { x: 1800, y: 500 };
// A segment of length L whose midpoint lies dist from V at angle th, turned
// offDeg away from pointing at V.
const radial = (th, dist, offDeg, L) => {
  const mx = V.x + Math.cos(th) * dist, my = V.y + Math.sin(th) * dist;
  const t = th + (offDeg * Math.PI) / 180;
  const dx = (Math.cos(t) * L) / 2, dy = (Math.sin(t) * L) / 2;
  return seg({ x: mx - dx, y: my - dy }, { x: mx + dx, y: my + dy });
};
const toward = (vp, x, y, len) => {
  const dx = vp.x - x, dy = vp.y - y, d = Math.hypot(dx, dy);
  return seg({ x, y }, { x: x + (dx / d) * len, y: y + (dy / d) * len });
};

test('a best point whose refit drops below four edges does not hide a later group', () => {
  // Three edges close to V and one far edge 1.4 degrees off: the sampled
  // point (on V) takes all four, but the least-squares refit is pulled by
  // the far edge, and the near three fall out.
  const four = [
    radial(Math.PI - 0.3, 300, 0, 400), radial(Math.PI + 0.3, 300, 0, 400),
    radial(Math.PI, 300, 0, 400), radial(Math.PI + 0.05, 1600, 1.4, 400),
  ];
  const V2 = { x: 600, y: -4000 };
  const eight = Array.from({ length: 8 }, (_, i) => toward(V2, 100 + i * 100, 900, 150));
  const g = groupByVanishingPoint([...four, ...eight], W, H, { minSupport: 600 });
  assert.equal(g.length, 1);
  assert.equal(g[0].segments.length, 8);
  assert.ok(Math.hypot(g[0].vp.x - V2.x, g[0].vp.y - V2.y) < 1);
  // The four edges are kept as unassigned, as before.
  assert.equal(g.unassigned.length, 4);
  for (const s of four) assert.ok(g.unassigned.some((u) => u.a.x === s.a.x && u.b.y === s.b.y));
});
