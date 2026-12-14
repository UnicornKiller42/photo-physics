// Seeded property tests for the three geometry modules: synthetic consistent
// scenes pass, verdicts are sound and do not depend on rotation or scale, and
// non-finite or zero-length input never decides a verdict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeShadows } from '../src/solver.js';
import { analyzeGroup, analyzeHorizon } from '../src/perspective.js';
import { groupByVanishingPoint } from '../src/vanish.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Rotate by th about c, scale by k, then shift.
const similar = (c, th, k, tx, ty) => (p) => ({
  x: c.x + (Math.cos(th) * (p.x - c.x) - Math.sin(th) * (p.y - c.y)) * k + tx,
  y: c.y + (Math.sin(th) * (p.x - c.x) + Math.cos(th) * (p.y - c.y)) * k + ty,
});

// ---- shadows ---------------------------------------------------------------

const W = 1200, H = 800, C = { x: 600, y: 400 };

// Cast shadows of one projected light L: s, o and L on one line. In front,
// o lies between s and L; behind the camera, s lies between L and o.
function shadowScene(r) {
  const far = r() < 0.3 ? 1e5 : 3000;
  const L = { x: (r() - 0.5) * far, y: (r() - 0.5) * far };
  const behind = r() < 0.3;
  const marks = [];
  const n = 3 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const o = { x: r() * W, y: r() * H };
    const k = behind ? 0.2 + 0.6 * r() : 1.05 + r();
    let s = { x: L.x + (o.x - L.x) * k, y: L.y + (o.y - L.y) * k };
    const d = Math.hypot(s.x - o.x, s.y - o.y);
    if (d > 400) { const f = (30 + r() * 300) / d; s = { x: o.x + (s.x - o.x) * f, y: o.y + (s.y - o.y) * f }; }
    marks.push({ s, o, deg: 1 + r() * 3 });
  }
  return { marks, behind };
}

test('shadows of one light, in front or behind the camera, always agree', () => {
  const r = rng(1);
  for (let it = 0; it < 150; it++) {
    const { marks, behind } = shadowScene(r);
    const a = analyzeShadows(marks, C);
    assert.equal(a.consistent, true, `scene ${it}`);
    // A light behind the camera is found behind, not by accident in front.
    if (behind) assert.ok(a.behind.length > 0, `scene ${it} behind`);
    else assert.ok(a.front.length > 0, `scene ${it} front`);
  }
});

test('shadow verdicts do not change when every mark is rotated, scaled and moved', () => {
  const r = rng(2);
  for (let it = 0; it < 150; it++) {
    // Half consistent scenes, half random marks (mostly inconsistent).
    let marks;
    if (it % 2) marks = shadowScene(r).marks;
    else {
      marks = [];
      for (let i = 0; i < 4; i++) {
        const o = { x: r() * W, y: r() * H }, a = r() * 2 * Math.PI, l = 20 + r() * 300;
        marks.push({ o, s: { x: o.x + Math.cos(a) * l, y: o.y + Math.sin(a) * l }, deg: 0.5 + r() * 5 });
      }
    }
    const T = similar(C, r() * 2 * Math.PI, 0.3 + r() * 3, (r() - 0.5) * 500, (r() - 0.5) * 500);
    const moved = marks.map((k) => ({ ...k, s: T(k.s), o: T(k.o) }));
    assert.equal(analyzeShadows(moved, T(C)).consistent, analyzeShadows(marks, C).consistent, `scene ${it}`);
  }
});

