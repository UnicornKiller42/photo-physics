import { test } from 'node:test';
import assert from 'node:assert/strict';
import { undistort, distort, fitK1, measureDistortion, linkChains, horizonPath, undistortSegments, bowFraction } from '../src/lens.js';
import { detectSegments } from '../src/segments.js';
import { analyzeLines } from '../src/auto.js';

const W = 1200, H = 800;

// Straight lines of a scene (undistorted), spread over the frame: rows,
// columns and a few diagonals, none through the centre.
function sceneLines(w, h) {
  const L = [];
  for (const fy of [0.12, 0.25, 0.75, 0.88]) L.push([{ x: 0.08 * w, y: fy * h }, { x: 0.92 * w, y: fy * h }]);
  for (const fx of [0.1, 0.22, 0.78, 0.9]) L.push([{ x: fx * w, y: 0.08 * h }, { x: fx * w, y: 0.92 * h }]);
  L.push([{ x: 0.1 * w, y: 0.45 * h }, { x: 0.55 * w, y: 0.08 * h }]);
  L.push([{ x: 0.5 * w, y: 0.92 * h }, { x: 0.92 * w, y: 0.5 * h }]);
  return L;
}

// Points along each line as the lens shows them: undistorted line, then
// distort (the inverse of the division model).
function bentChains(k1, w, h, n = 60) {
  return sceneLines(w, h).map(([a, b]) => {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const p = { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n };
      // The scene line was drawn in undistorted coordinates; to keep it inside
      // the frame after distortion, treat these as undistorted points.
      pts.push(distort(p, k1, w, h));
    }
    return pts;
  });
}

// Chains split into straight pieces, as the segment detector reports a bent edge.
function piecewise(chains, piece = 6) {
  const segs = [];
  for (const pts of chains) {
    for (let i = 0; i + piece <= pts.length - 1; i += piece) {
      const a = pts[i], b = pts[i + piece];
      segs.push({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y) });
    }
  }
  return segs;
}

test('undistort and distort are inverses', () => {
  for (const k of [-0.3, -0.05, 0, 0.1]) {
    for (const p of [{ x: 10, y: 20 }, { x: 600, y: 400 }, { x: 1190, y: 15 }]) {
      const q = distort(undistort(p, k, W, H), k, W, H);
      assert.ok(Math.hypot(q.x - p.x, q.y - p.y) < 1e-6, `k=${k}`);
    }
  }
});

test('barrel distortion bows a top edge outwards, pincushion inwards', () => {
  assert.ok(bowFraction(-0.2, W, H) > 0.02);
  assert.ok(bowFraction(0.1, W, H) < -0.005);
  assert.equal(bowFraction(0, W, H), 0);
});

test('fitK1 recovers a known k1 from bent lines', () => {
  for (const k of [-0.3, -0.15, -0.05, 0.08]) {
    // The lines are bent with distort from src/lens.js, so the fit would
    // recover k in whatever model the module used. Pin it to the documented
    // one: p_u = c + (p_d - c) / (1 + k1 r_d^2), r_d in half-diagonals, so
    // a corner (r_d = 1) moves to c - c / (1 + k1), and back.
    const corner = { x: W / 2 - W / 2 / (1 + k), y: H / 2 - H / 2 / (1 + k) };
    const u = undistort({ x: 0, y: 0 }, k, W, H);
    assert.ok(Math.hypot(u.x - corner.x, u.y - corner.y) < 1e-9, `k=${k} corner to ${u.x}, ${u.y}`);
    const d = distort(corner, k, W, H);
    assert.ok(Math.hypot(d.x, d.y) < 1e-6, `k=${k} back to ${d.x}, ${d.y}`);
    const r = fitK1(bentChains(k, W, H), W, H);
    assert.ok(Math.abs(r.k1 - k) < 0.005, `k=${k} got ${r.k1}`);
    assert.equal(r.used, r.chains);
  }
});

test('straight lines give k1 close to zero', () => {
  const r = fitK1(bentChains(0, W, H), W, H);
  assert.ok(Math.abs(r.k1) < 0.003, `got ${r.k1}`);
});

test('linkChains joins the pieces of each bent edge into one chain', () => {
  const segs = piecewise(bentChains(-0.2, W, H));
  const chains = linkChains(segs, W, H);
  const long = chains.filter((c) => c.length >= 5);
  assert.equal(long.length, sceneLines(W, H).length);
});

