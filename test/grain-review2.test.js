// A smooth colour gradient running diagonally (a rendered sky, a UI
// background) has no grain at all, but its grey levels are stored as 32-bit
// floats, so the grain kernel leaves a residue near 1e-6 instead of an exact
// 0. That residue must not count as "very clean grain".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toGrayClip, analyzeGrain } from '../src/grain.js';

test('a diagonal colour gradient reads as perfectly flat, not clean grain', () => {
  const W = 230, H = 230;
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const j = (y * W + x) * 4;
      px[j] = 10 + x; px[j + 1] = 120; px[j + 2] = 10 + y; px[j + 3] = 255;
    }
  }
  const { gray, clip } = toGrayClip(px, W, H);
  const r = analyzeGrain(gray, W, H, clip);
  assert.ok(r.measured >= 8, `enough blocks measured (${r.measured})`);
  assert.equal(r.level, 'none');
  assert.equal(r.why, 'flat');
});

test('one grey level of real variation in each block still counts as grain', () => {
  const W = 230, H = 230;
  const gray = new Float32Array(W * H).fill(120);
  // One pixel a level up in the middle of every block.
  for (let y = 17; y < H; y += 32) for (let x = 17; x < W; x += 32) gray[y * W + x] = 121;
  const r = analyzeGrain(gray, W, H);
  assert.equal(r.level, 'clean');
  assert.ok(r.median > 0.003);
});
