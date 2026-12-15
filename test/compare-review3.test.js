// Third review of Compare with another copy (src/compare.js): a match at the
// right or bottom edge is still refined; an edited crop whose edit keeps the
// blurred match high stays a crop and shows the edit; JPEG block steps in one
// copy are no detail; a tight crop with plain background is found; small
// copies keep the usual 256-pixel difference grid; and repeating texture a
// few cells apart is a rival. Scenes as in compare-tight.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCopies, runNow, diffGrid, DIFF } from '../src/compare.js';

function hash(seed, i, j) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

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

/** The textured scene; `fineSeed` swaps its fine detail (lattices of 14 and
 *  up, and the steps) for another's, keeping the coarse shapes and tint. */
function textured(seed, fineSeed = seed) {
  return (u, v) => {
    let t = 0;
    for (const [n, w] of [[6, 60], [14, 45], [32, 35], [70, 25]]) t += w * (noise((n === 6 ? seed : fineSeed) + n, n, u, v) - 0.5);
    const step = noise(fineSeed + 7, 20, u, v) > 0.55 ? 40 : 0;
    const tint = 40 * (noise(seed + 3, 9, u, v) - 0.5);
    return [120 + t + step + tint, 110 + t + step, 100 + t * 0.7 + step - tint];
  };
}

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
const crop = (x, y, s) => ({ x, y, w: s, h: s });
const size = (s) => [Math.round(Math.min(400, 1200 * s)), Math.round(Math.min(300, 900 * s))];
const scene = textured(11);
const big = render(scene, WHOLE, 512, 384);
const rectOf = (r, bigIsA) => (bigIsA ? r.frame : { x: -r.frame.x / r.frame.w, y: -r.frame.y / r.frame.h, w: 1 / r.frame.w, h: 1 / r.frame.h });

function near(got, want, tol = 0.02) {
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(got[k] - want[k]) <= tol, `${k}: ${got[k].toFixed(4)} vs ${want[k]}`);
}

/** Pixels of `patch` (w x h) pasted into img at (x, y). */
function paste(img, patch, x0, y0) {
  const out = { ...img, data: new Uint8ClampedArray(img.data) };
  for (let y = 0; y < patch.height; y++) for (let x = 0; x < patch.width; x++) for (let k = 0; k < 4; k++) {
    out.data[((y + y0) * img.width + x + x0) * 4 + k] = patch.data[(y * patch.width + x) * 4 + k];
  }
  return out;
}

// 1. refine at the right and bottom edges.
test('a crop at the bottom-right corner of a portrait copy is placed within 2% and shows no areas', () => {
  // A 2:3 part of the 4:3 world, drawn 341 x 512: its grids are 43, 85 and
  // 171 cells wide, not in proportion.
  const P = { x: 0.2, y: 0, w: 0.5, h: 1 };
  const portrait = render(scene, P, 341, 512);
  for (const s of [0.6, 0.72]) {
    const want = { x: 1 - s, y: 1 - s, w: s, h: s };
    const world = { x: P.x + want.x * P.w, y: want.y, w: s * P.w, h: s };
    const small = render(scene, world, Math.round(341 * s * 0.8), Math.round(512 * s * 0.8), { seed: 5 });
    const r = runNow(compareCopies(portrait, small));
    assert.equal(r.kind, 'crop', `${s}: ${r.kind} ${r.ncc}`);
    near(rectOf(r, true), want);
    assert.equal(r.global, false, `${s}: global`);
    assert.deepEqual(r.areas, [], `${s}: no areas`);
  }
});

// 2. An edit that keeps the blurred match high.
/** A scene of strong broad shapes and fainter fine detail; `fineSeed`
 *  swaps the finest two lattices (32 and 70 cells) for another's. */
