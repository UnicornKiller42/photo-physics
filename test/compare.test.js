// Compare with another copy (src/compare.js) on synthetic copies of one
// scene: the same picture, a JPEG-like re-save, a pasted square, crops both
// ways, a mirror, a smaller copy and an unrelated picture. The scene is a
// smooth function of position, so any crop or size of it can be drawn
// exactly; the copies are ImageData-like {data, width, height}.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCopies, alignCopies, channels, runNow, runSliced, metaDiff, earlierCopy, diffAreas, resample, ALIGN, MIN_SIDE, FLAT, spread } from '../src/compare.js';
import { ijgTable, IJG_LUMA, IJG_CHROMA, resampleArea } from '../src/metadata.js';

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
const clone = (img) => ({ data: new Uint8ClampedArray(img.data), width: img.width, height: img.height });

// ---------- a JPEG-like re-save: YCbCr, 4:2:0 chroma, 8 x 8 DCT quantised ----------

const C = Array.from({ length: 8 }, (_, k) => Array.from({ length: 8 }, (_, n) => (k === 0 ? Math.SQRT1_2 : 1) * 0.5 * Math.cos(((2 * n + 1) * k * Math.PI) / 16)));
function quantPlane(p, w, h, table) {
  const out = new Float32Array(p.length);
  const blk = new Float32Array(64);
  const co = new Float32Array(64);
  for (let by = 0; by < h; by += 8) {
    for (let bx = 0; bx < w; bx += 8) {
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) blk[y * 8 + x] = p[Math.min(h - 1, by + y) * w + Math.min(w - 1, bx + x)] - 128;
      for (let v = 0; v < 8; v++) {
        for (let u = 0; u < 8; u++) {
          let s = 0;
          for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) s += C[v][y] * C[u][x] * blk[y * 8 + x];
          const q = table[v * 8 + u];
          co[v * 8 + u] = Math.round(s / q) * q;
        }
      }
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          let s = 0;
          for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) s += C[v][y] * C[u][x] * co[v * 8 + u];
          if (by + y < h && bx + x < w) out[(by + y) * w + bx + x] = s + 128;
        }
      }
    }
  }
  return out;
}

function jpegLike(img, quality) {
  const { width: w, height: h, data } = img;
  const Y = new Float32Array(w * h);
  const hw = Math.ceil(w / 2);
  const hh = Math.ceil(h / 2);
  const Cb = new Float32Array(hw * hh);
  const Cr = new Float32Array(hw * hh);
  const n = new Float32Array(hw * hh);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      Y[y * w + x] = 0.299 * r + 0.587 * g + 0.114 * b;
      const j = (y >> 1) * hw + (x >> 1);
      Cb[j] += 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      Cr[j] += 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      n[j]++;
    }
  }
  for (let j = 0; j < n.length; j++) { Cb[j] /= n[j]; Cr[j] /= n[j]; }
  // The IJG tables are in natural (row-major) order, as quantPlane indexes them.
  const qy = quantPlane(Y, w, h, ijgTable(IJG_LUMA, quality));
  const qb = quantPlane(Cb, hw, hh, ijgTable(IJG_CHROMA, quality));
  const qr = quantPlane(Cr, hw, hh, ijgTable(IJG_CHROMA, quality));
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const yy = qy[y * w + x];
      const cb = qb[(y >> 1) * hw + (x >> 1)] - 128;
      const cr = qr[(y >> 1) * hw + (x >> 1)] - 128;
      out[i] = yy + 1.402 * cr;
      out[i + 1] = yy - 0.344136 * cb - 0.714136 * cr;
      out[i + 2] = yy + 1.772 * cb;
      out[i + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

// ---------- the cases ----------

const f = scene(7);
const A = render(f, WHOLE, 512, 384);
const run = (a, b, opts) => runNow(compareCopies(a, b, opts));

test('the same picture: lined up, nothing differs', () => {
  const r = run(A, clone(A));
  assert.equal(r.kind, 'same');
  assert.equal(r.areas.length, 0);
  assert.equal(r.global, false);
});

test('a JPEG-like re-save (quality 75, 4:2:0) is not flagged', () => {
  for (const q of [92, 75, 70]) {
    const r = run(A, jpegLike(A, q));
    assert.equal(r.kind, 'same', `quality ${q}`);
    assert.equal(r.areas.length, 0, `quality ${q}: no area differs (T ${r.T?.toFixed(2)})`);
    assert.equal(r.global, false, `quality ${q}`);
  }
});

test('a square pasted from elsewhere in the picture is found where it is', () => {
  const B = clone(A);
  // Copy-move: a 40 px square from (60, 260) pasted at (330, 110).
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const s = ((260 + y) * 512 + 60 + x) * 4;
      const d = ((110 + y) * 512 + 330 + x) * 4;
      for (let k = 0; k < 4; k++) B.data[d + k] = A.data[s + k];
    }
  }
  const r = run(A, jpegLike(B, 85));
  assert.equal(r.kind, 'same');
  assert.ok(r.areas.length >= 1, 'an area differs');
  const a = r.areas[0];
  const cx = (330 + 20) / 512;
  const cy = (110 + 20) / 384;
  assert.ok(a.x0 <= cx && cx <= a.x1 && a.y0 <= cy && cy <= a.y1, `C1 ${JSON.stringify(a)} holds the square`);
  assert.ok(a.x1 - a.x0 < 0.2 && a.y1 - a.y0 < 0.25, 'and is not much larger than it');
});

