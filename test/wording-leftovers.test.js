// Three wording leftovers from earlier reviews: the "Not enough marks yet"
// summary beside automatic results, a thin strip called too small to
// compare, and a weak turned match called no match "even turned".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overall } from '../src/plain.js';
import { compareCopies, compareCard, alignCopies, channels, runNow } from '../src/compare.js';

// ---------- the summary while marks are short ----------

test('"Not enough marks yet" speaks of the hand checks, not every check', () => {
  // Perspective ran on its own and found no edges; the shadows lack a mark.
  const items = [
    { check: 'perspective', key: 'none', status: 'info', text: 'x' },
    { check: 'shadows', key: 'two', status: 'info', data: { more: 1 } },
  ];
  const o = overall(items, { manual: true });
  assert.equal(o.title, 'Not enough marks yet');
  assert.equal(o.sub, 'The checks you mark by hand need at least three marks each to mean anything.');
  assert.equal(o.print, undefined, 'the saved report and Copy as text use the same words');
});

// ---------- scenes for Compare (as in test/compare-rotate.test.js) ----------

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

function scene(seed) {
  const r = rng(seed);
  const g = [180 * r() - 90, 180 * r() - 90, 120 * r() - 60];
  const blobs = Array.from({ length: 70 }, () => ({
    u: r(), v: r(), s: 0.01 + 0.05 * r(), a: [r() * 140 - 70, r() * 140 - 70, r() * 140 - 70],
  }));
  const waves = Array.from({ length: 6 }, () => ({ fu: 10 + 40 * r(), fv: 10 + 40 * r(), p: 6.28 * r(), a: 6 + 10 * r() }));
  return (u, v) => {
    const c = [70 + g[0] * u, 60 + g[1] * v, 120 - g[2] * u];
    for (const b of blobs) {
      const du = (u - b.u) * 1.333;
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

function render(f, rect, w, h, { noise = 2, seed = 1 } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  const r = rng(seed);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = [0, 0, 0];
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const p = f(rect.x + ((x + ox) / w) * rect.w, rect.y + ((y + oy) / h) * rect.h);
        c[0] += p[0] / 4; c[1] += p[1] / 4; c[2] += p[2] / 4;
      }
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = c[k] + (r() - 0.5) * 2 * noise;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

/** Pixels turned a quarter turn clockwise. */
function quarter(img) {
  const { data, width: w, height: h } = img;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = (x * h + (h - 1 - y)) * 4;
      for (let k = 0; k < 4; k++) out[d + k] = data[s + k];
    }
  }
  return { data: out, width: h, height: w };
}

const WHOLE = { x: 0, y: 0, w: 1, h: 1 };
const f = scene(7);
const A = render(f, WHOLE, 512, 384);

// ---------- a thin strip ----------

test('a thin strip is too thin to compare, and a larger copy is not offered', () => {
  // 2000 x 30 shrinks to 512 x 8 for the comparison.
  const strip = render(f, { x: 0, y: 0.5, w: 1, h: 0.015 }, 512, 8);
  const r = runNow(compareCopies(A, strip, { sizeA: { w: 4032, h: 3024 }, sizeB: { w: 2000, h: 30 } }));
  assert.equal(r.kind, 'small');
  assert.equal(r.small, 'other');
  const c = compareCard(r);
  assert.equal(c.title, 'Too thin to compare.');
  assert.equal(c.sub, 'The other copy is too thin to compare. This check works on a smaller copy of each photo, which leaves its short side with too few pixels to line the copies up, and a larger copy would be shrunk the same way.');
  const both = compareCard({ ...r, small: 'both', sizeA: { w: 30, h: 2000 } });
  assert.match(both.sub, /^Both copies are too thin to compare\. .* their short sides with too few pixels .* larger copies would be shrunk/);
});

test('a copy with few pixels on its own is still too small', () => {
  const tiny = render(f, WHOLE, 20, 10);
  const r = runNow(compareCopies(A, tiny, { sizeA: { w: 4032, h: 3024 }, sizeB: { w: 20, h: 10 } }));
  assert.equal(r.kind, 'small');
  const c = compareCard(r);
  assert.equal(c.title, 'Too small to compare.');
  assert.equal(c.sub, 'The other copy has too few pixels to line the copies up or see what differs. A larger copy may work.');
  // One copy thin and the other tiny: the plain "too few pixels".
  assert.match(compareCard({ ...r, small: 'both', sizeB: { w: 2000, h: 30 }, sizeA: { w: 20, h: 10 } }).sub, /^Both copies have too few pixels/);
});

// ---------- a weak match found only turned ----------

test('a weak match found turned stays unsure, as it does upright', () => {
  // The scene laid over another one: upright, the copies match too weakly to line up.
  const g = scene(99);
  const B = render((u, v) => f(u, v).map((x, i) => x * 0.6 + g(u, v)[i] * 0.4), WHOLE, 400, 300, { seed: 3 });
  assert.equal(alignCopies(channels(A), channels(B)).kind, 'unsure');
  assert.equal(runNow(compareCopies(A, B)).kind, 'unsure');
  // The same copy turned: no match as it is, the weak one when turned back.
  const r = runNow(compareCopies(A, quarter(B)));
  assert.equal(r.kind, 'unsure');
  assert.equal(r.turn, 0, 'a turn is only reported for copies that line up');
  assert.doesNotMatch(compareCard(r).sub, /even turned/);
});
