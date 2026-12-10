// Large photos (12 to 48 MP) on phones: the grain pass reads the photo in
// bands instead of holding it whole, gives the page a turn between bands,
// and gets the same answer as the one-piece pass; the screen draws pan and
// zoom frames from reduced copies, with the checkerboard made once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { measureGrain, runAuto } from '../src/auto.js';
import { analyzeGrain, grainGrid, grainRow, grainResult, toGrayClip } from '../src/grain.js';
import { toGray } from '../src/segments.js';

// The whole-image reference, with the same channel clipping measureGrain uses.
const grainOf = (rgba, w, h) => { const { gray, clip } = toGrayClip(rgba, w, h); return analyzeGrain(gray, w, h, clip); };
import { fitCanvas } from '../src/canvas.js';

// A synthetic photo: shading, fine noise, a few hard edges, clipped corners
// and one smooth patch with much less noise, so every branch of the grain
// pass has something to do.
function photo(w, h, seed = 7) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const quiet = x > w * 0.4 && x < w * 0.6 && y > h * 0.3 && y < h * 0.7;
      const edge = (Math.floor(x / 97) + Math.floor(y / 131)) % 5 === 0 ? 60 : 0;
      const base = 40 + (150 * x) / w + (30 * y) / h + edge;
      const n = (rnd() - 0.5) * (quiet ? 0.8 : 9);
      const i = (y * w + x) * 4;
      const v = x < 40 && y < 40 ? 255 : base + n;
      px[i] = v + 6; px[i + 1] = v; px[i + 2] = v - 9; px[i + 3] = 255;
    }
  }
  return px;
}

// A canvas stand-in over a fixed RGBA image. drawImage with a source
// rectangle copies rows of the image at 1:1, as the strip canvases use it;
// drawImage(img, 0, 0, w, h) stands for the browser's shrink and shows the
// image as it is (the test hands in an image of the shrunk size).
function fakeDocument(rgba, iw, { onRead = () => {} } = {}) {
  const canvases = [];
  const reads = [];
  const sizes = []; // each canvas's area when its context was taken
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      let sy = 0;
      const cv = {
        width: 0,
        height: 0,
        getContext() {
          sizes.push(cv.width * cv.height);
          return {
            clearRect() {},
            drawImage(img, ...a) { sy = a.length === 8 ? a[1] : 0; },
            getImageData(x, y, w, h) {
              assert.equal(x, 0);
              reads.push({ cv, w, h });
              onRead(cv, reads.length);
              const from = ((sy + y) * iw) * 4;
              return { data: rgba.subarray(from, from + w * h * 4) };
            },
          };
        },
      };
      canvases.push(cv);
      return cv;
    },
  };
  return { canvases, reads, sizes };
}

const same = (a, b) => {
  assert.equal(a.total, b.total);
  assert.equal(a.measured, b.measured);
  assert.equal(a.colour, b.colour);
  assert.equal(a.median, b.median);
  assert.equal(a.level, b.level);
  assert.deepEqual(a.blocks, b.blocks);
  assert.deepEqual(a.patches, b.patches);
};

test('grain measured row by row from partial strips matches the whole-image pass', () => {
  const w = 300, h = 260;
  const gray = toGray(photo(w, h), w, h);
  const whole = analyzeGrain(gray, w, h);
  const { cols, rows } = grainGrid(w, h);
  const blocks = [];
  let total = 0;
  for (let by = 0; by < rows; by++) {
    // Only the rows this block row reads, copied out on their own.
    const top = by * 32;
    const part = gray.slice(top * w, ((by + 1) * 32 + 5) * w);
    total += grainRow(part, w, top, by, cols, blocks);
  }
  same(grainResult(blocks, cols, rows, total), whole);
  assert.ok(whole.measured > 10 && whole.total > whole.measured);
});

test('a photo within the cap is read 1:1 in bands, never whole, with the same grain result', async () => {
  // 3000 x 1400: several bands of block rows.
  const w = 3000, h = 1400;
  const rgba = photo(w, h);
  const { canvases, reads } = fakeDocument(rgba, w);
  const fit = fitCanvas(w, h);
  assert.equal(fit.scale, 1);
  const got = await measureGrain({}, fit);
  same(got, grainOf(rgba, w, h));
  assert.ok(reads.length >= 4, `read in ${reads.length} bands`);
  for (const r of reads) assert.ok(r.w * r.h <= 1.1e6, `band of ${r.w} x ${r.h}`);
  for (const cv of canvases) assert.deepEqual([cv.width, cv.height], [0, 0], 'canvas released');
});

test('a photo over the cap is shrunk once and that copy read in bands', async () => {
  // Stands for a 48 MP photo shrunk to 16 MP: the image handed in is the
  // shrunk one, 2400 x 1800.
  const fw = 2400, fh = 1800;
  const rgba = photo(fw, fh, 3);
  const { canvases, reads } = fakeDocument(rgba, fw);
  const got = await measureGrain({}, { w: fw, h: fh, scale: 0.6 });
  same(got, grainOf(rgba, fw, fh));
  assert.equal(canvases.length, 1, 'one canvas, of the shrunk size');
  assert.ok(reads.length >= 3);
  for (const r of reads) assert.ok(r.w * r.h <= 1.1e6);
  assert.deepEqual([canvases[0].width, canvases[0].height], [0, 0]);
});

