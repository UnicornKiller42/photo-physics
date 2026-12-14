// analyzeGrain: NaN grey levels (inside a block or only in the border pixels
// its kernel reads) are skipped, never measured as a block with sigma NaN,
// which also broke the median sort.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGrain } from '../src/grain.js';

function noisy(w, h, seed = 7) {
  let s = seed;
  const g = new Float32Array(w * h);
  for (let i = 0; i < g.length; i++) { s = (s * 16807) % 2147483647; g[i] = 120 + ((s / 2147483647) - 0.5) * 8; }
  return g;
}

test('an all-NaN image measures nothing', () => {
  const r = analyzeGrain(new Float32Array(200 * 200).fill(NaN), 200, 200);
  assert.equal(r.measured, 0);
  assert.equal(r.level, 'none');
  assert.equal(r.median, null);
});

test('NaN pixels leave only finite blocks and a finite median', () => {
  const w = 300, h = 300, g = noisy(w, h);
  const clean = analyzeGrain(g, w, h);
  // A NaN column on the right border of block 0 (read by its kernel only)
  // and a NaN pixel inside block (2, 2).
  for (let y = 0; y < h; y++) g[y * w + 33] = NaN;
  g[(2 * 32 + 10) * w + 2 * 32 + 10] = NaN;
  const r = analyzeGrain(g, w, h);
  assert.ok(r.blocks.length > 0 && r.blocks.length < clean.blocks.length);
  for (const b of r.blocks) for (const k of ['sigma', 'mean', 'slope']) assert.ok(Number.isFinite(b[k]), k);
  assert.ok(Number.isFinite(r.median));
  assert.equal(r.level, clean.level);
});
