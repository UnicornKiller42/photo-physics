// Compare with another copy (src/compare.js) at the picture's edges and with
// transparency: an edit in the last rows or columns of a picture whose grid
// is not a whole number of blocks is still found, and the transparent parts
// of a PNG do not count against a copy flattened on white or on black.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCopies, compareCard, channels, runNow } from '../src/compare.js';

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A smooth scene: a gradient, soft blobs and fine ripples. f(u, v) -> [r, g, b]. */
function scene(seed) {
  const r = rng(seed);
  const blobs = Array.from({ length: 120 }, () => ({ u: r(), v: r(), s: 0.01 + 0.04 * r(), a: [r() * 140 - 70, r() * 140 - 70, r() * 140 - 70] }));
  const waves = Array.from({ length: 6 }, () => ({ fu: 10 + 40 * r(), fv: 10 + 40 * r(), p: 6.28 * r(), a: 6 + 10 * r() }));
  return (u, v) => {
    const c = [90 + 60 * u, 80 + 50 * v, 120 - 40 * u];
    for (const b of blobs) {
      const du = u - b.u;
      const dv = v - b.v;
      const k = Math.exp(-(du * du + dv * dv) / (2 * b.s * b.s));
      if (k < 1e-3) continue;
      c[0] += b.a[0] * k; c[1] += b.a[1] * k; c[2] += b.a[2] * k;
    }
    let w = 0;
    for (const q of waves) w += q.a * Math.sin(q.fu * u + q.fv * v + q.p);
    return [c[0] + w, c[1] + w * 0.8, c[2] + w * 0.6];
  };
}

/** The scene at w x h pixels with a little sensor noise, opaque. */
function render(f, w, h, { noise = 2, seed = 1 } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  const r = rng(seed);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = f((x + 0.5) / w, (y + 0.5) / h);
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = p[k] + (r() - 0.5) * 2 * noise;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

/** Fill pixels [x0, x1) x [y0, y1) with an RGBA colour. */
function paint(img, x0, y0, x1, y1, rgba) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      for (let k = 0; k < rgba.length; k++) img.data[i + k] = rgba[k];
    }
  }
}

const run = (a, b) => runNow(compareCopies(a, b));
const PINK = [250, 20, 200];
const holds = (q, cx, cy) => q.x0 <= cx && cx <= q.x1 && q.y0 <= cy && cy <= q.y1;

// ---------- the last rows and columns ----------

// 512 x 171 maps to a 256 x 86 grid before rounding: 86 is not a whole
// number of 8-cell blocks, so the last rows were never compared.
test('an edit in the bottom-right corner of a 512 x 171 picture is found', () => {
  const f = scene(7);
  const a = render(f, 512, 171, { seed: 1 });
  const b = render(f, 512, 171, { seed: 2 });
  assert.equal(run(a, b).areas.length, 0, 'the clean copies match');
  paint(b, 440, 161, 506, 171, PINK);
  const r = run(a, b);
  assert.equal(r.kind, 'same');
  assert.equal(r.global, false);
  assert.ok(r.areas.length >= 1, 'an area differs');
  assert.ok(holds(r.areas[0], 473 / 512, 166 / 171), `${JSON.stringify(r.areas[0])} holds the patch`);
  assert.ok(r.areas[0].y1 > 0.99, 'and reaches the bottom edge');
});

test('an edit in the bottom-right corner of a 171 x 512 portrait is found', () => {
  const f = scene(9);
  const a = render(f, 171, 512, { seed: 1 });
  const b = render(f, 171, 512, { seed: 2 });
  assert.equal(run(a, b).areas.length, 0, 'the clean copies match');
  paint(b, 161, 440, 171, 506, PINK);
  const r = run(a, b);
  assert.equal(r.kind, 'same');
  assert.equal(r.global, false);
  assert.ok(r.areas.length >= 1, 'an area differs');
  assert.ok(holds(r.areas[0], 166 / 171, 473 / 512), `${JSON.stringify(r.areas[0])} holds the patch`);
  assert.ok(r.areas[0].x1 > 0.99, 'and reaches the right edge');
});

// ---------- transparency ----------

// A cut-out PNG: an opaque middle on a transparent surround, read back by
// getImageData as (0, 0, 0, 0). The other copies are flattened on a colour.
const W = 512;
const H = 384;
const IN = [160, 100, 352, 284];
const f = scene(11);
function cutOut(seed, surround) {
  const img = render(f, W, H, { seed });
  paint(img, 0, 0, W, IN[1], surround);
  paint(img, 0, IN[3], W, H, surround);
  paint(img, 0, IN[1], IN[0], IN[3], surround);
  paint(img, IN[2], IN[1], W, IN[3], surround);
  return img;
}
const png = cutOut(1, [0, 0, 0, 0]);

test('a transparent PNG matches its copy flattened on white', () => {
  const r = run(png, cutOut(2, [255, 255, 255, 255]));
  assert.equal(r.kind, 'same');
  assert.equal(r.areas.length, 0);
  assert.equal(r.global, false);
  assert.equal(compareCard(r).title, 'No edits found between the copies.');
});

test('a transparent PNG matches its copy flattened on black', () => {
  const r = run(png, cutOut(3, [0, 0, 0, 255]));
  assert.equal(r.kind, 'same');
  assert.equal(r.areas.length, 0);
  assert.equal(r.global, false);
});

test('either way round, and an edit in the opaque part still shows', () => {
  const white = cutOut(2, [255, 255, 255, 255]);
  const back = run(white, png);
  assert.equal(back.kind, 'same');
  assert.equal(back.areas.length, 0);
  paint(white, 230, 170, 270, 200, PINK);
  const r = run(png, white);
  assert.equal(r.kind, 'same');
  assert.equal(r.global, false);
  assert.ok(r.areas.length >= 1, 'an area differs');
  assert.ok(holds(r.areas[0], 250 / W, 185 / H), `${JSON.stringify(r.areas[0])} holds the patch`);
});

test('an opaque picture has no transparency mask', () => {
  assert.equal(channels(render(f, 32, 24)).m, null);
  const c = channels(png);
  assert.equal(c.m[0], 1);
  assert.equal(c.m[200 * W + 250], 0);
});
