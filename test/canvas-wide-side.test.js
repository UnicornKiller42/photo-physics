// A wide panorama can be under the area cap and still have a side Chrome and
// Firefox refuse (32,767 px). fitCanvas caps the side too, so the AI check's
// decode canvas (detector.js pixels) is one the browser will draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCanvas, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } from '../src/canvas.js';
import { pixels } from '../src/detector.js';

test('fitCanvas never gives a side over MAX_CANVAS_SIDE, even under the area cap', () => {
  for (const [w, h] of [[40000, 300], [100000, 1], [1, 100000], [60000, 400], [1, 40e6], [20000, 700]]) {
    const f = fitCanvas(w, h);
    assert.ok(f.w <= MAX_CANVAS_SIDE && f.h <= MAX_CANVAS_SIDE, `${w}x${h} -> ${f.w}x${f.h}`);
    assert.ok(f.w * f.h <= MAX_CANVAS_PIXELS);
    assert.ok(f.w >= 1 && f.h >= 1 && Number.isInteger(f.w) && Number.isInteger(f.h));
    assert.equal(f.sx, f.w / w);
    assert.equal(f.sy, f.h / h);
    assert.ok(f.scale < 1);
  }
  // The long side uses the room it has, keeping the shape.
  const pano = fitCanvas(40000, 300);
  assert.equal(pano.w, MAX_CANVAS_SIDE);
  assert.ok(Math.abs(pano.w / pano.h - 40000 / 300) / (40000 / 300) < 0.01);
  // Ordinary photos are unchanged.
  assert.deepEqual(fitCanvas(4000, 3000), { w: 4000, h: 3000, scale: 1, sx: 1, sy: 1 });
  assert.deepEqual(fitCanvas(MAX_CANVAS_SIDE, 900), { w: MAX_CANVAS_SIDE, h: 900, scale: 1, sx: 1, sy: 1 });
});

test('the AI check decodes a 40,000 px wide panorama into a canvas the browser accepts', async () => {
  const bmp = { width: 40000, height: 300, close() {} };
  const made = [];
  class OffscreenCanvas {
    constructor(w, h) {
      // As Chrome: a side past 32,767 px gives no context.
      this.width = w; this.height = h; made.push([w, h]);
    }
    getContext() {
      if (this.width > 32767 || this.height > 32767) return null;
      return {
        set fillStyle(v) {}, fillRect() {}, drawImage() {},
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      };
    }
  }
  const px = await pixels(new Blob([]), { createImageBitmap: async () => bmp, OffscreenCanvas });
  assert.ok(px.w <= MAX_CANVAS_SIDE, `decoded at ${made[0]}`);
  assert.deepEqual([px.ow, px.oh], [40000, 300]);
});
