// The slow single steps of the line analysis are split for runAuto: fitK1's
// misfit table and bootstrap, horizonSteps' per-group bootstraps and tests,
// and the windows within a row of the local check. Each generator must hand
// back control often and end with the same result as its sync function.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitK1, fitK1Steps, linkChains, linkChainSteps } from '../src/lens.js';
import { detectSegments, segmentSteps } from '../src/segments.js';
import { groupByVanishingPoint, autoHorizon, horizonSteps } from '../src/vanish.js';

function drive(steps) {
  let n = 0, r;
  while (!(r = steps.next()).done) n++;
  return { n, value: r.value };
}

// Straight scene lines through a centred division-model lens, as point chains.
function bentChains(k, w, h, n = 60) {
  const lines = [];
  for (const fy of [0.12, 0.25, 0.75, 0.88]) lines.push([0.08 * w, fy * h, 0.92 * w, fy * h]);
  for (const fx of [0.1, 0.22, 0.78, 0.9]) lines.push([fx * w, 0.08 * h, fx * w, 0.92 * h]);
  const cx = w / 2, cy = h / 2, R = Math.hypot(w, h) / 2;
  return lines.map(([ax, ay, bx, by]) => {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const px = ax + ((bx - ax) * i) / n, py = ay + ((by - ay) * i) / n;
      const x = (px - cx) / R, y = (py - cy) / R, ru = Math.hypot(x, y);
      const rd = (2 * ru) / (1 + Math.sqrt(1 - 4 * k * ru * ru));
      pts.push({ x: cx + (x / ru) * rd * R, y: cy + (y / ru) * rd * R });
    }
    return pts;
  });
}

test('fitK1Steps yields within the table and the bootstrap and matches fitK1', () => {
  for (const k of [-0.2, 0, 0.1]) {
    const chains = bentChains(k, 1200, 800);
    const { n, value } = drive(fitK1Steps(chains, 1200, 800));
    // 8 chains (2 table steps) and 40 bootstrap rounds (10 steps).
    assert.ok(n >= 12, `only ${n} steps`);
    assert.deepEqual(value, fitK1(chains, 1200, 800));
  }
});

// Paving towards two points on a horizon, upright posts, and a crate drawn
// with another camera (as in regions.test.js), so the local check runs.
const W = 1600, H = 1000, HORIZON = 430;
const lerp = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
function intersect(p1, p2, p3, p4) {
  const d = (p1.x - p2.x) * (p3.y - p4.y) - (p1.y - p2.y) * (p3.x - p4.x);
  const a = p1.x * p2.y - p1.y * p2.x, b = p3.x * p4.y - p3.y * p4.x;
  return { x: (a * (p3.x - p4.x) - (p1.x - p2.x) * b) / d, y: (a * (p3.y - p4.y) - (p1.y - p2.y) * b) / d };
}
function scene(crateR = { x: 2400, y: 200 }, crateL = { x: -1500, y: 260 }) {
  let s = 11;
  const j = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 1.2;
  const segs = [];
  const add = (a, b) => {
    const p = { x: a.x + j(), y: a.y + j() }, q = { x: b.x + j(), y: b.y + j() };
    segs.push({ a: p, b: q, length: Math.hypot(q.x - p.x, q.y - p.y) });
  };
  const atY = (vp, p, y) => lerp(vp, p, (y - vp.y) / (p.y - vp.y));
  for (const vp of [{ x: -1400, y: HORIZON }, { x: 3000, y: HORIZON }]) {
    for (let x = -2400; x <= 4000; x += 230) {
      const top = atY(vp, { x, y: H }, 560), bottom = { x, y: H };
      const clip = (t) => Math.max(0.05, Math.min(0.97, t));
      const tx = (xx) => (xx - top.x) / (bottom.x - top.x);
      let t0 = 0.05, t1 = 0.97;
      if (bottom.x !== top.x) {
        const [u, v] = [tx(20), tx(W - 20)].sort((p, q) => p - q);
        t0 = clip(Math.max(t0, u)); t1 = clip(Math.min(t1, v));
      }
      const a = lerp(top, bottom, t0), b = lerp(top, bottom, t1);
      if (t1 > t0 && Math.hypot(b.x - a.x, b.y - a.y) > 100) add(a, b);
    }
  }
  for (const x of [880, 1000, 1120, 1380, 1500]) add(atY({ x: 1250, y: HORIZON }, { x, y: H }, 600), { x, y: H - 10 });
  for (const p of [[330, 760, 300], [560, 640, 190], [860, 860, 360], [1180, 700, 230], [1420, 820, 280]]) {
    add({ x: p[0] - 12, y: p[1] }, { x: p[0] - 12, y: p[1] - p[2] });
    add({ x: p[0] + 12, y: p[1] }, { x: p[0] + 12, y: p[1] - p[2] });
  }
  const F0 = { x: 560, y: 930 }, R = lerp(F0, crateR, 0.1), Lc = lerp(F0, crateL, 0.09);
  const T0 = { x: F0.x, y: F0.y - 110 };
  const Rt = intersect(T0, crateR, R, { x: R.x, y: R.y - 100 });
  const Lt = intersect(T0, crateL, Lc, { x: Lc.x, y: Lc.y - 100 });
  const Back = intersect(Rt, crateL, Lt, crateR);
  add(F0, R); add(T0, Rt); add(Lt, Back);
  add(F0, Lc); add(T0, Lt); add(Rt, Back);
  for (const t of [0.25, 0.5, 0.75]) { add(lerp(Lc, Lt, t), lerp(F0, T0, t)); add(lerp(F0, T0, t), lerp(R, Rt, t)); }
  add(F0, T0); add(R, Rt); add(Lc, Lt);
  return segs;
}

