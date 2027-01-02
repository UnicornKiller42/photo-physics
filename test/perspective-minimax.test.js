// A group is only called "do not meet at one point" when no point fits every
// line within its tolerance. The least-squares point is biased (it minimizes
// distances, not angles) and used to fail about 1 in 70 honest groups.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGroup, angleToVP } from '../src/perspective.js';

const W = 1600;
const H = 1000;

function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// n segments in the image, each turned about its midpoint by up to `jitter`
// degrees from pointing exactly at vp ({x, y} or {infinite, dx, dy}).
function honest(rnd, vp, n, jitter = 0.8) {
  const segs = [];
  while (segs.length < n) {
    const m = { x: rnd() * W, y: rnd() * H };
    const dx = vp.infinite ? vp.dx : vp.x - m.x;
    const dy = vp.infinite ? vp.dy : vp.y - m.y;
    if (!vp.infinite && Math.hypot(dx, dy) < 150) continue;
    const ang = Math.atan2(dy, dx) + ((rnd() * 2 - 1) * jitter * Math.PI) / 180;
    const half = (40 + rnd() * 300) / 2;
    const c = Math.cos(ang) * half;
    const s = Math.sin(ang) * half;
    segs.push({ a: { x: m.x - c, y: m.y - s }, b: { x: m.x + c, y: m.y + s } });
  }
  return segs;
}

function randomVP(rnd) {
  const r = rnd();
  if (r < 0.15) {
    const t = rnd() * Math.PI;
    return { infinite: true, dx: Math.cos(t), dy: Math.sin(t) };
  }
  if (r < 0.3) return { x: W / 2 + (rnd() - 0.5) * 1e5, y: H / 2 + (rnd() - 0.5) * 1e5 };
  return { x: (rnd() - 0.5) * 6 * W, y: (rnd() - 0.5) * 6 * H };
}

test('honest groups (every line within 0.8 degrees) are never called bad', () => {
  const rnd = rng(20261210);
  let rescued = 0;
  for (let t = 0; t < 400; t++) {
    const g = honest(rnd, randomVP(rnd), 3 + (t % 10));
    const r = analyzeGroup(g, W, H);
    // Two of three lines a few pixels apart are one edge: too few to test.
    if (r.why === 'same-line' && g.length === 3) continue;
    assert.equal(r.status, 'ok', `group ${t}: lines ${r.bad} off by ${r.errors.map((e) => e.toFixed(2))}`);
    assert.deepEqual(r.bad, []);
    // The reported point really fits every line, and the errors are its own.
    r.errors.forEach((e, i) => {
      assert.ok(e <= 1, `group ${t} line ${i}: ${e}`);
      assert.ok(Math.abs(e - angleToVP(g[i], r.vp)) < 1e-9);
    });
    if (r.minimax) rescued++;
  }
  // Some of these the least-squares point alone would have called bad.
  assert.ok(rescued >= 2, `only ${rescued} groups needed the minimax point`);
});

test('a line clearly from another perspective is still flagged and named', () => {
  const rnd = rng(7);
  for (let t = 0; t < 20; t++) {
    const vp = { x: (rnd() - 0.5) * 4 * W, y: (rnd() - 0.5) * 4 * H };
    const g = honest(rnd, vp, 4 + (t % 6), 0.5);
    // A foreign edge, turned 8 degrees from pointing at the common point.
    const m = { x: W * (0.3 + 0.4 * rnd()), y: H * (0.3 + 0.4 * rnd()) };
    const ang = Math.atan2(vp.y - m.y, vp.x - m.x) + (8 * Math.PI) / 180;
    const c = Math.cos(ang) * 150;
    const s = Math.sin(ang) * 150;
    const odd = Math.floor(rnd() * (g.length + 1));
    g.splice(odd, 0, { a: { x: m.x - c, y: m.y - s }, b: { x: m.x + c, y: m.y + s } });
    const r = analyzeGroup(g, W, H);
    assert.equal(r.status, 'bad', `case ${t}`);
    assert.equal(r.outliers[0], odd, `case ${t}`);
    assert.deepEqual(r.bad, [odd], `case ${t}`);
  }
});

test('parallel lines still meet at a point at infinity', () => {
  const rnd = rng(99);
  // Exactly parallel: least squares already fits.
  const exact = honest(rnd, { infinite: true, dx: 1, dy: 0.2 }, 5, 0);
  const r = analyzeGroup(exact, W, H);
  assert.equal(r.status, 'ok');
  assert.equal(r.vp.infinite, true);
  // Nearly parallel, each within 0.8 degrees: always ok, the point lands at
  // or far beyond the image, along the lines.
  for (let t = 0; t < 100; t++) {
    const g = honest(rnd, { infinite: true, dx: 1, dy: 0.2 }, 3 + (t % 8));
    const q = analyzeGroup(g, W, H);
    if (q.why === 'same-line' && g.length === 3) continue;
    assert.equal(q.status, 'ok', `case ${t}`);
    if (!q.vp.infinite) assert.ok(Math.hypot(q.vp.x - W / 2, q.vp.y - H / 2) > 5 * W, `case ${t}`);
  }
});

test('the minimax search stays fast with 20 lines', () => {
  const rnd = rng(3);
  const vp = { x: 2.5 * W, y: -0.4 * H };
  const g = honest(rnd, vp, 19, 0.8);
  g.push({ a: { x: 100, y: 100 }, b: { x: 400, y: 900 } }); // no point fits all
  // One tangent per line and region tried. Starts with the same sides are
  // tried once; trying them all took 66,000 of these, not 1,000.
  const { tan } = Math;
  let tangents = 0;
  let r;
  Math.tan = (x) => { tangents++; return tan(x); };
  try { r = analyzeGroup(g, W, H); } finally { Math.tan = tan; }
  assert.equal(r.status, 'bad');
  assert.equal(r.outliers[0], 19);
  assert.ok(tangents > 0 && tangents < 10000, `${tangents} tangents`);
  // The quickest of five, so one busy moment doesn't count.
  const ms = Math.min(...Array.from({ length: 5 }, () => {
    const t0 = performance.now();
    analyzeGroup(g, W, H);
    return performance.now() - t0;
  }));
  assert.ok(ms < 250, `took ${ms.toFixed(1)} ms`);
});
