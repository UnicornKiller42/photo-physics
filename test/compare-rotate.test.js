// Compare with another copy (src/compare.js) when the other copy's pixels are
// turned: by a quarter turn either way or upside down, as when a file loses
// its EXIF orientation or is turned and saved again. compareCopies tries the
// turns only when the copy doesn't line up as it is, then works on the
// turned copy. The scene and its drawing are the ones test/compare.test.js
// uses: a smooth function of position, drawn as ImageData-like pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCopies, compareCard, compareCanvasText, runNow, runSliced, ALIGN } from '../src/compare.js';

// ---------- a scene and its copies ----------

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

/** A scene on a 4:3 world: a gradient, soft blobs and fine ripples. f(u, v) -> [r, g, b]. */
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

/** Draw rect {x, y, w, h} (shares of the world) of a scene at w x h pixels, with a little sensor noise. */
function render(f, rect, w, h, { noise = 2, seed = 1, flip = false } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  const r = rng(seed);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const xx = flip ? w - 1 - x : x;
      // Area-sampled at 2 x 2, as a camera or a resize would.
      const c = [0, 0, 0];
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const p = f(rect.x + ((xx + ox) / w) * rect.w, rect.y + ((y + oy) / h) * rect.h);
        c[0] += p[0] / 4; c[1] += p[1] / 4; c[2] += p[2] / 4;
      }
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) data[i + k] = c[k] + (r() - 0.5) * 2 * noise;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}


const WHOLE = { x: 0, y: 0, w: 1, h: 1 };

/** Pixels turned clockwise by q quarter turns. */
function turned(img, q) {
  const { data, width: w, height: h } = img;
  const odd = q % 2 === 1;
  const W = odd ? h : w;
  const H = odd ? w : h;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [nx, ny] = q === 1 ? [h - 1 - y, x] : q === 2 ? [w - 1 - x, h - 1 - y] : [y, w - 1 - x];
      const s = (y * w + x) * 4;
      const d = (ny * W + nx) * 4;
      for (let k = 0; k < 4; k++) out[d + k] = data[s + k];
    }
  }
  return { data: out, width: W, height: H };
}

const f = scene(7);
const A = render(f, WHOLE, 512, 384);
const run = (a, b, opts) => runNow(compareCopies(a, b, opts));

/** How many steps a comparison takes. */
function steps(a, b) {
  const g = compareCopies(a, b);
  let n = 0;
  while (!g.next().done) n++;
  return n;
}

// ---------- lining up ----------

test('a copy turned a quarter turn either way, or upside down, is the same picture, turned', () => {
  // The other copy turned clockwise by k quarter turns lines up turned back: 4 - k.
  for (const k of [1, 2, 3]) {
    const r = run(A, turned(render(f, WHOLE, 512, 384, { seed: 2 }), k));
    assert.equal(r.kind, 'same', `turned ${k}`);
    assert.equal(r.turn, 4 - k, `turned ${k}`);
    assert.equal(r.mirror, false);
    assert.deepEqual(r.frame, WHOLE);
    assert.equal(r.areas.length, 0, `turned ${k}: nothing differs`);
    assert.equal(r.global, false);
  }
});

test('a copy that lines up as it is is not tried turned', () => {
  const r = run(A, render(f, WHOLE, 512, 384, { seed: 2 }));
  assert.equal(r.kind, 'same');
  assert.equal(r.turn, 0);
  // The turns cost three more searches; a copy that lines up at once skips them all.
  const plain = steps(A, render(f, WHOLE, 512, 384, { seed: 2 }));
  const turn = steps(A, turned(render(f, WHOLE, 512, 384, { seed: 2 }), 1));
  assert.ok(plain * 2 < turn, `${plain} steps as it is, ${turn} turned`);
});

test('a smaller turned copy is scaled, with its sides swapped back', () => {
  const B = turned(render(f, WHOLE, 256, 192, { seed: 5 }), 1);
  const r = run(A, B, { sizeA: { w: 4032, h: 3024 }, sizeB: { w: 810, h: 1080 } });
  assert.equal(r.kind, 'scaled');
  assert.equal(r.turn, 3);
  assert.equal(r.areas.length, 0);
  // The same size, turned, is the same picture, not a resize.
  const same = run(A, turned(A, 3), { sizeA: { w: 4032, h: 3024 }, sizeB: { w: 3024, h: 4032 } });
  assert.equal(same.kind, 'same');
  assert.equal(same.turn, 1);
});

test('a turned crop is found where it sits in this photo', () => {
  const rect = { x: 0.3, y: 0.1, w: 0.7, h: 0.7 };
  const r = run(A, turned(render(f, rect, 420, 315, { seed: 3 }), 3));
  assert.equal(r.kind, 'crop');
  assert.equal(r.turn, 1);
  const cell = 1 / ALIGN.grid;
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(r.frame[k] - rect[k]) <= cell + 1e-9, `${k}: ${r.frame[k]} vs ${rect[k]}`);
  assert.equal(r.areas.length, 0);
});