test('horizonSteps yields between groups and between windows and matches autoHorizon', () => {
  const groups = groupByVanishingPoint(scene(), W, H);
  const { n, value } = drive(horizonSteps(groups, W, H));
  const sync = autoHorizon(groups, W, H);
  assert.equal(sync.regions.length, 1, 'the local check runs and finds the crate');
  // The window grid alone is 15 x 9 here; yielding only after each row of
  // windows gave 24 steps.
  assert.ok(n > 100, `only ${n} steps`);
  assert.deepEqual(value, sync);
});

test('linkChainSteps yields while matching ends and matches linkChains', () => {
  // Many short pieces of the bent lines, so there are thousands of ends.
  const segs = [];
  for (const pts of bentChains(-0.2, 1200, 800, 400)) {
    for (let i = 0; i + 1 < pts.length; i++) segs.push({ a: pts[i], b: pts[i + 1], length: Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) });
  }
  const { n, value } = drive(linkChainSteps(segs, 1200, 800));
  assert.ok(n >= Math.floor((2 * segs.length) / 256), `only ${n} steps for ${segs.length} segments`);
  assert.deepEqual(value, linkChains(segs, 1200, 800));
});

test('segmentSteps yields within the seed sort and matches detectSegments', () => {
  const w = 1024, h = 768, g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = (x + 2 * y) % 97 < 48 ? 60 : 190;
  const { n, value } = drive(segmentSteps(g, w, h));
  // 24 blur and 12 gradient bands; the seed sort over 786432 pixels adds 18
  // steps (6 each for the largest value, the counts and the order).
  assert.ok(n >= 24 + 12 + 18, `only ${n} steps`);
  assert.deepEqual(value, detectSegments(g, w, h));
});

test('the face check yields within an upright edge and horizonSteps matches autoHorizon', () => {
  // A crate whose one face is off the horizon (as in regions.test.js).
  const groups = groupByVanishingPoint(scene({ x: 2400, y: 0 }, { x: -1700, y: HORIZON }), W, H);
  const { n, value } = drive(horizonSteps(groups, W, H));
  const sync = autoHorizon(groups, W, H);
  assert.equal(sync.regions.length, 1);
  assert.equal(sync.regions[0].kind, 'face');
  // Yielding only before each upright edge gave 23 steps here; within it, 34.
  assert.ok(n >= 30, `only ${n} steps`);
  assert.deepEqual(value, sync);
});
