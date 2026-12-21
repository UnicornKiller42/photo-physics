// A strip at least 2,048 times wider than tall (a 3000 × 1 divider) shrank to
// a 0 px side on its way to a 1,024 long side, and the AI check failed with
// "This photo couldn't be prepared for the model". A 2000 × 1 strip worked.
// The shrunk side now keeps at least one pixel, as fitCanvas's sides do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { longSize, longImage, centreRGB, tilesRGB, CROP, SECOND_HELPERS } from '../src/detector.js';
import { secondModel, SG_CROP } from '../src/siglip.js';

test('a very thin strip keeps a 1 px side at the 1,024 long side', () => {
  assert.deepEqual(longSize(3000, 1), { w: 1024, h: 1 });
  assert.deepEqual(longSize(1, 5000), { w: 1, h: 1024 });
  assert.deepEqual(longSize(1920, 1440), { w: 1024, h: 768 }, 'ordinary photos unchanged');
});

test('both models get their views from a 3000 × 1 and a 5000 × 2 strip', () => {
  const { siglipRGB } = secondModel(SECOND_HELPERS);
  for (const [w, h] of [[3000, 1], [5000, 2]]) {
    const px = new Uint8ClampedArray(w * h * 4).fill(200);
    const L = longImage(px, w, h, 4);
    const c = centreRGB(px, w, h, 4, L);
    assert.equal(c.length, CROP * CROP * 3);
    assert.equal(c[0], 200);
    for (const t of tilesRGB(px, w, h, 4)) assert.equal(t[0], 200);
    const sg = siglipRGB(L);
    assert.equal(sg.length, SG_CROP * SG_CROP * 3);
    assert.equal(sg[0], 200);
  }
});