test('measureDistortion from detector-like pieces: barrel found, straight passes', () => {
  const bent = measureDistortion(piecewise(bentChains(-0.15, W, H)), W, H);
  assert.equal(bent.significant, true);
  assert.equal(bent.reason, 'barrel');
  assert.ok(Math.abs(bent.k1 + 0.15) < 0.02, `got ${bent.k1}`);

  const straight = measureDistortion(piecewise(bentChains(0, W, H)), W, H);
  assert.equal(straight.measured, true);
  assert.equal(straight.significant, false);
  assert.equal(straight.status, 'ok');
  assert.ok(Math.abs(straight.k1) < 0.01);
});

test('too few long edges: not measured', () => {
  const segs = piecewise(bentChains(-0.2, W, H).slice(0, 3));
  const r = measureDistortion(segs, W, H);
  assert.equal(r.measured, false);
  assert.equal(r.reason, 'too-few-lines');
  assert.equal(r.status, 'info');
});

test('a few edges that are curved in the world do not fake a lens', () => {
  // The straight scene plus four strongly curved edges (arches, cables) near
  // the top and bottom, all bowing outwards as barrel distortion would.
  const arcs = [];
  for (const [cx, cy, sgn] of [[350, 150, -1], [850, 150, -1], [350, 650, 1], [850, 650, 1]]) {
    const pts = [];
    for (let t = -0.35; t <= 0.35; t += 0.01) pts.push({ x: cx + 600 * Math.sin(t), y: cy + sgn * 600 * (1 - Math.cos(t)) * -1 });
    arcs.push(pts);
  }
  const chains = [...bentChains(0, W, H), ...arcs];
  const r = measureDistortion(piecewise(chains, 5), W, H);
  assert.equal(r.chains, sceneLines(W, H).length + arcs.length);
  assert.equal(r.measured, true);
  assert.equal(r.significant, false, `k1 ${r.k1}`);
  assert.ok(r.lines <= sceneLines(W, H).length);
});

// Render the bent scene into a grey image and run the real detector.
function render(k1, w, h) {
  const g = new Float32Array(w * h).fill(170);
  for (const pts of bentChains(k1, w, h, 400)) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 3);
      for (let j = 0; j <= n; j++) {
        const x = a.x + ((b.x - a.x) * j) / n, y = a.y + ((b.y - a.y) * j) / n;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const px = Math.round(x + dx), py = Math.round(y + dy);
          if (px >= 0 && py >= 0 && px < w && py < h && dx * dx + dy * dy <= 4) g[py * w + px] = 40;
        }
      }
    }
  }
  return g;
}

test('rendered image: k1 recovered from detected edges, straight image passes', () => {
  const w = 900, h = 600;
  for (const k of [-0.2, 0]) {
    const g = render(k, w, h);
    const r = measureDistortion(detectSegments(g, w, h), w, h, { gray: g });
    assert.equal(r.measured, true, `k=${k}`);
    assert.ok(Math.abs(r.k1 - k) < 0.02, `k=${k} got ${r.k1}`);
    assert.equal(r.significant, k !== 0);
  }
});

test('analyzeLines corrects a bent image and draws results where the edges are', () => {
  const w = 900, h = 600;
  const g = render(-0.2, w, h);
  const res = analyzeLines(detectSegments(g, w, h), g, w, h, w, h);
  assert.equal(res.lens.corrected, true);
  for (const gr of res.groups) {
    for (const s of gr.segments) {
      assert.equal(s.orig, undefined);
      assert.ok(s.a.x >= -2 && s.a.x <= w + 2 && s.a.y >= -2 && s.a.y <= h + 2);
    }
  }
});

test('undistortSegments keeps the original; horizonPath maps a straight horizon into the photo', () => {
  const s = { a: { x: 100, y: 100 }, b: { x: 300, y: 120 }, length: 201 };
  const [u] = undistortSegments([s], -0.2, W, H);
  assert.equal(u.orig, s);
  assert.ok(u.a.x < s.a.x && u.a.y < s.a.y); // barrel: corners move outwards
  // Horizontal horizon above the centre in normalized coordinates (y = -0.3).
  const path = horizonPath([0, 1, 0.3], -0.2, W, H);
  assert.ok(path.length > 10);
  const ys = path.filter((p) => p.x > 0 && p.x < W).map((p) => p.y);
  // Barrel: the straight horizon appears bowed, lowest at the sides.
  assert.ok(Math.max(...ys) - Math.min(...ys) > 5);
  assert.equal(horizonPath([0, 1, 0.3], 0, W, H).every((p) => Math.abs(p.y - (H / 2 - 0.3 * W / 2)) < 1e-6), true);
});
