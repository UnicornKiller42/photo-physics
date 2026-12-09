import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blur } from '../src/segments.js';

// The plain version: clamp every tap. blur() skips the clamp in the
// interior, which must not change a single bit of the output.
function reference(src, w, h, sigma) {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(r * 2 + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); sum += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += k[i + r] * src[y * w + Math.min(w - 1, Math.max(0, x + i))];
      tmp[y * w + x] = a;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += k[i + r] * tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x];
      out[y * w + x] = a;
    }
  }
  return out;
}

function randomImage(w, h, seed) {
  const g = new Float32Array(w * h);
  let s = seed >>> 0;
  for (let i = 0; i < g.length; i++) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    g[i] = ((s >>> 8) % 25600) / 100; // 0..255.99, not just integers
  }
  return g;
}

const sizes = [
  [1, 1], [1, 2], [2, 1], [1, 17], [17, 1], [1, 64], [64, 1],
  [2, 2], [3, 3], [4, 5], [5, 4], [7, 2], [2, 7],
  [9, 9], [13, 11], [31, 17], [33, 65], [101, 37],
];

test('blur is bit-identical to the clamp-everywhere reference', () => {
  let seed = 1;
  // sigma 0.8 is what the app uses (r = 3); the others give r = 1, 5 and 8,
  // so many of the sizes above are smaller than the kernel.
  for (const sigma of [0.3, 0.8, 1.6, 2.7]) {
    for (const [w, h] of sizes) {
      const src = randomImage(w, h, seed++);
      const got = blur(src, w, h, sigma);
      const want = reference(src, w, h, sigma);
      assert.ok(got instanceof Float32Array);
      assert.equal(got.length, want.length);
      for (let i = 0; i < want.length; i++) {
        if (!Object.is(got[i], want[i])) {
          assert.fail(`${w}x${h} sigma ${sigma}: pixel ${i} is ${got[i]}, want ${want[i]}`);
        }
      }
    }
  }
});
