import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  eigSym3, smallestNull, normalizer, analyzeGroup, analyzeHorizon,
  angleToVP, horizonSegment,
} from '../src/perspective.js';

const W = 1600;
const H = 1000;

// A pinhole camera 1.6 m above flat ground, tilted down and turned sideways.
function camera({ f = 1100, pitch = -12, yaw = 25 } = {}) {
  const p = (pitch * Math.PI) / 180;
  const y = (yaw * Math.PI) / 180;
  const C = [0, 1.6, 0];
  // World: x right, y up, z forward. Rotate world into camera.
  const Ry = [[Math.cos(y), 0, -Math.sin(y)], [0, 1, 0], [Math.sin(y), 0, Math.cos(y)]];
  const Rx = [[1, 0, 0], [0, Math.cos(p), Math.sin(p)], [0, -Math.sin(p), Math.cos(p)]];
  const mul = (A, v) => A.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  return (X) => {
    const c = mul(Rx, mul(Ry, [X[0] - C[0], X[1] - C[1], X[2] - C[2]]));
    return { x: (f * c[0]) / c[2] + W / 2, y: (-f * c[1]) / c[2] + H / 2 };
  };
}

// Segments along a world direction d, starting at several points.
function segs(project, d, starts, len = 2) {
  return starts.map((s) => ({
    a: project(s),
    b: project([s[0] + d[0] * len, s[1] + d[1] * len, s[2] + d[2] * len]),
  }));
}

test('eigen-decomposition recovers a known smallest direction', () => {
  // Rows all orthogonal to (1, 2, 3).
  const rows = [[2, -1, 0], [3, 0, -1], [0, 3, -2], [1, 1, -1]];
  const v = smallestNull(rows);
  const n = Math.hypot(1, 2, 3);
  const dot = Math.abs(v[0] * 1 + v[1] * 2 + v[2] * 3) / n;
  assert.ok(dot > 0.999999);
  const { values } = eigSym3([[2, 0, 0], [0, 5, 0], [0, 0, 1]]);
  assert.deepEqual([...values].sort((a, b) => a - b), [1, 2, 5]);
});

test('normalizer round-trips points and directions', () => {
  const N = normalizer(W, H);
  const p = { x: 123, y: 456 };
  const q = N.from(N.to(p));
  assert.ok(Math.abs(q.x - p.x) < 1e-9 && Math.abs(q.y - p.y) < 1e-9);
  const inf = N.from([1, 1, 0]);
  assert.equal(inf.infinite, true);
});

test('parallel world lines meet at one vanishing point', () => {
  const pr = camera();
  const g = segs(pr, [1, 0, 0], [[-3, 0, 6], [-2, 0, 9], [-4, 0.8, 12], [-1, 2.5, 8]]);
  const r = analyzeGroup(g, W, H);
  assert.equal(r.status, 'ok');
  for (const e of r.errors) assert.ok(e < 0.01, `error ${e}`);
});

test('lines parallel to the image plane give a vanishing point at infinity', () => {
  // Camera looking straight ahead, lines running left to right.
  const pr = camera({ pitch: 0, yaw: 0 });
  const g = segs(pr, [1, 0, 0], [[-3, 0, 6], [-2, 1, 9], [-4, 2, 12]]);
  const r = analyzeGroup(g, W, H);
  assert.equal(r.status, 'ok');
  assert.equal(r.vp.infinite, true);
});

test('a line from another perspective is flagged and named', () => {
  const pr = camera();
  const g = segs(pr, [1, 0, 0], [[-3, 0, 6], [-2, 0, 9], [-4, 0.8, 12], [-1, 2.5, 8]]);
  // A pasted object's edge, climbing about 17 degrees where the others run
  // flat: it misses every point the others could meet at by several degrees
  // (still bad at a 5 degree tolerance), not by a fraction of one.
  g.push(...segs(pr, [1, 0.3, 0], [[0, 1, 7]]));
  const r = analyzeGroup(g, W, H);
  assert.equal(r.status, 'bad');
  assert.ok(r.bad.includes(4));
  assert.equal(r.outliers[0], 4);
  // After refitting without the odd one out, only it is marked.
  assert.deepEqual(r.bad, [4]);
  assert.equal(r.refit, true);
});

test('two lines are never enough to test', () => {
  const pr = camera();
  const r = analyzeGroup(segs(pr, [1, 0, 0], [[-3, 0, 6], [-2, 0, 9]]), W, H);
  assert.equal(r.status, 'need-more');
  assert.ok(r.vp);
});