test('a reported light region lies in every wedge, and a conflict set truly conflicts', () => {
  const r = rng(7);
  const inWedge = (k, P, flip) => {
    let dx = k.o.x - k.s.x, dy = k.o.y - k.s.y;
    if (flip) { dx = -dx; dy = -dy; }
    const ux = P.x - k.s.x, uy = P.y - k.s.y;
    const a = Math.abs(Math.atan2(dx * uy - dy * ux, dx * ux + dy * uy)) * 180 / Math.PI;
    return a <= Math.min(60, Math.max(0.5, k.deg)) + 1e-6;
  };
  const mid = (pg) => ({ x: pg.reduce((a, p) => a + p.x, 0) / pg.length, y: pg.reduce((a, p) => a + p.y, 0) / pg.length });
  let conflicts = 0;
  for (let it = 0; it < 150; it++) {
    const marks = [];
    const n = 3 + Math.floor(r() * 4);
    for (let i = 0; i < n; i++) {
      const o = { x: r() * W, y: r() * H }, a = r() * 2 * Math.PI, l = 20 + r() * 300;
      marks.push({ o, s: { x: o.x + Math.cos(a) * l, y: o.y + Math.sin(a) * l }, deg: 0.5 + r() * 8 });
    }
    const res = analyzeShadows(marks, C);
    for (const [pg, flip] of [[res.front, false], [res.behind, true]]) {
      if (pg.length) assert.ok(marks.every((k) => inWedge(k, mid(pg), flip)), `scene ${it} ${flip ? 'behind' : 'front'}`);
    }
    if (!res.consistent) {
      conflicts++;
      assert.equal(analyzeShadows(res.conflict.map((i) => marks[i]), C).consistent, false, `scene ${it} conflict`);
      for (const o of res.outliers) assert.equal(analyzeShadows(marks.filter((_, j) => j !== o), C).consistent, true, `scene ${it} outlier ${o}`);
    }
  }
  assert.ok(conflicts > 50, 'the random marks should mostly conflict');
});

test('a shadow mark with a non-finite point is left out, not a conflict', () => {
  const good = [
    { s: { x: 100, y: 500 }, o: { x: 150, y: 400 }, deg: 2 },
    { s: { x: 700, y: 500 }, o: { x: 650, y: 400 }, deg: 2 },
    { s: { x: 400, y: 600 }, o: { x: 400, y: 450 }, deg: 2 },
  ];
  assert.equal(analyzeShadows(good, C).consistent, true);
  for (const bad of [Infinity, -Infinity, NaN]) {
    const marks = [...good, { s: { x: 0, y: 0 }, o: { x: bad, y: 10 }, deg: 2 }];
    const a = analyzeShadows(marks, C);
    assert.equal(a.consistent, true, String(bad));
    assert.deepEqual(a.dead, [3], String(bad));
  }
  const att = analyzeShadows([...good, { type: 'attached', p: { x: 1, y: 1 }, n: { x: Infinity, y: 1 }, deg: 5 }], C);
  assert.equal(att.consistent, true);
  assert.deepEqual(att.dead, [3]);
});

// ---- lines -----------------------------------------------------------------

const ang = (sg, vp) => {
  const dx = sg.b.x - sg.a.x, dy = sg.b.y - sg.a.y;
  const ux = vp.infinite ? vp.dx : vp.x - (sg.a.x + sg.b.x) / 2;
  const uy = vp.infinite ? vp.dy : vp.y - (sg.a.y + sg.b.y) / 2;
  const d = Math.hypot(dx, dy) * Math.hypot(ux, uy);
  return d < 1e-12 ? 0 : Math.acos(Math.min(1, Math.abs(dx * ux + dy * uy) / d)) * 180 / Math.PI;
};

// Lines ending short of one vanishing point (in the image, far off, or at
// infinity), each turned by up to 0.4 of its 1 degree tolerance.
function lineScene(r, S = 1000) {
  const kind = r();
  let V;
  if (kind < 0.2) V = { inf: true, a: r() * Math.PI };
  else {
    const R = kind < 0.5 ? 0.3 * S : kind < 0.8 ? 3 * S : 1e3 * S;
    const a = r() * 2 * Math.PI, d = R * r();
    V = { x: S / 2 + Math.cos(a) * d, y: S / 2 + Math.sin(a) * d };
  }
  const segs = [];
  const n = 3 + Math.floor(r() * 5);
  while (segs.length < n) {
    const p = { x: r() * S, y: r() * S };
    let dx, dy;
    if (V.inf) { dx = Math.cos(V.a); dy = Math.sin(V.a); } else {
      dx = V.x - p.x; dy = V.y - p.y;
      const l = Math.hypot(dx, dy);
      if (l < 1) continue;
      dx /= l; dy /= l;
    }
    const j = (r() - 0.5) * 0.8 * Math.PI / 180;
    [dx, dy] = [dx * Math.cos(j) - dy * Math.sin(j), dx * Math.sin(j) + dy * Math.cos(j)];
    const L = 40 + r() * 300;
    segs.push({ a: { x: p.x - dx * L, y: p.y - dy * L }, b: p, deg: 1 });
  }
  return segs;
}