test('the grain pass hands the page back between bands and stops for a newer photo', async () => {
  const w = 3000, h = 1400;
  const rgba = photo(w, h);
  // Each band read takes longer than a slice, so every band ends with a turn
  // for the page; the result goes stale after the second read.
  const slow = () => { const t = Date.now(); while (Date.now() - t < 45); };
  const { reads } = fakeDocument(rgba, w, { onRead: slow });
  await assert.rejects(measureGrain({}, fitCanvas(w, h), () => reads.length >= 2), { message: 'superseded' });
  assert.equal(reads.length, 2, 'no band read after the photo changed');
});

test('runAuto on a 12 MP-shaped photo makes no canvas the size of the photo', async () => {
  const w = 3000, h = 1400;
  const rgba = photo(w, h);
  const { sizes } = fakeDocument(rgba, w);
  const res = await runAuto({}, w, h);
  assert.equal(res.grainFailed, false);
  same(res.grain, grainOf(rgba, w, h));
  assert.ok(sizes.length >= 2);
  for (const a of sizes) assert.ok(a > 0 && a <= 1.1e6, `canvas of ${a} px`);
});

// ---------- drawing on screen (lifted from src/app.js) ----------

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

function previewKit() {
  const code = [
    slice('const PREVIEW_PIXELS = ', '\n'),
    slice('const SCREEN_PIXELS = ', '\n'),
    slice('function previewSize(w, h, max) {', '\n}\n'),
    slice('function makePreview(img, w, h) {', '\n}\n'),
    slice('function photoFor(px) {', '\n}\n'),
  ].join('\n');
  const drawn = [];
  const document = {
    createElement: () => {
      const cv = { width: 0, height: 0 };
      cv.getContext = () => ({ drawImage: (from, x, y, w, h) => drawn.push({ from, to: cv, w, h }) });
      return cv;
    },
  };
  const state = {};
  const api = new Function('document', 'state', 'fitCanvas', 'MAX_CANVAS_PIXELS', 'MAX_CANVAS_SIDE', 'releaseCanvas',
    `${code}\nreturn { makePreview, photoFor };`)(document, state, fitCanvas, 16e6, 16384, () => {});
  return { ...api, state, drawn };
}

test('a 12 MP photo gets a screen-size copy, drawn while it is small on screen', () => {
  const { makePreview, photoFor, state, drawn } = previewKit();
  const img = { name: 'photo' };
  state.img = img;
  state.preview = makePreview(img, 4032, 3024);
  assert.equal(state.preview.length, 1);
  const [small] = state.preview;
  assert.ok(small.width * small.height <= 3e6 && small.width >= 1900, `${small.width} x ${small.height}`);
  assert.equal(drawn.length, 1);
  // A phone screen 1179 px across, fitted and zoomed in a little: the copy.
  assert.equal(photoFor(1179), small);
  assert.equal(photoFor(small.width), small);
  // Close zoom: the full photo.
  assert.equal(photoFor(small.width * 1.5), img);
  // Small photos draw as they are.
  assert.deepEqual(makePreview(img, 2000, 1500), []);
});

test('a 48 MP photo gets two copies, the smaller one made from the larger', () => {
  const { makePreview, photoFor, state, drawn } = previewKit();
  const img = { name: 'photo' };
  state.img = img;
  state.preview = makePreview(img, 8064, 6048);
  const [small, large] = state.preview;
  assert.ok(small.width < large.width);
  assert.ok(large.width * large.height <= 8e6 && small.width * small.height <= 3e6);
  assert.deepEqual(drawn.map((d) => [d.from, d.to]), [[img, large], [large, small]], 'the full photo is shrunk once');
  assert.equal(photoFor(1179), small);
  assert.equal(photoFor(small.width * 1.2), large);
  assert.equal(photoFor(large.width * 1.2), img);
});

test('pan and zoom frames reuse one checkerboard pattern', () => {
  const draw = slice('function draw() {', '\n}\n');
  assert.doesNotMatch(draw, /createPattern/);
  assert.match(draw, /ctx\.fillStyle = checkerPattern\(\);/);
  const code = slice('let checkerFill = null;', '\n}\n');
  let made = 0;
  const context = () => ({ createPattern: () => ({ n: ++made }) });
  const api = new Function('checkerTile', 'first', `let ctx = first;
    ${code}
    return { frame: () => checkerPattern(), swap: (c) => { ctx = c; } };`)(() => ({}), context());
  const first = api.frame();
  for (let i = 0; i < 60; i++) assert.equal(api.frame(), first);
  assert.equal(made, 1);
  api.swap(context());
  assert.notEqual(api.frame(), first, 'a new context gets its own pattern');
});