test('ground directions share one horizon', () => {
  const pr = camera();
  const starts = [[-3, 0, 6], [-2, 0, 9], [1, 0, 12], [3, 0, 7]];
  const dirs = [[1, 0, 0], [0, 0, 1], [1, 0, 1]];
  const vphs = dirs.map((d) => analyzeGroup(segs(pr, d, starts), W, H).vph);
  const r = analyzeHorizon(vphs, W, H);
  assert.equal(r.status, 'ok');
  for (const e of r.errors) assert.ok(e < 0.01, `error ${e}`);
  assert.ok(horizonSegment(r.line, W, H));
});

test('a direction that is not flat breaks the horizon', () => {
  const pr = camera();
  const starts = [[-3, 0, 6], [-2, 0, 9], [1, 0, 12], [3, 0, 7]];
  const dirs = [[1, 0, 0], [0, 0, 1], [1, 0.35, 1]]; // last one climbs
  const vphs = dirs.map((d) => analyzeGroup(segs(pr, d, starts), W, H).vph);
  const r = analyzeHorizon(vphs, W, H);
  assert.equal(r.status, 'bad');
});

test('with four flat groups, the tilted one is named', () => {
  const pr = camera();
  const starts = [[-3, 0, 6], [-2, 0, 9], [1, 0, 12], [3, 0, 7]];
  const dirs = [[1, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0.35, -1]];
  const vphs = dirs.map((d) => analyzeGroup(segs(pr, d, starts), W, H).vph);
  const r = analyzeHorizon(vphs, W, H);
  assert.equal(r.status, 'bad');
  assert.equal(r.outliers[0], 3);
});

// The odd-one-out search used to run again inside each leave-one-out fit,
// so its cost grew factorially: 11 flat groups took 11 s, 15 froze the page.
test('the horizon check stays fast with 20 flat groups', () => {
  // Points scattered off any one line, so every nested fit is 'bad' too
  // (the worst case for the old recursion).
  const vphs = Array.from({ length: 20 }, (_, i) => [Math.cos(i * 2.4) * 2, Math.sin(i * 1.7) * 0.6, 1]);
  const t0 = performance.now();
  const r = analyzeHorizon(vphs, W, H);
  const ms = performance.now() - t0;
  assert.equal(r.status, 'bad');
  assert.ok(ms < 200, `${ms.toFixed(0)} ms`);
});

test('the faster horizon check gives the same results on small cases', () => {
  // The old recursive search, kept here as the reference.
  const old = (vphs) => {
    const r = analyzeHorizon(vphs, W, H, 1.5, { outliers: false });
    if (r.status !== 'bad' || vphs.length < 4) return { ...r, outliers: [] };
    const cand = [];
    for (let i = 0; i < vphs.length; i++) {
      const sub = old(vphs.filter((_, j) => j !== i));
      if (sub.status !== 'ok') continue;
      const v = vphs[i], n = Math.hypot(...v), [a, b, c] = sub.line;
      cand.push({ i, miss: Math.asin(Math.min(1, Math.abs(a * v[0] + b * v[1] + c * v[2]) / n / (Math.hypot(a, b, c) || 1))) });
    }
    return { ...r, outliers: cand.sort((p, q) => q.miss - p.miss).map((x) => x.i) };
  };
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  let named = 0;
  for (let t = 0; t < 60; t++) {
    const n = 3 + (t % 5); // 3 to 7 groups
    // Mostly on one horizon (y = 0.1), with one or two groups knocked off it.
    const vphs = Array.from({ length: n }, () => [rnd() * 6, 0.1 + rnd() * 0.004, 1]);
    vphs[t % n][1] += 0.3 * Math.sign(rnd() || 1);
    if (t % 3 === 0) vphs[(t + 1) % n][1] -= 0.2;
    const now = analyzeHorizon(vphs, W, H), ref = old(vphs);
    assert.equal(now.status, ref.status);
    assert.deepEqual(now.line, ref.line);
    assert.deepEqual(now.errors, ref.errors);
    assert.deepEqual(now.outliers, ref.outliers);
    if (now.outliers.length) named++;
  }
  assert.ok(named > 10, `only ${named} cases named an odd one out`);
});

test('angle to a vanishing point ignores line direction', () => {
  const sg = { a: { x: 0, y: 0 }, b: { x: 10, y: 0 } };
  assert.ok(angleToVP(sg, { x: 1000, y: 0 }) < 1e-9);
  assert.ok(angleToVP(sg, { x: -1000, y: 0 }) < 1e-9);
  assert.ok(Math.abs(angleToVP(sg, { infinite: true, dx: 0, dy: 1 }) - 90) < 1e-9);
});