test('a 70% crop is found within one cell, in either direction', () => {
  const rect = { x: 0.3, y: 0.1, w: 0.7, h: 0.7 };
  const cell = 1 / ALIGN.grid;
  // The other copy is the crop, at its own pixel size.
  const B = render(f, rect, 420, 315, { seed: 3 });
  const r = run(A, B);
  assert.equal(r.kind, 'crop');
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(r.frame[k] - rect[k]) <= cell + 1e-9, `${k}: ${r.frame[k]} vs ${rect[k]}`);
  assert.equal(r.areas.length, 0, 'a clean crop has no differing areas');
  // This photo is the crop: the other copy's frame reaches past it.
  const r2 = run(B, A);
  assert.equal(r2.kind, 'crop');
  assert.ok(Math.abs(r2.frame.x + rect.x / rect.w) <= 2 * cell / rect.w, `x ${r2.frame.x}`);
  assert.ok(Math.abs(r2.frame.w - 1 / rect.w) <= 2 * cell / rect.w, `w ${r2.frame.w}`);
});

test('a crop to another shape (4:3 to square) is found too', () => {
  const rect = { x: 0.1, y: 0, w: 0.75, h: 1 };
  const B = render(f, rect, 300, 300, { seed: 4 });
  const r = run(A, B);
  assert.equal(r.kind, 'crop');
  const cell = 1 / ALIGN.grid;
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(r.frame[k] - rect[k]) <= cell + 1e-9, `${k}: ${r.frame[k]} vs ${rect[k]}`);
});

test('a smaller copy of the same picture is scaled, not edited', () => {
  const r = run(A, jpegLike(render(f, WHOLE, 256, 192, { seed: 5 }), 80), { sizeA: { w: 4032, h: 3024 }, sizeB: { w: 1080, h: 810 } });
  assert.equal(r.kind, 'scaled');
  assert.equal(r.areas.length, 0);
});

test('a mirrored copy is named as one', () => {
  const r = run(A, render(f, WHOLE, 512, 384, { flip: true }));
  assert.equal(r.kind, 'mirror');
  assert.equal(r.mirror, true);
  assert.equal(r.areas.length, 0);
});

test('an unrelated picture does not line up', () => {
  const r = run(A, render(scene(99), WHOLE, 512, 384, { seed: 9 }));
  assert.equal(r.kind, 'none');
  assert.equal(r.areas.length, 0);
  const r2 = run(A, render(scene(123), WHOLE, 400, 400, { seed: 9 }));
  assert.ok(r2.kind === 'none' || r2.kind === 'unsure', r2.kind);
});

test('a levels change (brighter, more contrast) is not an edit', () => {
  const B = clone(A);
  for (let i = 0; i < B.data.length; i += 4) for (let k = 0; k < 3; k++) B.data[i + k] = A.data[i + k] * 1.1 + 15;
  const r = run(A, jpegLike(B, 85));
  assert.equal(r.kind, 'same');
  assert.equal(r.areas.length, 0);
  assert.equal(r.global, false);
});

