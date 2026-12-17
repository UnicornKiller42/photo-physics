// Degenerate and edge-case input for the geometry modules: marks whose two
// ends coincide, nearly coincident vanishing points, sub-pixel snapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGroup, normalizer, vanishingPointH } from '../src/perspective.js';
import { autoHorizon } from '../src/vanish.js';
import { snapToEdge } from '../src/snap.js';
import { analyzeShadows } from '../src/solver.js';

const seg = (ax, ay, bx, by) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
const rev = (s) => ({ ...s, a: s.b, b: s.a });

test('a zero-length line does not count as a third line that agrees', () => {
  // Two real lines always meet at one point; a mark whose ends were dragged
  // onto each other must not turn that into a passed test.
  const r = analyzeGroup([seg(10, 10, 100, 20), seg(10, 50, 100, 70), seg(30, 30, 30, 30)], 200, 200);
  assert.equal(r.status, 'need-more');
});

test('one real line and a zero-length one give no vanishing point', () => {
  // Otherwise an arbitrary point on the real line would feed the horizon.
  const r = analyzeGroup([seg(10, 10, 100, 20), seg(30, 30, 30, 30)], 200, 200);
  assert.equal(r.status, 'need-more');
  assert.equal(r.vph, null);
  assert.equal(r.vp, null);
});

test('three real lines and a zero-length one are judged on the real ones', () => {
  const lines = [seg(0, 0, 100, 10), seg(0, 50, 100, 55), seg(0, 100, 100, 90), seg(40, 40, 40, 40)];
  const r = analyzeGroup(lines, 400, 300);
  assert.equal(r.status, 'bad');
  // With only three real lines, dropping any one leaves two that always
  // agree, so no line can be singled out as the odd one.
  assert.deepEqual(r.outliers, []);
  assert.ok(r.vph.every(Number.isFinite));
  assert.equal(r.errors.length, 4);
  assert.ok(r.errors.every(Number.isFinite));
});

test('perspective result does not depend on the direction lines are drawn in', () => {
  const lines = [seg(0, 0, 100, 10), seg(0, 50, 100, 52), seg(0, 100, 100, 95), seg(0, 150, 100, 140)];
  const a = analyzeGroup(lines, 400, 300);
  const b = analyzeGroup(lines.map(rev), 400, 300);
  assert.equal(a.status, b.status);
  assert.deepEqual(a.bad, b.bad);
  a.errors.forEach((e, i) => assert.ok(Math.abs(e - b.errors[i]) < 1e-9));
});

test('shadow check ignores a match whose two points coincide, without NaN', () => {
  const k = [
    { s: { x: 100, y: 300 }, o: { x: 120, y: 200 }, deg: 3 },
    { s: { x: 300, y: 300 }, o: { x: 280, y: 200 }, deg: 3 },
    { s: { x: 200, y: 200 }, o: { x: 200, y: 200 }, deg: 3 },
  ];
  const r = analyzeShadows(k, { x: 200, y: 200 });
  assert.equal(r.consistent, true);
  for (const p of r.front) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
});

test('snapping lands on the edge itself when the edge runs through the click', () => {
  // Step edge between columns 19 and 20; Sobel responds equally on both, so
  // the snap goes to the boundary x = 20 from either side, not to the centre
  // of the clicked pixel (which skewed lines by 0.5 px per end).
  const w = 40, h = 40;
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = x < 20 ? 20 : 220;
  assert.deepEqual(snapToEdge(g, w, h, { x: 19.6, y: 20.7 }), { x: 20, y: 20.5 });
  // Mirror case: a click just right of the edge lands on the same boundary.
  assert.deepEqual(snapToEdge(g, w, h, { x: 20.4, y: 20.2 }), { x: 20, y: 20.5 });
});

test('automatic horizon is exact when level vanishing points lie close together', () => {
  // Vanishing points far to the right, all on the horizon y = 0.1 (normalized),
  // within a few degrees of each other as seen from the camera.
  const W = 1000, H = 1000;
  const N = normalizer(W, H);
  const make = (vp, vertical, n = 8) => {
    const segments = [];
    for (let i = 0; i < n; i++) {
      const m = { x: 100 + 97 * i, y: 150 + 83 * ((i * 3) % n) };
      const t = Math.atan2(vp.y - m.y, vp.x - m.x);
      const d = { x: 40 * Math.cos(t), y: 40 * Math.sin(t) };
      segments.push({ a: { x: m.x - d.x, y: m.y - d.y }, b: { x: m.x + d.x, y: m.y + d.y }, length: 80 });
    }
    const vph = vanishingPointH(segments, N);
    return { segments, vph, vp: N.from(vph), vertical, support: n * 80 };
  };
  const toPx = (x, y) => ({ x: x * N.s + N.cx, y: y * N.s + N.cy });
  const groups = [
    make(toPx(0, 1e6), true),
    make(toPx(3, 0.1), false),
    make(toPx(5, 0.1), false),
    make(toPx(9, 0.1), false),
  ];
  const r = autoHorizon(groups, W, H, { regions: false });
  const t = [0, 1, -0.1];
  const tn = Math.hypot(...t);
  const ln = Math.hypot(...r.line);
  const c = Math.abs(r.line.reduce((a, v, i) => a + v * t[i], 0)) / (ln * tn);
  const deg = (Math.acos(Math.min(1, c)) * 180) / Math.PI;
  assert.ok(deg < 0.5, `horizon off by ${deg.toFixed(2)} degrees`);
});
