// Very wide (or tall) photos: Chrome and Firefox refuse canvases with a side
// over 32,767 px, whatever their area. Stitched panoramas pass that width
// while staying under the 16 MP area cap, so the automatic pass must never
// make such a canvas: the line pass reads the photo in column tiles, and the
// grain pass measures a copy whose sides fit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAuto, lineGray, shrinker } from '../src/auto.js';
import { MAX_CANVAS_SIDE } from '../src/canvas.js';

const LIMIT = 32767;

// A synthetic iw x ih RGBA photo: shading plus fixed-seed noise.
function photo(iw, ih) {
  let s = 11;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const px = new Uint8ClampedArray(iw * ih * 4);
  for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) {
    const v = 60 + (120 * x) / iw + (y % 17) + (rnd() - 0.5) * 8;
    const i = (y * iw + x) * 4;
    px[i] = v + 5; px[i + 1] = v; px[i + 2] = v - 5; px[i + 3] = 255;
  }
  return px;
}

// A canvas stand-in that behaves like Chrome over the side limit (no
// context), and otherwise copies 1:1 source rectangles from `src`.
function fakeDocument(src, iw) {
  const made = [];
  globalThis.document = {
    createElement() {
      let buf = null, bw = 0;
      const cv = {
        width: 0,
        height: 0,
        getContext() {
          made.push([cv.width, cv.height]);
          if (cv.width > LIMIT || cv.height > LIMIT) return null;
          bw = cv.width;
          buf = new Uint8ClampedArray(cv.width * cv.height * 4);
          return {
            clearRect() { buf.fill(0); },
            drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh) {
              if (dw === undefined) { // scaled draw: a flat mid grey
                buf.fill(128);
                return;
              }
              assert.equal(sw, dw); assert.equal(sh, dh);
              for (let y = 0; y < sh; y++) {
                const from = ((sy + y) * iw + sx) * 4;
                buf.set(src.subarray(from, from + sw * 4), ((dy + y) * bw + dx) * 4);
              }
            },
            getImageData(x, y, w, h) {
              const out = new Uint8ClampedArray(w * h * 4);
              for (let r = 0; r < h; r++) out.set(buf.subarray(((y + r) * bw + x) * 4, ((y + r) * bw + x + w) * 4), r * w * 4);
              return { data: out };
            },
          };
        },
      };
      return cv;
    },
  };
  return made;
}

test('the side limit is the one Chrome and Firefox enforce', () => {
  assert.ok(MAX_CANVAS_SIDE <= LIMIT);
  assert.ok(MAX_CANVAS_SIDE >= 8192);
});

test('a 40,000 px wide panorama runs both passes without an oversized canvas', async () => {
  const iw = 40000, ih = 90;
  const made = fakeDocument(photo(iw, ih), iw);
  const res = await runAuto({}, iw, ih);
  assert.equal(res.linesFailed, false, 'line pass ran');
  assert.equal(res.grainFailed, false, 'grain pass ran');
  for (const [w, h] of made) assert.ok(w <= LIMIT && h <= LIMIT, `canvas ${w} x ${h}`);
  // The grain copy is reduced to fit, and maps back to the photo exactly.
  const g = res.grain;
  assert.ok(g.reduced);
  assert.ok(g.cols * 32 <= LIMIT);
  assert.ok(Math.abs(g.sx - g.sy) / g.sx < 0.05, 'shape kept');
  assert.ok(g.cols * 32 / g.sx <= iw, 'blocks map inside the photo');
});

test('a tall strip is read the same way', async () => {
  const iw = 6, ih = 40000;
  const made = fakeDocument(photo(iw, ih), iw);
  const res = await runAuto({}, iw, ih);
  assert.equal(res.grainFailed, false);
  for (const [w, h] of made) assert.ok(w <= LIMIT && h <= LIMIT, `canvas ${w} x ${h}`);
});

test('reading a wide photo in tiles gives the same working image, to the bit', async () => {
  const iw = 33000, ih = 24;
  const src = photo(iw, ih);
  fakeDocument(src, iw);
  const lw = 1024, lh = 1;
  const got = await lineGray({}, iw, ih, lw, lh);
  const ref = shrinker(iw, ih, lw, lh);
  ref.rows(src, 0, ih);
  assert.deepEqual(Array.from(got), Array.from(ref.result()));
});
