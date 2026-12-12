// Degenerate pictures through the automatic pass: images of a pixel or a
// line, flat colours with and without a trace of noise, a pure ramp, a
// perfect checkerboard, a single hard edge, a fully transparent PNG, and
// the largest photo the app reads at extreme aspect ratios. None may give
// NaN or Infinity, throw, hang, or a confident finding about nothing: a
// flat or tiny image must come out as "too little to check".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { runAuto, grainFit } from '../src/auto.js';
import { toGray, detectSegments } from '../src/segments.js';
import { groupByVanishingPoint, autoHorizon } from '../src/vanish.js';
import { analyzeGroup, analyzeHorizon } from '../src/perspective.js';
import { analyzeGrain, toGrayClip, sigmaText } from '../src/grain.js';
import { measureDistortion } from '../src/lens.js';
import { overall, tested } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } from '../src/canvas.js';

const HORIZON = ['none', 'need-more', 'no-test', 'ok', 'bad'];
const GROUP = ['need-more', 'ok', 'bad'];
const LEVELS = ['none', 'clean', 'low', 'grainy'];
const LENS = ['ok', 'info'];
const CARD = ['bad', 'lead', 'ok', 'info'];

// The checklist waits for a frame between stages; without one it waits
// 100 ms per stage. A frame at once keeps the timings below about the work.
let raf;
before(() => { raf = globalThis.requestAnimationFrame; globalThis.requestAnimationFrame = (f) => setTimeout(f, 0); });
after(() => { globalThis.requestAnimationFrame = raf; delete globalThis.document; });

/** Every number in o (typed arrays aside: pixel buffers), with its path. */
function nonFinite(o, path = 'result', seen = new Set(), out = []) {
  if (typeof o === 'number') { if (!Number.isFinite(o)) out.push(`${path} = ${o}`); return out; }
  if (!o || typeof o !== 'object' || seen.has(o) || ArrayBuffer.isView(o)) return out;
  seen.add(o);
  for (const k of Object.keys(o)) nonFinite(o[k], `${path}.${k}`, seen, out);
  return out;
}
const assertFinite = (o, what) => { const bad = nonFinite(o); assert.deepEqual(bad, [], `${what}: ${bad.slice(0, 4).join(', ')}`); };