test('a slight even crop (3% all round) is a crop, not a picture full of edits', () => {
  const r = run(A, render(f, { x: 0.03, y: 0.03, w: 0.94, h: 0.94 }, 512, 384, { seed: 4 }));
  assert.equal(r.kind, 'crop');
  assert.ok(Math.abs(r.frame.x - 0.03) < 0.01 && Math.abs(r.frame.w - 0.94) < 0.01, JSON.stringify(r.frame));
  assert.equal(r.areas.length, 0);
});

test('resample gives the numbers resampleArea gives', () => {
  const c = channels(A);
  for (const [rect, ow, oh] of [[{ x: 0, y: 0, w: 512, h: 384 }, 256, 192], [{ x: 10.5, y: 3.25, w: 300.2, h: 200.7 }, 64, 43], [{ x: 0, y: 0, w: 512, h: 384 }, 700, 500]]) {
    const p = resample(c.y, c.w, c.h, rect, ow, oh);
    const q = resampleArea(c.y, c.w, c.h, rect, ow, oh);
    let worst = 0;
    for (let i = 0; i < p.length; i++) worst = Math.max(worst, Math.abs(p[i] - q[i]));
    assert.ok(worst < 1e-3, `largest difference ${worst}`);
  }
});

test('alignCopies works on channels alone', () => {
  const al = alignCopies(channels(A), channels(clone(A)));
  assert.equal(al.kind, 'same');
  assert.deepEqual(al.frame, WHOLE);
});

test('runSliced hands the page back and stops for a stale run', async () => {
  let yields = 0;
  function* steps() { for (let i = 0; i < 5; i++) { yields++; const t = Date.now(); while (Date.now() - t < 3); yield; } return 'done'; }
  assert.equal(await runSliced(steps(), () => false, 1), 'done');
  assert.equal(yields, 5);
  let stale = false;
  const p = runSliced(steps(), () => stale, 1);
  stale = true;
  assert.equal(await p, null);
});

// ---------- areas, metadata, which looks earlier ----------

test('diffAreas joins neighbours, drops weak lone blocks and ranks by excess', () => {
  const gw = 6;
  const gh = 4;
  const res = new Float32Array(gw * gh).fill(1);
  const flagged = new Uint8Array(gw * gh);
  const T = 4;
  for (const [i, v] of [[0, 5], [1, 6], [7, 5], [10, 5], [23, 20]]) { res[i] = v; flagged[i] = 1; }
  const a = diffAreas(flagged, gw, gh, res, T);
  assert.equal(a.length, 2, 'the weak lone block at 10 is dropped');
  assert.deepEqual([a[0].x0, a[0].y0, a[0].x1, a[0].y1], [5, 3, 6, 4], 'the strong lone block ranks first');
  assert.equal(a[1].blocks, 3);
});

const jpegInfo = (over = {}) => ({
  format: 'jpeg', width: 4032, height: 3024, bytes: 3_200_000, quality: { quality: 94, standard: false },
  exif: { make: 'Apple', model: 'iPhone 13', lens: 'iPhone 13 back camera', software: '17.1', dateTimeOriginal: '2024:06:05 09:39:00', gps: true, thumb: { width: 160, height: 120 } },
  xmp: null, c2pa: null, generators: [], editors: [], text: [], ...over,
});

test('metaDiff lists only the fields that differ, and counts the rest', () => {
  const a = jpegInfo();
  const b = jpegInfo({ bytes: 210_000, quality: { quality: 71, standard: true }, exif: null, editors: [] });
  const m = metaDiff(a, b, { a: { w: 4032, h: 3024 }, b: { w: 1080, h: 810 } });
  const labels = m.rows.map((r) => r[0]);
  assert.ok(labels.includes('Pixel size') && labels.includes('Camera') && labels.includes('GPS') && labels.includes('Quality'));
  assert.ok(!labels.includes('Format'), 'both JPEG');
  assert.equal(m.rows.find((r) => r[0] === 'GPS')[2], 'none');
  assert.ok(m.same >= 1);
  const u = metaDiff(a, null, { a: { w: 1, h: 1 }, b: { w: 2, h: 2 } });
  assert.equal(u.unread, 'other');
  assert.deepEqual(u.rows.map((r) => r[0]), ['Pixel size']);
});

