import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeShadows, polygonArea } from '../src/solver.js';

// Three cast shadows on a 2 x 2 image, all within their tolerance of one
// light at about (2.11, 0.53). Their common region is about 5e-4 px^2,
// under the 1e-3 px^2 cut for an empty region.
const TINY = [
  { s: { x: 1.7988677024841309, y: 1.429368495941162 }, o: { x: 1.8774501076965089, y: 1.2111540051962928 }, deg: 0.5 },
  { s: { x: 0.33397817611694336, y: 0.8423476219177246 }, o: { x: 0.493310961102719, y: 0.8114192778521844 }, deg: 2 },
  { s: { x: 0.4442720413208008, y: 0.5247793197631836 }, o: { x: 0.512592417961, y: 0.5254461990112338 }, deg: 0.5 },
];
const LIGHT = { x: 2.1137985229492187, y: 0.5329532623291015 };

const scaled = (cons, k) => cons.map((c) => ({
  ...c, s: { x: c.s.x * k, y: c.s.y * k }, o: { x: c.o.x * k, y: c.o.y * k },
}));

function contains(poly, p) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(c) < 1e-12) continue;
    if (sign && Math.sign(c) !== sign) return false;
    sign = Math.sign(c);
  }
  return true;
}

test('shadow verdict does not depend on the size of the image', () => {
  for (const k of [1, 10, 1000]) {
    const r = analyzeShadows(scaled(TINY, k), { x: k, y: k });
    assert.equal(r.consistent, true, `scale ${k}`);
    assert.equal(r.conflict, null, `scale ${k}`);
  }
});

test('on a tiny image the region comes back in image pixels and holds the light', () => {
  const r = analyzeShadows(TINY, { x: 1, y: 1 });
  assert.ok(r.front.length >= 3);
  assert.ok(r.front.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
  assert.ok(contains(r.front, LIGHT));
  const big = analyzeShadows(scaled(TINY, 1000), { x: 1000, y: 1000 });
  assert.ok(Math.abs(polygonArea(r.front) * 1e6 - polygonArea(big.front)) < 1e-6 * polygonArea(big.front));
});

test('a wrong shadow on a tiny image is still caught and named', () => {
  // Turn the third shadow around: it now points away from the light.
  const bad = TINY.slice(0, 2).concat([{ s: TINY[2].o, o: TINY[2].s, deg: 0.5 }]);
  for (const k of [1, 1000]) {
    const r = analyzeShadows(scaled(bad, k), { x: k, y: k });
    assert.equal(r.consistent, false, `scale ${k}`);
    assert.ok(r.conflict.includes(2), `scale ${k}`);
  }
});

test('tiny marks far from the centre stay inside the search area', () => {
  // Marks 4 px across, half a million pixels from the centre.
  const c = { x: 5e5, y: 5e5 };
  const r = analyzeShadows(scaled(TINY, 2).map((m) => ({
    ...m, s: { x: m.s.x + c.x * 2, y: m.s.y }, o: { x: m.o.x + c.x * 2, y: m.o.y },
  })), c);
  assert.equal(r.consistent, true);
});
