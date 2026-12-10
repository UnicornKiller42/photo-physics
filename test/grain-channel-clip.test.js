// A blown single channel counts as clipped. A saturated red sign (R at 255,
// G and B fine) has an ordinary grey level, so the grey check alone kept its
// blocks; but no grain survives in the red channel, the grey grain there is
// diluted, and those blocks pulled the estimate down. With the channel mask
// from toGrayClip they are skipped and the grey half's estimate is untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeGrain, grainResult, toGrayClip, readPixels, BLOCK } from '../src/grain.js';
import { toGray } from '../src/segments.js';

// A seeded Gaussian, so every run sees the same grain.
function noise(seed = 11) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647; const u = s / 2147483647 || 1e-9;
    s = (s * 16807) % 2147483647; const v = s / 2147483647;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

const W = 640, H = 480, SPLIT = 320;
const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));

/** Left: noisy grey. Right: `right(g)` gives [r, g, b] from a noise source. */
function rgbaImage(right) {
  const g = noise();
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const j = (y * W + x) * 4;
      const px = x < SPLIT ? [128 + 3 * g(), 128 + 3 * g(), 128 + 3 * g()] : right(g);
      d[j] = byte(px[0]); d[j + 1] = byte(px[1]); d[j + 2] = byte(px[2]); d[j + 3] = 255;
    }
  }
  return d;
}

// Saturated red: R blown (noise pushes it past 255 and it clips), G and B
// noisy and well inside the range. Grey level about 76 + 23 + 5 = 104.
const redSign = rgbaImage((g) => [275 + 3 * g(), 40 + 3 * g(), 40 + 3 * g()]);
// Control: the right half the same grey as the left.
const allGrey = rgbaImage((g) => [128 + 3 * g(), 128 + 3 * g(), 128 + 3 * g()]);

// Blocks whose pixels (and the kernel's reach, 4 to the right) stay on the grey half.
const greyOnly = (b) => 1 + (b.x + 1) * BLOCK + 4 <= SPLIT;
const redOnly = (b) => 1 + b.x * BLOCK - 1 >= SPLIT;

test('toGrayClip gives toGray to the bit, and marks pixels with any channel at 0 or 255', () => {
  const { gray, clip } = toGrayClip(redSign, W, H);
  assert.deepEqual(gray, toGray(redSign, W, H));
  assert.equal(clip[10 * W + 600], 1, 'red pixel: R is 255');
  assert.equal(clip[10 * W + 100], 0, 'grey pixel: nothing clipped');
  const px = new Uint8Array([10, 0, 200, 255, 10, 20, 30, 255, 1, 254, 9, 255]);
  const g = new Float32Array(3), c = new Uint8Array(3);
  readPixels(px, g, c, 3);
  assert.deepEqual([...c], [1, 0, 0], 'G at 0 clips; 1 and 254 do not');
});

test('without the channel mask the blown red half is measured and drags the estimate down', () => {
  const { gray } = toGrayClip(redSign, W, H);
  const old = analyzeGrain(gray, W, H);
  const red = old.blocks.filter(redOnly);
  assert.ok(red.length > 50, `red blocks measured: ${red.length}`);
  const grey = old.blocks.filter(greyOnly);
  const med = (bs) => { const s = bs.map((b) => b.sigma).sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  // The red channel's grain is gone, so only G and B carry grain into grey.
  assert.ok(med(red) < med(grey) * 0.95, `red median ${med(red).toFixed(2)}, grey ${med(grey).toFixed(2)}`);
  const control = analyzeGrain(toGray(allGrey, W, H), W, H);
  assert.ok(old.median < control.median, `${old.median.toFixed(2)} < ${control.median.toFixed(2)}`);
});

test('with the channel mask the red blocks count as clipped and leave the estimate alone', () => {
  const { gray, clip } = toGrayClip(redSign, W, H);
  const old = analyzeGrain(gray, W, H);
  const fixed = analyzeGrain(gray, W, H, clip);
  // No red block is measured or counted.
  assert.equal(fixed.blocks.filter(redOnly).length, 0);
  assert.ok(fixed.blocks.every((b) => !redOnly(b)));
  const redCols = fixed.cols - Math.ceil((SPLIT + 1 - 1) / BLOCK);
  assert.ok(fixed.total <= (fixed.cols - redCols) * fixed.rows, `total ${fixed.total} counts only grey columns`);
  // The grey half is measured exactly as before: the mask removed only blocks.
  const keep = old.blocks.filter((b) => fixed.blocks.some((f) => f.x === b.x && f.y === b.y));
  assert.deepEqual(fixed.blocks, keep);
  assert.ok(fixed.blocks.filter(greyOnly).length === old.blocks.filter(greyOnly).length);
  // So the estimate is the grey half's own.
  assert.deepEqual(fixed, grainResult(keep, old.cols, old.rows, fixed.total, fixed.colour));
  const greySig = fixed.blocks.filter(greyOnly).map((b) => b.sigma).sort((a, b) => a - b);
  assert.ok(Math.abs(fixed.median - greySig[Math.floor(greySig.length / 2)]) < 0.05,
    `median ${fixed.median.toFixed(3)} is the grey half's`);
  assert.equal(fixed.level, 'grainy');
  assert.ok(fixed.median > old.median, `${fixed.median.toFixed(2)} > ${old.median.toFixed(2)}`);
});

test('the mask changes nothing on an image with no channel at 0 or 255', () => {
  const { gray, clip } = toGrayClip(allGrey, W, H);
  assert.equal(clip.reduce((a, b) => a + b, 0), 0);
  assert.deepEqual(analyzeGrain(gray, W, H, clip), analyzeGrain(gray, W, H));
});
