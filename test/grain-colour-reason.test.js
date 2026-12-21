// When too little grain is measured, the reason names what was skipped. A
// frame-filling saturated red sign has a mid-tone grey level, so it is not
// too dark or too bright: its blocks are skipped because the red channel sits
// at 255. The Grain card, the plain card and the Smooth areas row say the
// colours are too strong, and a dark photo still says too dark or too bright.
// app.js pieces are lifted from its source, as in grain-stats-why.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeGrain, grainGrid, grainRow, grainResult, toGrayClip, sigmaText } from '../src/grain.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// A seeded Gaussian, so every run sees the same grain.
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

/** An RGBA image, every pixel [r, g, b] = px(g) from a noise source. */
function rgba(px, seed) {
  const g = noise(seed);
  const d = new Uint8ClampedArray(W * H * 4);
  for (let j = 0; j < d.length; j += 4) {
    const [r, gg, b] = px(g);
    d[j] = byte(r); d[j + 1] = byte(gg); d[j + 2] = byte(b); d[j + 3] = 255;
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

function smoothRow(grain) {
  const code = slice('function statRows(el, rows) {', '\n}\n') + '\n' + slice('function renderGrainCard() {', '\n}\n');
  const el = { textContent: '', kids: [], append(...k) { this.kids.push(...k); } };
  const document = { createElement: () => ({ textContent: '' }) };
  new Function('state', '$', 'document', 'sigmaText', `${code}\nrenderGrainCard();`)(
    { auto: { grain } }, () => el, document, sigmaText);
  for (let i = 0; i < el.kids.length; i += 2) if (el.kids[i].textContent === 'Smooth areas') return el.kids[i + 1].textContent;
  assert.fail('no Smooth areas row');
}

// Saturated red, about (255, 120, 60) with noise: R pinned at 255, grey about 153.
const redSign = rgba((g) => [262 + 3 * g(), 120 + 3 * g(), 60 + 3 * g()], 13);
// A dark photo: grey about 5, nothing blown in any channel but black.
const dark = rgba((g) => { const v = 5 + 2 * g(); return [v, v, v]; }, 17);

test('a frame-filling red sign is skipped for its colour, not for being dark or bright', () => {
  const { gray } = toGrayClip(redSign, W, H);
  const mean = gray.reduce((a, b) => a + b, 0) / gray.length;
  assert.ok(mean > 120 && mean < 190, `grey level ${mean.toFixed(0)} is mid-tone`);
  const gr = grainOf(redSign);
  assert.equal(gr.level, 'none');
  assert.equal(gr.total, 0);
  assert.equal(gr.colour, gr.cols * gr.rows, 'every block skipped for colour');

  const items = grainItems(gr);
  assert.equal(items[0].data.why, 'colour');
  assert.match(items[0].text, /colours too strong/);
  assert.ok(!/too dark or too bright/.test(items[0].text), items[0].text);
  const card = plainCard('grain', items);
  assert.equal(card.summary, 'Colours too strong to measure.');
  assert.match(card.body.join(' '), /colours too strong to keep grain/);
  assert.ok(!/black shadows/.test(card.body.join(' ')));
  assert.equal(smoothRow(gr), 'colours too strong to measure');
});

test('a dark photo still says too dark or too bright', () => {
  const gr = grainOf(dark);
  assert.equal(gr.level, 'none');
  assert.equal(gr.colour, 0);
  const items = grainItems(gr);
  assert.equal(items[0].data.why, 'clipped');
  assert.match(items[0].text, /too dark or too bright/);
  assert.equal(plainCard('grain', items).summary, 'Too dark or too bright to measure.');
  assert.equal(smoothRow(gr), 'too dark or too bright to measure');
});

test('half dark, half red names both', () => {
  // Top half dark, bottom half the red sign: neither kind is twice the other.
  const img = new Uint8ClampedArray(redSign);
  img.set(dark.subarray(0, (H / 2) * W * 4));
  const gr = grainOf(img);
  assert.equal(gr.level, 'none');
  const skipped = gr.cols * gr.rows - gr.total;
  assert.ok(gr.colour > 0 && skipped - gr.colour > 0);
  const items = grainItems(gr);
  assert.equal(items[0].data.why, 'mixed');
  assert.match(items[0].text, /too dark, too bright or too strongly coloured/);
  assert.equal(plainCard('grain', items).summary, 'Too dark, too bright or too strongly coloured to measure.');
  assert.equal(smoothRow(gr), 'too dark, too bright or too strongly coloured to measure');
});

test('the colour count comes out the same row by row and without the mask is zero', () => {
  const { gray, clip } = toGrayClip(redSign, W, H);
  const { cols, rows } = grainGrid(W, H);
  const blocks = [], skips = { colour: 0 };
  let total = 0;
  for (let by = 0; by < rows; by++) total += grainRow(gray, W, 0, by, cols, blocks, clip, skips);
  assert.deepEqual(grainResult(blocks, cols, rows, total, skips.colour), grainOf(redSign));
  // Grey alone: the sign is mid-tone, so nothing is skipped and no colour counted.
  const grey = analyzeGrain(gray, W, H);
  assert.equal(grey.colour, 0);
  assert.equal(grey.total, cols * rows);
});
