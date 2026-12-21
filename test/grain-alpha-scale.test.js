// Two Grain card edge cases.
//
// A cut-out PNG (a product or person on a transparent background) reads back
// from the canvas with its transparent pixels as black (0, 0, 0, 0). Those
// blocks counted as "too dark", so the card said most of the photo was black
// shadows or blown highlights. Transparent pixels are not part of the photo:
// blocks holding any are left out (a semi-transparent pixel's colour is
// rounded by the browser, so its grain can't be trusted either) and counted
// apart, and the reason is given for the opaque part only.
//
// A photo just over 16 MP is measured at a scale like 0.996. The finding and
// the plain card say 99% size, but the Details row rounded to "100% size",
// claiming a full-size measurement that didn't happen.
//
// app.js pieces are lifted from its source, as in grain-colour-reason.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeGrain, toGrayClip, sigmaText } from '../src/grain.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

function noise(seed = 13) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647; const u = s / 2147483647 || 1e-9;
    s = (s * 16807) % 2147483647; const v = s / 2147483647;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

const W = 646, H = 486;
const byte = (v) => Math.max(0, Math.min(255, Math.round(v)));

/** Grey 120 with camera-like grain where alpha(x, y) > 0; (0, 0, 0, 0) elsewhere,
 *  as getImageData returns a transparent pixel. */
function cutout(alpha, seed = 5) {
  const g = noise(seed);
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const j = (y * W + x) * 4, a = alpha(x, y);
    const v = byte(120 + 3 * g());
    if (a > 0) { d[j] = v; d[j + 1] = v; d[j + 2] = v; d[j + 3] = a; }
  }
  return d;
}

const grainOf = (img) => { const { gray, clip } = toGrayClip(img, W, H); return analyzeGrain(gray, W, H, clip); };

function grainItems(grain) {
  const code = slice('const REGION_WHY =', '\n  return items;\n}\n');
  const run = new Function('state', 'sigmaText', 'BLOCK', `
    const joinList = (x) => x.join(', ');
    const groupBox = () => null;
    const lensItem = () => null;
    const grainBox = () => [0, 0, 1, 1];
    ${code}
    return autoItems();
  `);
  const state = { auto: { groups: [], linesFailed: true, horizon: { regions: [] }, grain }, autoStrict: null };
  return run(state, sigmaText, 32).filter((x) => x.check === 'grain');
}

function grainCardRows(grain) {
  const code = slice('function statRows(el, rows) {', '\n}\n') + '\n' + slice('function renderGrainCard() {', '\n}\n');
  const el = { textContent: '', kids: [], append(...k) { this.kids.push(...k); }, parentElement: { querySelector: () => null } };
  const document = { createElement: () => ({ textContent: '' }) };
  new Function('state', '$', 'document', 'sigmaText', `${code}\nrenderGrainCard();`)(
    { auto: { grain } }, () => el, document, sigmaText);
  const rows = {};
  for (let i = 0; i < el.kids.length; i += 2) rows[el.kids[i].textContent] = el.kids[i + 1].textContent;
  return rows;
}

// A small opaque subject (4 x 3 blocks) on a transparent background.
const subject = cutout((x, y) => (x >= 1 + 32 && x < 1 + 5 * 32 && y >= 1 + 32 && y < 1 + 4 * 32 ? 255 : 0));

test('a cut-out on a transparent background is not called too dark or too bright', () => {
  const gr = grainOf(subject);
  assert.equal(gr.level, 'none');
  const items = grainItems(gr);
  const lvl = items.find((x) => x.key === 'level-none');
  assert.notEqual(lvl.data.why, 'clipped');
  assert.doesNotMatch(lvl.text, /too dark|too bright/);
  assert.doesNotMatch(plainCard('grain', items).summary, /dark|bright/);
  assert.doesNotMatch(grainCardRows(gr)['Smooth areas'], /dark|bright/);
});

test('transparent blocks are counted apart, not as measured or clipped', () => {
  const gr = grainOf(subject);
  const { cols, rows } = gr;
  // The 12 opaque blocks count (those at the subject's edge read past it and
  // are not smooth); every other block is transparent.
  assert.equal(gr.total, 12);
  assert.ok(gr.measured > 0 && gr.measured <= 12);
  assert.equal(gr.clear, cols * rows - 12);
});

test('a semi-transparent area is not measured as grain', () => {
  // The whole frame at alpha 200: the browser rounds each colour, so the
  // grain read back is not the photo's.
  const gr = grainOf(cutout(() => 200));
  assert.equal(gr.measured, 0);
  assert.equal(gr.clear, gr.cols * gr.rows);
});

test('an opaque photo is measured as before, with nothing counted as transparent', () => {
  const gr = grainOf(cutout(() => 255));
  assert.equal(gr.clear, 0);
  assert.equal(gr.level, 'grainy');
});

test('a reduced measurement is never shown as 100% size in the Details rows', () => {
  // 16.1 MP: scale 0.996, the case autoItems already keeps at 99%.
  const gr = { ...grainOf(cutout(() => 255)), level: 'clean', reduced: true, scale: 0.996 };
  const lvl = grainItems(gr).find((x) => x.key?.startsWith('level-'));
  assert.equal(lvl.data.shrunk, 99);
  assert.equal(grainCardRows(gr)['Measured at'], '99% size');
});

test('a full-size measurement shows no Measured at row', () => {
  const gr = { ...grainOf(cutout(() => 255)), reduced: false, scale: 1 };
  assert.equal(grainCardRows(gr)['Measured at'], undefined);
});