const broad = (seed, fineSeed = seed) => (u, v) => {
  let t = 0;
  for (const [n, w] of [[6, 110], [14, 50], [32, 25], [70, 15]]) t += w * (noise((n >= 32 ? fineSeed : seed) + n, n, u, v) - 0.5);
  const step = noise(seed + 7, 20, u, v) > 0.55 ? 40 : 0;
  const tint = 40 * (noise(seed + 3, 9, u, v) - 0.5);
  return [120 + t + step + tint, 110 + t + step, 100 + t * 0.7 + step - tint];
};

test('a 0.6 crop with a filled-in patch (same shapes, other fine texture) stays a crop and shows the patch', () => {
  const f = broad(11);
  const whole = render(f, WHOLE, 512, 384);
  const want = crop(0.2, 0.1, 0.6);
  const [w, h] = size(0.6);
  // Over 0.58 x 0.58 of the crop, a third of it: the fine texture of
  // another scene on the same shapes, as content-aware fill or a clone stamp
  // leaves it. The match stays about 0.98, so the old allowance (10 times
  // what it falls short of 1) was under the cells it spoils.
  const q = 0.58;
  const sub = { x: want.x + 0.25 * want.w, y: want.y + 0.25 * want.h, w: q * want.w, h: q * want.h };
  const patch = render(broad(11, 57), sub, Math.round(q * w), Math.round(q * h), { seed: 2 });
  const edited = paste(render(f, want, w, h, { seed: 5 }), patch, Math.round(0.25 * w), Math.round(0.25 * h));
  for (const [r, bigIsA] of [[runNow(compareCopies(whole, edited)), true], [runNow(compareCopies(edited, whole)), false]]) {
    assert.equal(r.kind, 'crop', `${r.kind} ${r.ncc}`);
    assert.ok(r.ncc > 0.97, `a high match: ${r.ncc}`);
    near(rectOf(r, bigIsA), want);
    assert.equal(r.global, false);
    assert.ok(r.areas.length >= 1, 'the patch shows');
    // In the big copy's shares when it is this photo, the crop's otherwise.
    const [ox, oy, k] = bigIsA ? [want.x, want.y, want.w] : [0, 0, 1];
    const inside = (a) => a.x0 >= ox + 0.2 * k && a.x1 <= ox + 0.88 * k && a.y0 >= oy + 0.2 * k && a.y1 <= oy + 0.88 * k;
    assert.ok(r.areas.every(inside), JSON.stringify(r.areas));
  }
});

test('a crop of the top and bottom alone is still a crop', () => {
  const want = { x: 0, y: 0.15, w: 1, h: 0.7 };
  const r = runNow(compareCopies(big, render(scene, want, 400, 210, { seed: 5 })));
  assert.equal(r.kind, 'crop', `${r.kind} ${r.ncc}`);
  near(rectOf(r, true), want);
});

// 3. JPEG block steps in one copy.
/** Heavy JPEG-like quantisation: each 8 x 8 block of little detail becomes
 *  its mean in steps of 6 levels; the rest is rounded to steps of 4. */
function blocky(img) {
  const { width: w, height: h } = img;
  const out = { ...img, data: new Uint8ClampedArray(img.data) };
  for (let by = 0; by < h; by += 8) for (let bx = 0; bx < w; bx += 8) {
    for (let k = 0; k < 3; k++) {
      let m = 0;
      let m2 = 0;
      let n = 0;
      for (let y = by; y < Math.min(h, by + 8); y++) for (let x = bx; x < Math.min(w, bx + 8); x++) {
        const v = img.data[(y * w + x) * 4 + k];
        m += v; m2 += v * v; n++;
      }
      m /= n;
      const sd = Math.sqrt(Math.max(0, m2 / n - m * m));
      for (let y = by; y < Math.min(h, by + 8); y++) for (let x = bx; x < Math.min(w, bx + 8); x++) {
        const i = (y * w + x) * 4 + k;
        out.data[i] = sd < 6 ? Math.round(m / 6) * 6 : Math.round(img.data[i] / 4) * 4;
      }
    }
  }
  return out;
}

