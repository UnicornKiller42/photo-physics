// Tight crops in Compare with another copy (src/compare.js): a copy cut to
// under half the width is found by the fallback band (TIGHT), down to about a
// fifth, in both directions; the band runs only when nothing else lines up,
// and it does not turn sky, repeating texture or unrelated photos into crops.
// The scene is value noise in several octaves with hard steps, so a small
// part of it is unlike any other part (a smooth scene repeats itself at that
// size).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCopies, runNow, resample, bandStats, TIGHT } from '../src/compare.js';

function hash(seed, i, j) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Bilinear value noise on a lattice of n cells across the 4:3 world. */
function noise(seed, n, u, v) {
  const x = u * n;
  const y = v * n * 0.75;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(seed, i, j);
  const b = hash(seed, i + 1, j);
  const c = hash(seed, i, j + 1);
  const d = hash(seed, i + 1, j + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** A textured scene: octaves of noise and hard steps. f(u, v) -> [r, g, b]. */
function textured(seed) {
  return (u, v) => {
    let t = 0;
    for (const [n, w] of [[6, 60], [14, 45], [32, 35], [70, 25]]) t += w * (noise(seed + n, n, u, v) - 0.5);
    const step = noise(seed + 7, 20, u, v) > 0.55 ? 40 : 0;
    const tint = 40 * (noise(seed + 3, 9, u, v) - 0.5);
    return [120 + t + step + tint, 110 + t + step, 100 + t * 0.7 + step - tint];
  };
}

/** A sky over the textured scene: a smooth gradient for v under 0.4. */
const withSky = (f) => (u, v) => (v < 0.4 ? [110 + 60 * v + 20 * u, 150 + 50 * v, 220 - 30 * v] : f(u, v));

/** A texture that repeats every tenth of the width. */
const tiled = (f) => (u, v) => f((u % 0.1) * 3, (v % (0.1 / 0.75)) * 3);

function render(f, rect, w, h, { noise: amp = 2, seed = 1 } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  let s = seed >>> 0;
  const rnd = () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = [0, 0, 0];
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const p = f(rect.x + ((x + ox) / w) * rect.w, rect.y + ((y + oy) / h) * rect.h);
        c[0] += p[0] / 4; c[1] += p[1] / 4; c[2] += p[2] / 4;
      }
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = c[k] + (rnd() - 0.5) * 2 * amp;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

const WHOLE = { x: 0, y: 0, w: 1, h: 1 };
const crop = (x, y, s) => ({ x, y, w: s, h: s }); // same 4:3 shape as the world
const size = (s) => [Math.round(Math.min(400, 1200 * s)), Math.round(Math.min(300, 900 * s))];

const scene = textured(11);
const big = render(scene, WHOLE, 512, 384);

/** The crop's rect in the big copy from compareCopies' frame, either way round. */
const rectOf = (r, bigIsA) => (bigIsA ? r.frame : { x: -r.frame.x / r.frame.w, y: -r.frame.y / r.frame.h, w: 1 / r.frame.w, h: 1 / r.frame.h });

function near(got, want, tol = 0.02) {
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(got[k] - want[k]) <= tol, `${k}: ${got[k].toFixed(4)} vs ${want[k]}`);
}

for (const [s, x, y] of [[0.45, 0.3, 0.2], [0.3, 0.55, 0.4], [0.22, 0.12, 0.6], [0.22, 0.05, 0.05]]) {
  test(`a crop to ${s} of the width at (${x}, ${y}) is found both ways`, () => {
    const want = crop(x, y, s);
    const small = render(scene, want, ...size(s), { seed: 5 });
    const before = bandStats.runs;
    const ab = runNow(compareCopies(big, small));
    assert.equal(ab.kind, 'crop', `this photo whole: ${ab.kind} ${ab.ncc}`);
    assert.equal(ab.turn, 0);
    near(rectOf(ab, true), want);
    const ba = runNow(compareCopies(small, big));
    assert.equal(ba.kind, 'crop', `this photo the crop: ${ba.kind} ${ba.ncc}`);
    near(rectOf(ba, false), want);
    // Just under half the width the usual search still finds it (its
    // refinement follows the match down); a tighter crop needs the band.
    assert.equal(bandStats.runs - before, s < 0.4 ? 2 : 0);
  });
}

test('copies that line up as usual never reach the band', () => {
  const before = bandStats.runs;
  const half = render(scene, crop(0.2, 0.1, 0.7), 400, 300, { seed: 3 });
  assert.equal(runNow(compareCopies(big, half)).kind, 'crop');
  assert.equal(runNow(compareCopies(big, render(scene, WHOLE, 512, 384, { seed: 9 }))).kind, 'same');
  const mirrored = { ...big, data: new Uint8ClampedArray(big.data) };
  for (let y = 0; y < 384; y++) for (let x = 0; x < 256; x++) for (let k = 0; k < 4; k++) {
    const i = (y * 512 + x) * 4 + k;
    const j = (y * 512 + 511 - x) * 4 + k;
    [mirrored.data[i], mirrored.data[j]] = [mirrored.data[j], mirrored.data[i]];
  }
  assert.equal(runNow(compareCopies(big, mirrored)).kind, 'mirror');
  assert.equal(bandStats.runs, before);
});

test('unrelated photos and a tight crop of another photo are no crop', () => {
  const other = render(textured(57), WHOLE, 512, 384, { seed: 2 });
  const r = runNow(compareCopies(big, other));
  assert.equal(r.kind, 'none');
  const elsewhere = render(textured(57), crop(0.3, 0.3, 0.25), 300, 225, { seed: 4 });
  assert.equal(runNow(compareCopies(big, elsewhere)).kind, 'none');
  assert.equal(runNow(compareCopies(elsewhere, big)).kind, 'none');
});

test('a crop of sky alone, or of repeating texture, is no crop', () => {
  const sky = withSky(scene);
  const skyBig = render(sky, WHOLE, 512, 384);
  const skyCrop = render(sky, crop(0.4, 0.05, 0.25), 300, 225, { seed: 6 });
  assert.notEqual(runNow(compareCopies(skyBig, skyCrop)).kind, 'crop');
  const tile = tiled(scene);
  const tileBig = render(tile, WHOLE, 512, 384);
  const tileCrop = render(tile, crop(0.33, 0.27, 0.3), 360, 270, { seed: 8 });
  assert.notEqual(runNow(compareCopies(tileBig, tileCrop)).kind, 'crop');
});

test(`a crop under the band (${TIGHT.minScale} of the width) is not lined up`, () => {
  const small = render(scene, crop(0.5, 0.3, 0.15), 180, 135, { seed: 7 });
  assert.equal(runNow(compareCopies(big, small)).kind, 'none');
});

test('an unrelated pair stays within a step and time budget', () => {
  const other = render(textured(91), WHOLE, 512, 384, { seed: 3 });
  const t0 = Date.now();
  const steps = compareCopies(big, other, { sizeA: { w: 8000, h: 6000 }, sizeB: { w: 8000, h: 6000 } });
  let n = 0;
  for (let r = steps.next(); !r.done; r = steps.next()) n++;
  const ms = Date.now() - t0;
  // Each step is a row of one search: short enough to slice.
  assert.ok(n < 40000, `${n} steps`);
  assert.ok(ms < 4000, `${ms} ms`);
});

test('resampling a rect whose steps round past its last row stays finite', () => {
  // 80 rows in 36 steps of 2.22...: the last step ends a hair past row 100.
  const plane = new Float32Array(512 * 384).fill(7);
  const out = resample(plane, 512, 384, { x: 26, y: 20, w: 106, h: 80 }, 48, 36);
  assert.ok(out.every((v) => Math.abs(v - 7) < 1e-4));
});
