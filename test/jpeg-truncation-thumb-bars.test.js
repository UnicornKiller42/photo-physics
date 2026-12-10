// EXIF thumbnails padded to their fixed box (160 x 120) with black, grey or
// white bars are normal camera output, not a shape change. (Kept beside the
// truncation tests: both cover how the embedded thumbnail is read.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareThumb, trimBars } from '../src/metadata.js';

function scene(w, h) {
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const v = y / h;
      g[y * w + x] = 128 + 60 * Math.sin(u * 7) + 40 * Math.cos(v * 5) + (u > 0.3 && u < 0.5 && v > 0.4 ? 50 : 0);
    }
  }
  return { gray: g, w, h };
}

/** Put a picture into a box filled with `level` at (x, y). */
function boxed(inner, w, h, x0, y0, level) {
  const g = new Float32Array(w * h).fill(level);
  for (let y = 0; y < inner.h; y++) for (let x = 0; x < inner.w; x++) g[(y + y0) * w + x + x0] = inner.gray[y * inner.w + x];
  return g;
}

test('black, grey and white letterbox bars are trimmed', () => {
  for (const level of [0, 16, 128, 200, 255]) {
    const g = boxed(scene(160, 107), 160, 120, 0, 6, level);
    assert.deepEqual(trimBars(g, 160, 120), { x: 0, y: 6, w: 160, h: 107 }, `level ${level}`);
    const r = compareThumb({ gray: g, w: 160, h: 120 }, scene(384, 256));
    assert.equal(r.bars, true, `level ${level}`);
    assert.equal(r.differs, null, `level ${level}`);
  }
});

test('grey pillarbox bars around a portrait picture are trimmed', () => {
  const g = boxed(scene(80, 120), 160, 120, 40, 0, 128);
  assert.deepEqual(trimBars(g, 160, 120), { x: 40, y: 0, w: 80, h: 120 });
  assert.equal(compareThumb({ gray: g, w: 160, h: 120 }, scene(200, 300)).differs, null);
});

test('flat edges that are not a matching pair of bars stay', () => {
  // A plain bright sky at the top only.
  const sky = scene(160, 107);
  for (let i = 0; i < 160 * 20; i++) sky.gray[i] = 200;
  assert.equal(trimBars(sky.gray, 160, 107).h, 107);
  // Flat bands of different levels at top and bottom: not one letterbox.
  const g = boxed(scene(160, 107), 160, 120, 0, 6, 0);
  for (let i = 0; i < 160 * 6; i++) g[i] = 255;
  assert.equal(trimBars(g, 160, 120).h, 120);
  // A real shape change still shows: a square crop of a 3:2 thumbnail.
  const grey = boxed(scene(160, 107), 160, 120, 0, 6, 128);
  assert.equal(compareThumb({ gray: grey, w: 160, h: 120 }, scene(256, 256)).differs, 'aspect');
});