test('a real 0.6 crop of a sky-heavy photo with heavy block steps in one copy stays a crop', () => {
  const sky = (u, v) => (v < 0.6 ? [100 + 70 * v + 25 * u, 150 + 50 * v, 225 - 40 * v + 10 * u] : scene(u, v));
  const whole = render(sky, WHOLE, 512, 384);
  const want = crop(0.25, 0.25, 0.6);
  const small = blocky(render(sky, want, ...size(0.6), { seed: 5 }));
  const ab = runNow(compareCopies(whole, small));
  assert.equal(ab.kind, 'crop', `${ab.kind} ${ab.ncc}`);
  near(rectOf(ab, true), want);
  const ba = runNow(compareCopies(blocky(whole), render(sky, want, ...size(0.6), { seed: 5 })));
  assert.equal(ba.kind, 'crop', `${ba.kind} ${ba.ncc}`);
});

// 4. A tight crop that is partly plain.
test('a tight 0.3 crop that is 40% plain background is found', () => {
  // A backdrop near the scene's own mean: a bright one makes its edge the
  // match, and sliding along that edge is a fair rival.
  const f = (u, v) => (u < 0.45 ? [125, 112, 100] : scene(u, v));
  const whole = render(f, WHOLE, 512, 384);
  const want = crop(0.33, 0.35, 0.3);
  const r = runNow(compareCopies(whole, render(f, want, ...size(0.3), { seed: 5 })));
  assert.equal(r.kind, 'crop', `${r.kind} ${r.ncc}`);
  near(rectOf(r, true), want);
});

// 5. Small copies keep the usual grid.
test('copies lined up as usual keep the 256-pixel difference grid however small; tight crops use their pixels', () => {
  assert.equal(diffGrid({ w: 200, h: 150 }, { w: 512, h: 384 }), DIFF.grid);
  assert.equal(diffGrid({ w: 200, h: 150 }, { w: 512, h: 384 }, true), 200);
  assert.equal(diffGrid({ w: 30, h: 20 }, { w: 512, h: 384 }, true), DIFF.minGrid);
  // A same-shape 200-pixel copy with a patch: areas fall on the 256 grid's
  // 8-pixel blocks (1/32 of the width), as before tight crops were found.
  const thumb = paste(render(scene, WHOLE, 200, 150, { seed: 5 }), render(textured(57), crop(0.2, 0.2, 0.15), 40, 30, { seed: 2 }), 120, 60);
  const r = runNow(compareCopies(big, thumb));
  assert.equal(r.kind, 'scaled');
  assert.ok(r.areas.length >= 1, 'the patch shows');
  for (const a of r.areas) {
    for (const v of [a.x0, a.x1]) assert.ok(Math.abs(v * 32 - Math.round(v * 32)) < 1e-6, `x ${v} on the 256 grid`);
  }
});

// 6. Repeating texture a few cells apart.
/** A façade: windows every `p` of the width (0.04 to 0.05 is about 5 to 6
 *  base cells), on a wall with faint large blotches. */
const facade = (p) => (u, v) => {
  const q = p * 4 / 3 * 0.75;
  const fx = (u % p) / p;
  const fy = ((v * 0.75) % q) / q;
  const win = fx > 0.25 && fx < 0.75 && fy > 0.2 && fy < 0.7;
  const t = 18 * (noise(23, 3, u, v) - 0.5);
  return win ? [50 + t, 60 + t, 75 + t] : [190 + t, 170 + t, 150 + t];
};

test('a crop of a façade repeating every 5 or 6 cells is never placed a period off', () => {
  // Before, the two 0.42 crops came out as crops 0.2 and 0.06 off.
  for (const [p, s, x, y] of [[0.04, 0.3, 0.37, 0.31], [0.05, 0.42, 0.37, 0.31], [0.05, 0.42, 0.1, 0.5]]) {
    const whole = render(facade(p), WHOLE, 512, 384);
    const want = crop(x, y, s);
    const r = runNow(compareCopies(whole, render(facade(p), want, ...size(s), { seed: 5 })));
    if (r.kind === 'crop') near(rectOf(r, true), want);
  }
});
