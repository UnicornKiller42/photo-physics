import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { roundHalfEven, resizeCropRGB, cropBox, preprocess, sigmoid, MODEL, RUNTIME, CROP } from '../src/detector.js';

const root = new URL('../', import.meta.url);
const fixture = JSON.parse(readFileSync(new URL('test/fixtures/pil-bilinear.json', root)));

const toRGBA = (rgb, n) => {
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    out[i * 4] = rgb[i * 3];
    out[i * 4 + 1] = rgb[i * 3 + 1];
    out[i * 4 + 2] = rgb[i * 3 + 2];
    out[i * 4 + 3] = 255;
  }
  return out;
};

test('rounding follows Python: halves go to the even neighbour', () => {
  assert.deepEqual([0.5, 1.5, 2.5, 3.49, 3.51, 586.5, 587.5].map(roundHalfEven), [0, 2, 2, 3, 4, 586, 588]);
});

test('resize and crop match Pillow BILINEAR byte for byte (down, up and one-axis)', () => {
  for (const c of fixture.cases) {
    const s = c.short / Math.min(c.w, c.h);
    assert.equal(roundHalfEven(c.w * s), c.ow);
    assert.equal(roundHalfEven(c.h * s), c.oh);
    const out = resizeCropRGB(toRGBA(c.rgb, c.w * c.h), c.w, c.h, c.ow, c.oh, c.l, c.t, c.crop, c.crop);
    assert.deepEqual([...out], c.out, `${c.w}x${c.h} -> ${c.ow}x${c.oh}`);
  }
});

test('the crop box follows eval2.py: short side 440, centred 384 crop', () => {
  assert.deepEqual(cropBox(1024, 768), { ow: 587, oh: 440, l: 101, t: 28, size: 384 });
  assert.deepEqual(cropBox(3552, 2648), { ow: 590, oh: 440, l: 103, t: 28, size: 384 });
  assert.deepEqual(cropBox(440, 1000), { ow: 440, oh: 1000, l: 28, t: 308, size: 384 });
});

test('preprocess gives a normalised NCHW tensor in RGB order', () => {
  const w = 500;
  const h = 450;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set([255, 0, 128, 255], i * 4);
  const x = preprocess(rgba, w, h);
  assert.equal(x.length, 3 * CROP * CROP);
  const plane = CROP * CROP;
  assert.ok(Math.abs(x[0] - (1 - 0.485) / 0.229) < 1e-5);
  assert.ok(Math.abs(x[plane] - (0 - 0.456) / 0.224) < 1e-5);
  assert.ok(Math.abs(x[2 * plane + 1234] - (Math.fround(128 / 255) - 0.406) / 0.225) < 1e-5);
});

test('sigmoid maps the logit to P(AI)', () => {
  assert.equal(sigmoid(0), 0.5);
  assert.ok(sigmoid(5) > 0.99 && sigmoid(-5) < 0.01);
});

test('the model parts add up to the published model and stay under GitHub limits', () => {
  const h = createHash('sha256');
  let total = 0;
  for (const p of MODEL.parts) {
    const buf = readFileSync(new URL(p, root));
    assert.ok(buf.length < 95e6, `${p} is too large for GitHub`);
    total += buf.length;
    h.update(buf);
  }
  assert.equal(total, MODEL.bytes);
  assert.equal(h.digest('hex'), MODEL.sha256);
  for (const f of Object.values(RUNTIME)) assert.ok(statSync(new URL(f, root)).size < 95e6);
});
