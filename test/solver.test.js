import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  wedgeHalfPlanes, clipPolygon, feasibleRegions, analyzeShadows,
  minimalConflict, polygonArea, bigBox,
} from '../src/solver.js';

// Build a constraint whose object point lies exactly between the shadow
// point and a given light position.
function towards(light, s, deg = 2, along = 0.3) {
  return {
    s,
    o: { x: s.x + (light.x - s.x) * along, y: s.y + (light.y - s.y) * along },
    deg,
  };
}

const inside = (hs, p) => hs.every((h) => h.nx * p.x + h.ny * p.y <= h.c + 1e-9);

test('a wedge contains its own axis and not the opposite direction', () => {
  const s = { x: 0, y: 0 };
  const o = { x: 10, y: 0 };
  const hs = wedgeHalfPlanes(s, o, 5);
  assert.equal(hs.length, 2);
  assert.ok(inside(hs, { x: 100, y: 0 }));
  assert.ok(inside(hs, { x: 100, y: 8 })); // about 4.6 degrees off axis
  assert.ok(!inside(hs, { x: 100, y: 10 })); // about 5.7 degrees off axis
  assert.ok(!inside(hs, { x: -100, y: 0 }));
});

test('flipping a wedge points it the other way', () => {
  const hs = wedgeHalfPlanes({ x: 0, y: 0 }, { x: 10, y: 0 }, 5, true);
  assert.ok(inside(hs, { x: -100, y: 0 }));
  assert.ok(!inside(hs, { x: 100, y: 0 }));
});

test('identical points give no constraint', () => {
  assert.deepEqual(wedgeHalfPlanes({ x: 1, y: 1 }, { x: 1, y: 1 }, 5), []);
});

test('clipping a square in half halves its area', () => {
  const sq = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }];
  const half = clipPolygon(sq, { nx: 1, ny: 0, c: 1 });
  assert.equal(polygonArea(half), 2);
});

test('shadows from one light are consistent, and the light is in the region', () => {
  const L = { x: 900, y: -400 };
  const cs = [
    towards(L, { x: 100, y: 600 }),
    towards(L, { x: 400, y: 700 }),
    towards(L, { x: 700, y: 650 }),
    towards(L, { x: 1100, y: 720 }),
  ];
  const r = analyzeShadows(cs);
  assert.equal(r.consistent, true);
  assert.equal(r.conflict, null);
  const hs = cs.flatMap((k) => wedgeHalfPlanes(k.s, k.o, k.deg));
  assert.ok(inside(hs, L));
});

test('a distant light like the sun is still found', () => {
  // Nearly parallel shadows, light about 200,000 px away.
  const L = { x: 200000, y: -150000 };
  const cs = [
    towards(L, { x: 100, y: 600 }, 1, 0.0005),
    towards(L, { x: 900, y: 650 }, 1, 0.0005),
    towards(L, { x: 1500, y: 700 }, 1, 0.0005),
  ];
  assert.equal(analyzeShadows(cs).consistent, true);
});

test('a light behind the camera is consistent through the flipped case', () => {
  const L = { x: 600, y: 300 };
  // The object point lies on the far side of the shadow point from L.
  const away = (s) => ({ s, o: { x: s.x + (s.x - L.x) * 0.3, y: s.y + (s.y - L.y) * 0.3 }, deg: 2 });
  const cs = [away({ x: 100, y: 100 }), away({ x: 1100, y: 150 }), away({ x: 300, y: 700 })];
  const r = analyzeShadows(cs);
  assert.equal(r.front.length, 0);
  assert.ok(r.behind.length > 0);
  assert.equal(r.consistent, true);
});

test('one shadow pointing the wrong way is caught and named', () => {
  const L = { x: 900, y: -400 };
  const cs = [
    towards(L, { x: 100, y: 600 }),
    towards(L, { x: 400, y: 700 }),
    towards(L, { x: 700, y: 650 }),
    // An inserted object lit from the far left.
    towards({ x: -3000, y: -400 }, { x: 1100, y: 720 }),
  ];
  const r = analyzeShadows(cs);
  assert.equal(r.consistent, false);
  assert.ok(r.conflict.includes(3));
  // Removing the inserted object alone makes the rest agree.
  assert.deepEqual(r.outliers, [3]);
  // Every member of the conflict is needed: removing any one resolves it.
  for (const i of r.conflict) {
    const rest = r.conflict.filter((j) => j !== i).map((j) => cs[j]);
    assert.equal(analyzeShadows(rest).consistent, true);
  }
});

test('wide uncertainty can absorb a small error', () => {
  const L = { x: 900, y: -400 };
  const cs = [
    towards(L, { x: 100, y: 600 }, 2),
    towards(L, { x: 400, y: 700 }, 2),
    towards({ x: 1100, y: -400 }, { x: 700, y: 650 }, 15),
  ];
  assert.equal(analyzeShadows(cs).consistent, true);
});

test('no constraints means nothing to contradict', () => {
  const r = analyzeShadows([]);
  assert.equal(r.consistent, true);
  assert.equal(minimalConflict([]), null);
});

test('search area is centred where asked', () => {
  const b = bigBox(5, 7);
  assert.equal((b[0].x + b[2].x) / 2, 5);
  assert.equal((b[0].y + b[2].y) / 2, 7);
  assert.ok(feasibleRegions([], false)[0].length === 4);
});

// Attached shadow at p whose lit side faces a given light (normal points
// from p towards the light, turned by `turn` degrees).
function attachedTowards(light, p, deg = 5, turn = 0) {
  const a = Math.atan2(light.y - p.y, light.x - p.x) + (turn * Math.PI) / 180;
  return { type: 'attached', p, n: { x: p.x + Math.cos(a) * 20, y: p.y + Math.sin(a) * 20 }, deg };
}

test('attached shadows agree with cast shadows from the same light', () => {
  const L = { x: 900, y: -400 };
  const cs = [
    towards(L, { x: 100, y: 600 }),
    towards(L, { x: 700, y: 650 }),
    attachedTowards(L, { x: 400, y: 300 }, 5, 60), // terminator normals need not point straight at the light
    attachedTowards(L, { x: 1200, y: 500 }, 5, -70),
  ];
  const r = analyzeShadows(cs);
  assert.equal(r.consistent, true);
});

test('an attached shadow lit from the wrong side is caught', () => {
  const L = { x: 900, y: -400 };
  const cs = [
    towards(L, { x: 100, y: 600 }),
    towards(L, { x: 400, y: 700 }),
    towards(L, { x: 700, y: 650 }),
    // Lit side faces away from the light: impossible with this light.
    attachedTowards(L, { x: 500, y: 300 }, 5, 180),
  ];
  const r = analyzeShadows(cs);
  assert.equal(r.consistent, false);
  assert.ok(r.conflict.includes(3));
  assert.deepEqual(r.outliers, [3]);
});

test('attached tolerance widens the allowed side', () => {
  const L = { x: 1000, y: 300 };
  const p = { x: 0, y: 300 };
  // Normal turned 95 degrees from the light: just outside the half-plane.
  const tight = [attachedTowards(L, p, 2, 95), towards(L, { x: 500, y: 900 }), towards(L, { x: 600, y: -300 })];
  assert.equal(analyzeShadows(tight).consistent, false);
  const loose = [attachedTowards(L, p, 10, 95), towards(L, { x: 500, y: 900 }), towards(L, { x: 600, y: -300 })];
  assert.equal(analyzeShadows(loose).consistent, true);
});