test('lines aimed at one vanishing point pass, wherever the point is', () => {
  const r = rng(3);
  for (let it = 0; it < 150; it++) {
    const g = analyzeGroup(lineScene(r), 1000, 1000);
    assert.notEqual(g.status, 'bad', `scene ${it}`);
  }
});

test('line verdicts do not change when the photo is rotated or scaled', () => {
  const r = rng(4);
  for (let it = 0; it < 120; it++) {
    // Half from one point, half random directions.
    let segs = lineScene(r);
    if (it % 2) {
      segs = segs.map((sg) => {
        const a = r() * Math.PI, L = 40 + r() * 300;
        return { ...sg, a: { x: sg.b.x - Math.cos(a) * L, y: sg.b.y - Math.sin(a) * L } };
      });
    }
    const k = 0.3 + r() * 3;
    // A square photo turned about its centre and scaled stays a square photo.
    const T = similar({ x: 500, y: 500 }, r() * 2 * Math.PI, k, 500 * k - 500, 500 * k - 500);
    const moved = segs.map((sg) => ({ ...sg, a: T(sg.a), b: T(sg.b) }));
    assert.equal(analyzeGroup(moved, 1000 * k, 1000 * k).status, analyzeGroup(segs, 1000, 1000).status, `scene ${it}`);
  }
});

test('a passing group really meets at its point; a failing one has no such point', () => {
  const r = rng(5);
  const X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // The best point is a vertex of the feasible region: try every crossing of
  // two tolerance-boundary lines, shrunk a hair so a hit is a clear one.
  const fits = (segs) => {
    const bl = [];
    for (const s of segs) {
      const mx = (s.a.x + s.b.x) / 2, my = (s.a.y + s.b.y) / 2, a = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x);
      for (const t of [-1, 1]) {
        const b = a + t * (s.deg - 0.01) * Math.PI / 180;
        bl.push(X([mx, my, 1], [mx + Math.cos(b), my + Math.sin(b), 1]));
      }
    }
    for (let i = 0; i < bl.length; i++) {
      for (let j = i + 1; j < bl.length; j++) {
        const v = X(bl[i], bl[j]);
        const vp = Math.abs(v[2]) < 1e-12 * Math.hypot(...v) ? { infinite: true, dx: v[0], dy: v[1] } : { x: v[0] / v[2], y: v[1] / v[2] };
        if (segs.every((s) => ang(s, vp) <= s.deg)) return true;
      }
    }
    return false;
  };
  let bad = 0;
  for (let it = 0; it < 200; it++) {
    const V = r() < 0.5 ? { x: (r() - 0.5) * 8000 + 600, y: (r() - 0.5) * 8000 + 450 } : { x: r() * 1200, y: r() * 900 };
    const segs = [];
    const n = 3 + Math.floor(r() * 5);
    for (let i = 0; i < n; i++) {
      const p = { x: r() * 1200, y: r() * 900 };
      const a = Math.atan2(V.y - p.y, V.x - p.x) + (r() - 0.5) * 4 * Math.PI / 180;
      const L = 10 + r() * 300;
      segs.push({ a: p, b: { x: p.x - Math.cos(a) * L, y: p.y - Math.sin(a) * L }, deg: 0.5 + r() * 2 });
    }
    const g = analyzeGroup(segs, 1200, 900);
    if (g.status === 'ok') assert.ok(segs.every((s) => ang(s, g.vp) <= s.deg + 1e-6), `scene ${it} ok`);
    if (g.status === 'bad') { bad++; assert.equal(fits(segs), false, `scene ${it} bad`); }
  }
  assert.ok(bad > 30, 'the jittered lines should often miss');
});

