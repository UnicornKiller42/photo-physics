import { test } from 'node:test';
import assert from 'node:assert/strict';
import { distort, measureDistortion } from '../src/lens.js';
import { detectSegments } from '../src/segments.js';

// Straight scene lines, none through the centre.
function sceneLines(w, h) {
  const L = [];
  for (const fy of [0.12, 0.25, 0.75, 0.88]) L.push([{ x: 0.08 * w, y: fy * h }, { x: 0.92 * w, y: fy * h }]);
  for (const fx of [0.1, 0.22, 0.78, 0.9]) L.push([{ x: fx * w, y: 0.08 * h }, { x: fx * w, y: 0.92 * h }]);
  L.push([{ x: 0.1 * w, y: 0.45 * h }, { x: 0.55 * w, y: 0.08 * h }]);
  L.push([{ x: 0.5 * w, y: 0.92 * h }, { x: 0.92 * w, y: 0.5 * h }]);
  return L;
}

// The scene as the lens shows it, drawn with soft (antialiased) edges.
function render(k1, w, h, hw) {
  const g = new Float32Array(w * h).fill(170);
  for (const [p, q] of sceneLines(w, h)) {
    const pts = [];
    for (let i = 0; i <= 300; i++) pts.push(distort({ x: p.x + ((q.x - p.x) * i) / 300, y: p.y + ((q.y - p.y) * i) / 300 }, k1, w, h));
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - hw - 2)), x1 = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x) + hw + 2));
      const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - hw - 2)), y1 = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y) + hw + 2));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const cx = x + 0.5, cy = y + 0.5;
        const t = Math.max(0, Math.min(1, ((cx - a.x) * dx + (cy - a.y) * dy) / L2));
        const d = Math.hypot(cx - a.x - t * dx, cy - a.y - t * dy);
        const v = 170 - 130 * Math.max(0, Math.min(1, hw + 0.5 - d));
        if (v < g[y * w + x]) g[y * w + x] = v;
      }
    }
  }
  return g;
}

function shuffled(arr, seed) {
  let s = seed;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const c = arr.slice();
  for (let j = c.length - 1; j > 0; j--) {
    const q = Math.floor(r() * (j + 1));
    [c[j], c[q]] = [c[q], c[j]];
  }
  return c;
}

test('the lens verdict does not depend on segment order or drawing direction', () => {
  // A small photo with mild pincushion: before the fix the same edges read
  // as "pincushion" (corrected) or "inconsistent" (not corrected) depending
  // only on the order they were listed in, or which way they were drawn.
  for (const [k, w, h] of [[0.06, 240, 160], [0.06, 450, 300], [-0.04, 240, 160]]) {
    const g = render(k, w, h, Math.max(1, w / 300));
    const segs = detectSegments(g, w, h);
    const ref = JSON.stringify(measureDistortion(segs, w, h, { gray: g }));
    const variants = [
      segs.slice().reverse(),
      segs.map((s) => ({ ...s, a: s.b, b: s.a })),
      ...[3, 5, 11, 17, 23].map((seed) => shuffled(segs, seed)),
    ];
    for (const v of variants) assert.equal(JSON.stringify(measureDistortion(v, w, h, { gray: g })), ref, `k=${k} ${w}x${h}`);
  }
});

test('order independence holds without a grey image too', () => {
  const w = 600, h = 400;
  const segs = [];
  for (const [p, q] of sceneLines(w, h)) {
    let prev = null;
    for (let i = 0; i <= 60; i++) {
      const pt = distort({ x: p.x + ((q.x - p.x) * i) / 60, y: p.y + ((q.y - p.y) * i) / 60 }, -0.1, w, h);
      if (i % 6 === 0) {
        if (prev) segs.push({ a: prev, b: pt, length: Math.hypot(pt.x - prev.x, pt.y - prev.y) });
        prev = pt;
      }
    }
  }
  const ref = JSON.stringify(measureDistortion(segs, w, h));
  for (const v of [segs.slice().reverse(), segs.map((s) => ({ ...s, a: s.b, b: s.a })), shuffled(segs, 7)]) {
    assert.equal(JSON.stringify(measureDistortion(v, w, h)), ref);
  }
});
