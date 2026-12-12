// The detector's 2x2 gradient sits on the corner shared by its four pixels.
// The app uses canvas coordinates (pixel x covers x to x + 1, and auto.js
// scales segments by plain division), so an edge between pixel columns 49
// and 50 lies at x = 50, not 49.5.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectSegments } from '../src/segments.js';

const W = 120, H = 120;

test('a vertical step edge is found where the pixels change', () => {
  const g = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = x < 50 ? 40 : 200;
  const s = detectSegments(g, W, H);
  assert.equal(s.length, 1);
  assert.ok(Math.abs(s[0].a.x - 50) < 0.01 && Math.abs(s[0].b.x - 50) < 0.01, `x = ${s[0].a.x}`);
});

test('a horizontal step edge is found where the pixels change', () => {
  const g = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = y < 70 ? 40 : 200;
  const s = detectSegments(g, W, H);
  assert.equal(s.length, 1);
  assert.ok(Math.abs(s[0].a.y - 70) < 0.01 && Math.abs(s[0].b.y - 70) < 0.01, `y = ${s[0].a.y}`);
});