test('earlierCopy names a copy only with a lead of two points', () => {
  const big = jpegInfo();
  const small = jpegInfo({ quality: { quality: 71, standard: true }, exif: null, editors: [{ name: 'photoshop' }] });
  const e = earlierCopy(small, big, { sizeA: { w: 1080, h: 810 }, sizeB: { w: 4032, h: 3024 }, kind: 'scaled' });
  assert.equal(e.which, 'other');
  assert.deepEqual(e.reasons, ['larger', 'camera', 'quality', 'noEditor']);
  const even = earlierCopy(big, big, { sizeA: { w: 100, h: 100 }, sizeB: { w: 100, h: 100 }, kind: 'same' });
  assert.equal(even.which, null);
  const one = earlierCopy(null, null, { sizeA: { w: 200, h: 100 }, sizeB: { w: 100, h: 100 }, kind: 'scaled' });
  assert.equal(one.which, null, 'one point is not enough');
  const crop = earlierCopy(null, null, { sizeA: { w: 200, h: 200 }, sizeB: { w: 100, h: 100 }, kind: 'crop', frame: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 } });
  assert.equal(crop.which, 'this');
  assert.deepEqual(crop.reasons, ['larger', 'more']);
});

// ---------- pictures too small or too plain to compare ----------

const flat = (w, h, rgb) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return { data, width: w, height: h };
};

test('two flat pictures of different colours are not called the same', () => {
  const r = run(flat(64, 48, [200, 30, 30]), flat(64, 48, [30, 30, 200]));
  assert.equal(r.kind, 'unsure');
  assert.equal(r.flat, 'both');
  assert.equal(r.areas.length, 0);
  assert.ok(spread(channels(flat(64, 48, [200, 30, 30]))) < FLAT);
  assert.ok(spread(channels(A)) > 10 * FLAT, 'a real scene is far from flat');
});

test('a flat copy against a real one says which copy is flat', () => {
  assert.equal(run(A, flat(512, 384, [120, 120, 120])).flat, 'other');
  assert.equal(run(flat(512, 384, [120, 120, 120]), A).flat, 'this');
  assert.equal(run(A, clone(A)).flat, null);
});

test('tiny pictures are too small to compare, even identical ones', () => {
  const r = run(flat(1, 1, [9, 9, 9]), flat(1, 1, [9, 9, 9]));
  assert.equal(r.kind, 'small');
  assert.equal(r.small, 'both');
  assert.ok(r.meta, 'the files are still compared');
  const tiny = render(f, WHOLE, MIN_SIDE - 1, MIN_SIDE - 1);
  assert.equal(run(A, tiny).small, 'other');
  assert.equal(run(tiny, A).small, 'this');
  // At the minimum a textured picture still lines up.
  const least = render(f, WHOLE, Math.round((MIN_SIDE * 4) / 3), MIN_SIDE);
  assert.equal(run(least, clone(least)).kind, 'same');
});

test('a mirrored copy with thin bars is framed by its picture area, not stretched', () => {
  // The whole scene, flipped, with 2-pixel black bars above and below: thin
  // enough that the shapes still pass as the same, about 1% taller.
  const ph = 383;
  const pic = render(f, WHOLE, 512, ph, { flip: true });
  const bar = 2;
  const H = ph + 2 * bar;
  const data = new Uint8ClampedArray(512 * H * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  data.set(pic.data, 512 * bar * 4);
  const r = run(A, { data, width: 512, height: H });
  assert.equal(r.kind, 'mirror');
  assert.equal(r.mirror, true);
  // b's whole canvas, bars included, reaches just past a's top and bottom.
  const want = { x: 0, y: -bar / ph, w: 1, h: H / ph };
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(r.frame[k] - want[k]) < 1e-9, `${k}: ${r.frame[k]} vs ${want[k]}`);
  assert.ok(r.frame.h > 1.01, 'not squeezed onto the whole of this photo');
});