test('an edit in a turned copy is outlined where it is in this photo', () => {
  const B = render(f, WHOLE, 512, 384, { seed: 6 });
  // A 40 px grey square at (330, 110) of the upright picture.
  for (let y = 110; y < 150; y++) {
    for (let x = 330; x < 370; x++) {
      const i = (y * 512 + x) * 4;
      B.data[i] = 128; B.data[i + 1] = 128; B.data[i + 2] = 128;
    }
  }
  const r = run(A, turned(B, 2));
  assert.equal(r.kind, 'same');
  assert.equal(r.turn, 2);
  assert.ok(r.areas.length >= 1, 'an area differs');
  const a = r.areas[0];
  const cx = 350 / 512;
  const cy = 130 / 384;
  assert.ok(a.x0 <= cx && cx <= a.x1 && a.y0 <= cy && cy <= a.y1, `C1 ${JSON.stringify(a)} holds the square`);
});

test('a turned mirror image is named as both', () => {
  const r = run(A, turned(render(f, WHOLE, 512, 384, { flip: true, seed: 2 }), 1));
  assert.equal(r.kind, 'mirror');
  assert.equal(r.mirror, true);
  assert.equal(r.turn, 3);
  assert.equal(r.areas.length, 0);
});

test('an unrelated picture still does not line up, turned or not', () => {
  const r = run(A, render(scene(99), WHOLE, 384, 512, { seed: 9 }));
  assert.equal(r.kind, 'none');
  assert.equal(r.turn, 0);
  assert.equal(r.areas.length, 0);
});

test('turned copies compare a slice at a time too', async () => {
  const r = await runSliced(compareCopies(A, turned(A, 1)));
  assert.equal(r.kind, 'same');
  assert.equal(r.turn, 3);
});

// ---------- the words ----------

const base = {
  kind: 'same', turn: 0, mirror: false, frame: WHOLE, areas: [], global: false,
  sizeA: { w: 4032, h: 3024 }, sizeB: { w: 3024, h: 4032 }, meta: { rows: [], same: 0, unread: null },
  earlier: { which: null, reasons: [], points: { this: 0, other: 0 } },
};

test('a turned copy is worded as one', () => {
  const left = compareCard({ ...base, turn: 1 });
  assert.equal(left.status, 'ok');
  assert.equal(left.title, 'The same photo, turned.');
  assert.equal(left.sub, 'The other copy is turned a quarter turn to the left. Turning alone changes nothing in the picture. Apart from size and compression, nothing differs that this check can see.');
  assert.match(compareCard({ ...base, turn: 3 }).sub, /^The other copy is turned a quarter turn to the right\./);
  assert.match(compareCard({ ...base, turn: 2 }).sub, /^The other copy is turned upside down\./);

  const scaled = compareCard({ ...base, kind: 'scaled', turn: 3, sizeB: { w: 810, h: 1080 } });
  assert.equal(scaled.title, 'The same photo, turned.');
  assert.equal(scaled.status, 'info');
  assert.deepEqual(scaled.notes, ['The same picture at a different size (4032 × 3024 versus 810 × 1080).']);

  const crop = compareCard({ ...base, kind: 'crop', turn: 1, frame: { x: 0.3, y: 0, w: 0.7, h: 1 } });
  assert.equal(crop.title, 'A different crop.');
  assert.equal(crop.notes[0], 'The other copy is turned a quarter turn to the left. Turning alone changes nothing in the picture.');

  const areas = compareCard({ ...base, turn: 2, areas: [{ x0: 0.1, y0: 0.1, x1: 0.2, y1: 0.2, share: 0.01, blocks: 4 }] });
  assert.equal(areas.title, '1 area differs.');
  assert.deepEqual(areas.notes, ['The other copy is turned upside down. Turning alone changes nothing in the picture.']);

  const mirror = compareCard({ ...base, kind: 'mirror', mirror: true, turn: 3 });
  assert.equal(mirror.title, 'The other copy is the same picture, mirrored.');
  assert.match(mirror.sub, /^The other copy is turned a quarter turn to the right\./);

  // Not turned: the words are as before.
  assert.equal(compareCard(base).title, 'No edits found between the copies.');
  assert.doesNotMatch(compareCard({ ...base, kind: 'none', frame: null }).sub, /on its side/);
});

test('the photo’s label says the other copy is turned to match', () => {
  const cmp = (turn) => ({ busy: false, show: 'other', result: { ...base, turn } });
  assert.equal(compareCanvasText(cmp(1)), ', showing the other copy in its place, lined up on it and turned to match.');
  assert.equal(compareCanvasText(cmp(0)), ', showing the other copy in its place, lined up on it.');
});