test('a non-finite line or tolerance cannot turn a failing group into a pass', () => {
  const miss = [
    { a: { x: 0, y: 0 }, b: { x: 100, y: 0 } },
    { a: { x: 0, y: 100 }, b: { x: 100, y: 150 } },
    { a: { x: 0, y: 300 }, b: { x: 100, y: 200 } },
    { a: { x: 500, y: 0 }, b: { x: 520, y: 300 } },
  ];
  assert.equal(analyzeGroup(miss, 1000, 1000).status, 'bad');
  for (const v of [NaN, Infinity, -Infinity]) {
    const g = analyzeGroup([...miss, { a: { x: v, y: 0 }, b: { x: 1, y: 1 } }], 1000, 1000);
    assert.equal(g.status, 'bad', String(v));
    assert.ok(g.errors.every(Number.isFinite), String(v));
    assert.ok(!g.bad.includes(4) && !g.outliers.includes(4), String(v));
    assert.equal(analyzeGroup([...miss, { a: { x: v, y: 0 }, b: { x: 1, y: 1 } }], 1000, 1000, { oriented: true }).status, 'bad', `${v} oriented`);
  }
  // Three lines through one point plus a broken one: still a pass.
  const meet = [0, 1, 2].map((i) => ({ a: { x: 100 + 300 * i, y: 900 }, b: { x: 500 + (100 + 300 * i - 500) * 0.5, y: 500 } }));
  assert.equal(analyzeGroup(meet, 1000, 1000).status, 'ok');
  assert.equal(analyzeGroup([...meet, { a: { x: NaN, y: 0 }, b: { x: 1, y: 1 } }], 1000, 1000).status, 'ok');
  // Two real lines and a broken one: too few to test.
  assert.equal(analyzeGroup([miss[0], miss[1], { a: { x: NaN, y: 0 }, b: { x: 1, y: 1 } }], 1000, 1000).status, 'need-more');
  assert.equal(analyzeGroup(miss.map((s) => ({ ...s, deg: NaN })), 1000, 1000).status, 'bad');
});

// ---- horizon ---------------------------------------------------------------

test('vanishing points on one plane through the camera pass, turned any way', () => {
  const r = rng(6);
  const X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const U = (v) => { const n = Math.hypot(...v); return v.map((c) => c / n); };
  for (let it = 0; it < 150; it++) {
    const n = U([r() - 0.5, r() - 0.5, (r() - 0.5) * 0.5]);
    const e1 = U(X(n, [0.3, 0.2, 1])), e2 = X(n, e1);
    const vs = [];
    const cnt = 3 + Math.floor(r() * 4);
    for (let i = 0; i < cnt; i++) {
      const a = r() * Math.PI, j = (r() - 0.5) * Math.PI / 180;
      const v = U(e1.map((c, q) => (Math.cos(a) * c + Math.sin(a) * e2[q]) * Math.cos(j) + n[q] * Math.sin(j)));
      const sc = (r() < 0.5 ? -1 : 1) * (0.1 + r() * 5); // sign and scale of a homogeneous point mean nothing
      vs.push(v.map((c) => c * sc));
    }
    const h = analyzeHorizon(vs, 1000, 1000);
    assert.notEqual(h.status, 'bad', `scene ${it}`);
    const th = r() * 2 * Math.PI;
    const turned = vs.map((v) => [Math.cos(th) * v[0] - Math.sin(th) * v[1], Math.sin(th) * v[0] + Math.cos(th) * v[1], v[2]]);
    assert.equal(analyzeHorizon(turned, 1000, 1000).status, h.status, `scene ${it} turned`);
  }
});

// ---- detected segments -----------------------------------------------------

test('a detected segment with both ends on one spot joins no group, whatever its length says', () => {
  // Six edges towards (500, -2000), long enough to form a group.
  const segs = [];
  for (let i = 0; i < 6; i++) {
    const a = { x: 100 + 160 * i, y: 900 };
    const t = 0.35;
    const b = { x: a.x + (500 - a.x) * t, y: a.y + (-2000 - a.y) * t };
    segs.push({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y) });
  }
  const stale = { a: { x: 700, y: 300 }, b: { x: 700, y: 300 }, length: 400 };
  const groups = groupByVanishingPoint([...segs, stale], 1000, 1000);
  assert.ok(groups.length >= 1);
  for (const g of groups) assert.ok(!g.segments.some((s) => s.a.x === 700 && s.a.y === 300 && s.b.x === 700), 'stale segment grouped');
  assert.ok(groups.unassigned.some((s) => s.length === 400 && s.a.x === 700));
});