// A canvas stand-in over one RGBA image: a source rectangle is copied at
// 1:1, as the strip canvases use it; a draw to a size (the grain pass's
// reduced copy) takes the nearest pixel.
function serve(src, iw, ih) {
  globalThis.document = {
    createElement() {
      let buf = null, bw = 0;
      const cv = {
        width: 0,
        height: 0,
        getContext() {
          bw = cv.width;
          buf = new Uint8ClampedArray(cv.width * cv.height * 4);
          return {
            clearRect() { buf.fill(0); },
            drawImage(img, ...a) {
              if (a.length === 8) {
                const [sx, sy, sw, sh, dx, dy] = a;
                for (let y = 0; y < sh; y++) {
                  const from = ((sy + y) * iw + sx) * 4;
                  buf.set(src.subarray(from, from + sw * 4), ((dy + y) * bw + dx) * 4);
                }
                return;
              }
              const [, , dw, dh] = a;
              for (let y = 0; y < dh; y++) {
                const sy = Math.min(ih - 1, Math.floor((y * ih) / dh));
                for (let x = 0; x < dw; x++) {
                  const sx = Math.min(iw - 1, Math.floor((x * iw) / dw));
                  buf.set(src.subarray((sy * iw + sx) * 4, (sy * iw + sx) * 4 + 4), (y * bw + x) * 4);
                }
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
}

/** An ImageData-like w x h image; f(x, y) gives a grey level or [r, g, b, a]. */
function image(width, height, f) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = f(x, y), i = (y * width + x) * 4;
      if (Array.isArray(v)) data.set(v, i);
      else { data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255; }
    }
  }
  return { width, height, data };
}

let seed = 5;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
// Tiny uniform noise: half the pixels one level off the flat colour.
const speck = (v) => () => v + (rnd() < 0.5 ? 0 : v > 128 ? -1 : 1);
const checker = (c) => (x, y) => (((Math.floor(x / c) + Math.floor(y / c)) & 1) ? 230 : 25);

/**
 * The finding items the app builds from an automatic result (autoItems in
 * app.js, which is not exported), reduced to what decides the cards and
 * the summary: each check's status and key, and every number it shows.
 */
function items(res) {
  const out = [];
  if (!res.groups.length) out.push({ check: 'perspective', key: 'none', status: 'info' });
  else if (res.horizon.flagged.length) {
    const e = res.horizon.errors[res.horizon.flat.indexOf(res.horizon.flagged[0])];
    out.push({ check: 'perspective', key: 'flag', status: 'lead', data: { err: e }, text: e.toFixed(1) });
  } else if (res.horizon.status === 'ok') out.push({ check: 'perspective', key: 'ok', status: 'ok' });
  else out.push({ check: 'perspective', key: 'nohz', status: 'info', text: `${res.groups.length} ${res.segCount}` });
  const L = res.lens;
  if (L && res.groups.length && L.measured) {
    out.push({ check: 'perspective', key: 'lens', status: 'info', data: { measured: true, corrected: !!L.corrected }, text: `${L.lines} ${L.k1.toFixed(3)} ${L.sigma.toFixed(3)} ${(L.bow * 100).toFixed(1)}` });
  }
  for (const r of res.horizon.regions || []) out.push({ check: 'perspective', key: 'region', status: 'lead', text: `${Math.min(...r.errors).toFixed(0)} ${[r.x0, r.y0, r.x1, r.y1].join(' ')}` });
  const g = res.grain;
  if (g) {
    const key = g.level === 'low' ? 'level-fairly' : `level-${g.level}`;
    out.push({ check: 'grain', key, status: 'info', data: { why: 'texture' }, text: g.median == null ? '' : sigmaText(g.median) });
    for (const p of g.patches) out.push({ check: 'grain', key: 'patch', status: 'lead', text: `${p.blocks}` });
  }
  return out;
}

/** runAuto on one image, timed, with what every result must satisfy. */
async function check(img, limitMs = 1000) {
  serve(img.data, img.width, img.height);
  const t = performance.now();
  const res = await runAuto({}, img.width, img.height);
  const ms = performance.now() - t;
  assert.ok(ms < limitMs, `took ${ms.toFixed(0)} ms`);
  assert.equal(res.linesFailed, false, 'line pass ran');
  assert.equal(res.grainFailed, false, 'grain pass ran');
  assertFinite({ ...res, grain: res.grain && { ...res.grain } }, 'result');
  assert.ok(HORIZON.includes(res.horizon.status), res.horizon.status);
  assert.ok(LEVELS.includes(res.grain.level), res.grain.level);
  assert.ok(LENS.includes(res.lens.status), res.lens.status);
  const its = items(res);
  for (const it of its) assert.doesNotMatch(it.text || '', /NaN|Infinity|undefined/, `${it.key}: ${it.text}`);
  for (const id of ['perspective', 'grain']) {
    const card = plainCard(id, its.filter((x) => x.check === id));
    assert.ok(CARD.includes(card.status), card.status);
    assert.doesNotMatch(`${card.summary} ${card.body.join(' ')}`, /NaN|Infinity|undefined/);
  }
  const sum = overall(its);
  assert.ok(CARD.includes(sum.status), sum.status);
  return { res, its, sum, ms };
}

/** A picture with nothing in it: no lines, no grain, "too little to check". */
function nothing({ res, its, sum }, what) {
  assert.equal(res.groups.length, 0, `${what}: line groups`);
  assert.ok(!['ok', 'bad'].includes(res.horizon.status), `${what}: horizon ${res.horizon.status}`);
  assert.equal(res.lens.measured, false, `${what}: lens`);
  assert.equal(res.grain.level, 'none', `${what}: grain ${res.grain.level} σ ${res.grain.median}`);
  assert.equal(res.grain.patches.length, 0, `${what}: grain patches`);
  assert.equal(tested(its), false, `${what}: counted as tested`);
  assert.equal(sum.title, 'Too little to check', `${what}: ${sum.title}`);
}

// ---------- tiny images ----------

for (const [w, h] of [[1, 1], [1, 7], [7, 1], [1, 3000], [3000, 1], [2, 2], [3, 3], [37, 37]]) {
  test(`a ${w} x ${h} image is too little to check`, async () => {
    nothing(await check(image(w, h, () => 128)), `${w}x${h} grey`);
    nothing(await check(image(w, h, checker(1))), `${w}x${h} checker`);
  });
}

test('the pure modules take 1 x 1 to 3 x 3 images, a single row and a single column', () => {
  for (const [w, h] of [[1, 1], [1, 2], [2, 1], [2, 2], [3, 3], [1, 64], [64, 1], [5, 40]]) {
    for (const f of [() => 128, () => 0, checker(1), (x, y) => (x + y) * 40]) {
      const img = image(w, h, f);
      const gray = toGray(img.data, w, h);
      const segs = detectSegments(gray, w, h);
      assert.deepEqual(segs, [], `${w}x${h}`);
      const lens = measureDistortion(segs, w, h, { gray });
      assertFinite(lens, 'lens');
      assert.equal(lens.measured, false);
      const groups = groupByVanishingPoint(segs, w, h);
      assert.deepEqual(groups, []);
      const hz = autoHorizon(groups, w, h);
      assert.ok(HORIZON.includes(hz.status));
      const { gray: g2, clip } = toGrayClip(img.data, w, h);
      const grain = analyzeGrain(g2, w, h, clip);
      assertFinite(grain, 'grain');
      assert.equal(grain.level, 'none');
    }
  }
});

// ---------- flat colours ----------

for (const [name, v] of [['black', 0], ['white', 255], ['mid grey', 128], ['dark grey', 20], ['red', [200, 30, 30, 255]]]) {
  test(`an all-${name} image is too little to check`, async () => {
    nothing(await check(image(400, 300, () => v)), name);
  });
}

test('flat black or white with a trace of noise is still too little to check', async () => {
  nothing(await check(image(400, 300, speck(0))), 'black + noise');
  nothing(await check(image(400, 300, speck(255))), 'white + noise');
});

test('flat mid grey with a trace of noise measures that noise, and judges nothing else', async () => {
  // A level of noise in half the pixels is grain the check can measure
  // (σ about 0.5): it reports it as a note, as it would for a blank wall.
  const { res, sum } = await check(image(400, 300, speck(128)));
  assert.equal(res.groups.length, 0);
  assert.equal(res.lens.measured, false);
  assert.ok(['clean', 'low'].includes(res.grain.level));
  assert.ok(res.grain.median > 0 && res.grain.median < 1);
  assert.equal(res.grain.patches.length, 0);
  assert.notEqual(sum.status, 'bad');
  assert.notEqual(sum.status, 'lead');
});

// ---------- ramps, checkerboards, one edge ----------

test('a ramp along one axis is too little to check, not very clean grain', async () => {
  nothing(await check(image(400, 300, (x) => (x * 255) / 399)), 'ramp across');
  nothing(await check(image(400, 300, (x, y) => (y * 255) / 299)), 'ramp down');
  nothing(await check(image(400, 300, (x) => Math.min(255, x * 8))), 'steep ramp');
});

test('a diagonal ramp finds no lines and no lead', async () => {
  // Rounding a diagonal ramp to 8 bits leaves a faint pattern the grain
  // check reads as very clean grain (σ just under 0.5), the same as a
  // denoised photo's sky: only a note, never a lead.
  const { res, sum } = await check(image(400, 300, (x, y) => ((x + y) * 255) / 698));
  assert.equal(res.groups.length, 0);
  assert.equal(res.grain.patches.length, 0);
  assert.ok(res.grain.median < 0.5);
  assert.notEqual(sum.status, 'bad');
  assert.notEqual(sum.status, 'lead');
});

test('a fine checkerboard is not read as camera grain', async () => {
  // Squares of 1 or 2 pixels repeat every 4 pixels, so the 4-pixel slope
  // test sees them as smooth; their pixel-to-pixel steps are huge.
  for (const c of [1, 2, 3, 4, 8]) nothing(await check(image(400, 300, checker(c))), `checker ${c}`);
});

test('a coarse checkerboard gives straight edges, but no horizon test and no lead', async () => {
  for (const c of [32, 50]) {
    const { res, sum } = await check(image(400, 300, checker(c)));
    assert.ok(res.segCount > 0);
    // Two directions only, both parallel in the image: nothing to test.
    assert.ok(!['ok', 'bad'].includes(res.horizon.status), res.horizon.status);
    assert.deepEqual(res.horizon.flagged, []);
    assert.deepEqual(res.horizon.regions, []);
    assert.equal(res.grain.level, 'none');
    assert.equal(sum.title, 'Too little to check');
  }
});

test('a single hard edge is too little to check', async () => {
  nothing(await check(image(400, 300, (x) => (x < 200 ? 40 : 200))), 'upright edge');
  nothing(await check(image(400, 300, (x, y) => (x * 3 < y * 4 ? 40 : 200))), 'slanted edge');
});

test('line groups from degenerate images check cleanly by hand too', () => {
  for (const f of [checker(32), (x) => (x < 200 ? 40 : 200)]) {
    const img = image(400, 300, f);
    const segs = detectSegments(toGray(img.data, 400, 300), 400, 300);
    const groups = groupByVanishingPoint(segs, 400, 300);
    // At most 30 lines, as a hand-marked group holds (LIMITS in report.js).
    for (const g of [...groups, { segments: segs }]) {
      const r = analyzeGroup(g.segments.slice(0, 30), 400, 300);
      assert.ok(GROUP.includes(r.status), r.status);
      assertFinite(r, 'group');
    }
    const hz = analyzeHorizon(groups.map((g) => g.vph), 400, 300);
    assert.ok(GROUP.includes(hz.status), hz.status);
    assertFinite(hz, 'horizon');
  }
  // One segment, three copies of it, and points on one line.
  const s = (ax, ay, bx, by) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
  for (const segs of [[], [s(0, 0, 1, 1)], [s(0, 0, 9, 0), s(0, 0, 9, 0), s(0, 0, 9, 0)], [s(0, 0, 0, 0), s(0, 0, 0, 0), s(0, 0, 0, 0)]]) {
    for (const [w, h] of [[1, 1], [20, 20]]) {
      const r = analyzeGroup(segs, w, h);
      assert.equal(r.status, 'need-more');
      assertFinite(r, 'group');
    }
  }
});

// ---------- transparent PNG ----------

test('a fully transparent image is too little to check', async () => {
  // Browsers hand back transparent pixels as 0, 0, 0, 0; a file can also
  // keep a colour under alpha 0. The checks read colour only.
  nothing(await check(image(400, 300, () => [0, 0, 0, 0])), 'transparent black');
  nothing(await check(image(400, 300, () => [128, 128, 128, 0])), 'transparent grey');
  nothing(await check(image(400, 300, () => [255, 255, 255, 0])), 'transparent white');
  nothing(await check(image(400, 300, () => [Math.floor(rnd() * 256), Math.floor(rnd() * 256), Math.floor(rnd() * 256), 0])), 'transparent noise');
});

// ---------- the largest photos ----------

test('the grain size of extreme photos stays within the canvas limits, finite', () => {
  for (const [w, h] of [[16000, 1000], [1000, 16000], [MAX_CANVAS_SIDE, 976], [40000, 400], [400, 40000], [1, 16e6], [16e6, 1], [1, 1], [8000, 8000]]) {
    const fit = grainFit(w, h);
    assertFinite(fit, `${w}x${h}`);
    assert.ok(fit.w >= 1 && fit.h >= 1 && Number.isInteger(fit.w) && Number.isInteger(fit.h), `${w}x${h}: ${fit.w}x${fit.h}`);
    assert.ok(fit.w * fit.h <= MAX_CANVAS_PIXELS, `${w}x${h}: ${fit.w}x${fit.h}`);
    assert.ok(fit.w <= MAX_CANVAS_SIDE && fit.h <= MAX_CANVAS_SIDE, `${w}x${h}: ${fit.w}x${fit.h}`);
    assert.ok(fit.sx > 0 && fit.sx <= 1 && fit.sy > 0 && fit.sy <= 1);
  }
});

// One full run each: 16 MP, the most the app reads at 1:1.
for (const [w, h] of [[16000, 1000], [1000, 16000]]) {
  test(`a flat ${w} x ${h} photo (16 MP) is read whole, quickly, and is too little to check`, async (t) => {
    assert.equal(w * h, MAX_CANVAS_PIXELS);
    const data = new Uint8ClampedArray(w * h * 4).fill(128);
    // About 450 ms on a quiet laptop; the cap leaves room for a busy one.
    const out = await check({ width: w, height: h, data }, 6000);
    t.diagnostic(`runAuto took ${out.ms.toFixed(0)} ms`);
    assert.equal(out.res.grain.reduced, false);
    nothing(out, `${w}x${h}`);
  });
}
