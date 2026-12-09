import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapToEdge } from '../src/snap.js';

function stepImage(w, h, edgeX) {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = x < edgeX ? 20 : 220;
  return g;
}

test('snaps a nearby point onto a vertical edge', () => {
  const g = stepImage(40, 40, 20);
  const s = snapToEdge(g, 40, 40, { x: 23, y: 20 });
  assert.ok(Math.abs(s.x - 20) <= 1.5, `x=${s.x}`);
  assert.ok(Math.abs(s.y - 20) <= 1);
});

test('leaves the point alone on a flat region', () => {
  const g = new Float32Array(30 * 30).fill(100);
  assert.deepEqual(snapToEdge(g, 30, 30, { x: 12.3, y: 14.6 }), { x: 12.3, y: 14.6 });
});

test('ignores edges outside the radius', () => {
  const g = stepImage(60, 20, 50);
  assert.deepEqual(snapToEdge(g, 60, 20, { x: 10, y: 10 }, 6), { x: 10, y: 10 });
});

test('works at the image border', () => {
  const g = stepImage(20, 20, 1);
  const s = snapToEdge(g, 20, 20, { x: 0, y: 0 });
  assert.ok(s.x >= 0 && s.y >= 0);
});
