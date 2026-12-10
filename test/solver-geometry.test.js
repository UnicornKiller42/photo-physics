import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeShadows, feasibleRegions, attachedHalfPlanes, wedgeHalfPlanes,
  clipPolygon, polygonArea, bigBox,
} from '../src/solver.js';

// Pinhole camera at the origin looking along +z; image centre (600, 400).
const F = 1000;
const proj = (P) => ({ x: (F * P.x) / P.z + 600, y: (F * P.y) / P.z + 400 });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const mul = (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const unit = (a) => mul(a, 1 / Math.sqrt(dot(a, a)));

// A real 3D scene: posts on the ground (y = 2) cast shadows, and spheres
// show a terminator. Returns the marks a user would place.
function scene(L) {
  const marks = [];
  for (const base of [{ x: -3, z: 10 }, { x: 0, z: 14 }, { x: 4, z: 12 }]) {
    const O = { x: base.x, y: 0.5, z: base.z }; // top of a post
    const t = (2 - L.y) / (O.y - L.y); // ray L -> O meets the ground
    const S = add(L, mul(sub(O, L), t));
    marks.push({ s: proj(S), o: proj(O), deg: 2 });
  }
  for (const C of [{ x: -1, y: 1, z: 9 }, { x: 2.5, y: 0.8, z: 11 }]) {
    const r = 0.6;
    // A terminator point P: normal N at right angles to L - P.
    const toL = unit(sub(L, C));
    const side = unit({ x: -toL.z, y: 0.3, z: toL.x });
    const perp = unit(sub(side, mul(toL, dot(side, toL))));
    // On a sphere the terminator circle is offset towards L by r^2/|L-C|.
    const d = Math.sqrt(dot(sub(L, C), sub(L, C)));
    const P = add(C, add(mul(toL, (r * r) / d), mul(perp, r * Math.sqrt(1 - (r * r) / (d * d)))));
    const N = unit(sub(P, C));
    assert.ok(Math.abs(dot(N, sub(L, P))) < 1e-9);
    // A point a little way onto the lit side, along the surface.
    const X = add(C, mul(unit(add(sub(P, C), mul(unit(sub(L, P)), 0.05))), r));
    assert.ok(dot(sub(X, C), sub(L, X)) > 0, 'X is lit');
    marks.push({ type: 'attached', p: proj(P), n: proj(X), deg: 5 });
  }
  return marks;
}

const inAny = (pieces, q) => pieces.some((pg) => {
  // Point in a convex polygon of either winding.
  let pos = 0, neg = 0;
  for (let i = 0; i < pg.length; i++) {
    const a = pg[i], b = pg[(i + 1) % pg.length];
    const c = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
    if (c > 1e-6) pos++; else if (c < -1e-6) neg++;
  }
  return !(pos && neg);
});

test('a light in front of the camera: cast and attached marks agree on the front region', () => {
  const L = { x: 6, y: -8, z: 20 };
  const r = analyzeShadows(scene(L), { x: 600, y: 400 });
  assert.equal(r.consistent, true);
  assert.ok(inAny(r.frontAll, proj(L)));
});

test('a light behind the camera: attached half-planes flip with the wedges', () => {
  // Homogeneous image point of L has z < 0, so every linear constraint
  // a . (Lx, Ly, Lz) >= 0 reverses when divided by Lz: wedges and attached
  // half-planes alike.
  const L = { x: 6, y: -8, z: -5 };
  const marks = scene(L);
  const r = analyzeShadows(marks, { x: 600, y: 400 });
  assert.equal(r.consistent, true);
  assert.equal(r.front.length, 0);
  assert.ok(inAny(r.behindAll, proj(L)), 'projected light lies in the behind region');
});

test('many attached shadows do not double the work with each one', () => {
  const L = { x: 900, y: -400 };
  const marks = [];
  for (let i = 0; i < 24; i++) {
    const p = { x: 100 + i * 50, y: 600 + (i % 3) * 40 };
    const a = Math.atan2(L.y - p.y, L.x - p.x) + ((i % 2 ? 50 : -50) * Math.PI) / 180;
    marks.push({ type: 'attached', p, n: { x: p.x + Math.cos(a) * 20, y: p.y + Math.sin(a) * 20 }, deg: 5 });
  }
  const t0 = Date.now();
  const r = analyzeShadows(marks, { x: 600, y: 400 });
  assert.equal(r.consistent, true);
  // 2^24 overlapping pieces before; now a handful of disjoint ones.
  assert.ok(r.frontAll.length < 200, `${r.frontAll.length} pieces`);
  assert.ok(Date.now() - t0 < 2000);
});

test('the disjoint pieces cover exactly the points that satisfy every mark', () => {
  // Small fixed pseudo-random scenes; compare membership point by point.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const ok = (marks, q, flip) => marks.every((k) => {
    if (k.type === 'attached') {
      return attachedHalfPlanes(k, flip).some((h) => h.nx * q.x + h.ny * q.y <= h.c);
    }
    return wedgeHalfPlanes(k.s, k.o, k.deg, flip).every((h) => h.nx * q.x + h.ny * q.y <= h.c);
  });
  for (let trial = 0; trial < 12; trial++) {
    const marks = [];
    for (let i = 0; i < 5; i++) {
      const p = { x: rnd() * 1200, y: rnd() * 800 };
      const a = rnd() * Math.PI * 2;
      marks.push({ type: 'attached', p, n: { x: p.x + Math.cos(a) * 30, y: p.y + Math.sin(a) * 30 }, deg: 3 + rnd() * 20 });
    }
    const s = { x: rnd() * 1200, y: rnd() * 800 };
    marks.push({ s, o: { x: s.x + rnd() * 200 - 100, y: s.y + rnd() * 200 - 100 }, deg: 30 });
    for (const flip of [false, true]) {
      const pieces = feasibleRegions(marks, flip, { x: 600, y: 400 });
      for (let n = 0; n < 60; n++) {
        const q = { x: rnd() * 6000 - 2400, y: rnd() * 6000 - 2600 };
        assert.equal(inAny(pieces, q), ok(marks, q, flip), `trial ${trial} flip ${flip} at ${q.x},${q.y}`);
      }
    }
  }
});

test('clipping an edge nearly parallel to the line keeps new corners on the edge', () => {
  // Bottom edge from (-1e7, 0) to (1e7, 0). The line sits a hair above it:
  // the left corner is inside only by the tolerance, the right one outside.
  const poly = [{ x: -1e7, y: 0 }, { x: 1e7, y: 0 }, { x: 1e7, y: 1e7 }, { x: -1e7, y: 1e7 }];
  // Keep y >= ... with nx*x + ny*y <= c, a nearly horizontal boundary.
  const h = { nx: 1e-16, ny: -1, c: -1.5e-9 };
  const out = clipPolygon(poly, h);
  for (const p of out) {
    assert.ok(p.x >= -1e7 - 1e-6 && p.x <= 1e7 + 1e-6, `corner ${p.x} stays on the polygon`);
  }
});

test('area of a degenerate sliver far from the origin reads as empty', () => {
  // Three points on one line, 1e7 px out; the true area is about 1e-9 px^2.
  const T = [
    { x: 9700616.9, y: -9299661.7 },
    { x: 9701185.9, y: -9299551.7 },
    { x: 9700618.607, y: -9299661.37 },
  ];
  assert.ok(polygonArea(T) < 1e-3, `area ${polygonArea(T)}`);
  assert.equal(polygonArea(bigBox()), 4e14);
});
