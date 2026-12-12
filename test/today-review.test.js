// Review of the day's report wording: the saved report names the browser
// that made it, not "this browser", since its reader may use another one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overall } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { notChecked } from '../src/report.js';
import { analyzeGrain, toGrayClip, grainResult } from '../src/grain.js';

const NO_EDGES = { check: 'perspective', key: 'none', status: 'info', text: 'Perspective: no straight edges.' };
const NO_GRAIN = { check: 'grain', key: 'level-none', status: 'info', data: { why: 'texture' }, text: 'Grain: too few smooth areas.' };
const AI_NO = { check: 'ai', key: 'unsupported', status: 'info', text: 'AI generation: not checked.' };

test('too little to check with an unsupported AI check: the report names the browser used, as its AI row does', () => {
  const o = overall([NO_EDGES, NO_GRAIN, AI_NO]);
  assert.equal(o.title, 'Too little to check');
  // The screen is read in the browser itself.
  assert.match(o.sub, /can't run in this browser/);
  // The report is not: its summary must agree with its AI row and its
  // not-checked line.
  const row = plainCard('ai', [AI_NO]).print;
  const line = notChecked([{ id: 'ai', items: [AI_NO], print: row }]);
  assert.match(row, /browser used/);
  assert.match(line, /browser used/);
  assert.doesNotMatch(o.print, /this browser/);
  assert.equal(o.print, "The automatic checks found too little in this photo to test, and the AI check can't run in the browser used. Nothing was marked by hand.");
});

test('too little to check: the other AI states keep their wording in the report', () => {
  const off = overall([NO_EDGES, NO_GRAIN, { check: 'ai', key: 'off', status: 'info' }]);
  assert.equal(off.print, 'The automatic checks found too little in this photo to test, and the AI check has not run. Nothing was marked by hand.');
  const err = overall([NO_EDGES, NO_GRAIN, { check: 'ai', key: 'error', status: 'info' }]);
  assert.equal(err.print, "The automatic checks found too little in this photo to test, and the AI check couldn't run. Nothing was marked by hand.");
});

// ---------- grain: the reason for no verdict ----------

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = fn(x, y), j = (y * w + x) * 4;
      d[j] = d[j + 1] = d[j + 2] = v;
      d[j + 3] = 255;
    }
  }
  return toGrayClip(d, w, h);
}

test('grain: a dithered picture with a small flat patch is called a pixel pattern, not perfectly flat', () => {
  // A 512 x 512 checkerboard with a flat 200 x 70 corner: a dozen flat
  // blocks, about two hundred of pattern.
  const { gray, clip } = image(512, 512, (x, y) => (y < 70 && x < 200 ? 128 : (x + y) & 1 ? 160 : 100));
  const r = analyzeGrain(gray, 512, 512, clip);
  assert.equal(r.level, 'none');
  assert.ok(r.measured >= 8 && r.median === 0, 'the flat corner alone is enough blocks');
  assert.equal(r.why, 'pattern');
});

test('grain: mostly flat with a little pattern is still perfectly flat', () => {
  const { gray, clip } = image(512, 512, (x, y) => (y < 70 && x < 200 ? ((x + y) & 1 ? 160 : 100) : 128));
  const r = analyzeGrain(gray, 512, 512, clip);
  assert.equal(r.why, 'flat');
});

test('grain: the reason is null whenever there is a verdict', () => {
  const blocks = Array.from({ length: 20 }, (_, i) => ({ x: i, y: 0, sigma: 2, mean: 120 }));
  const r = grainResult(blocks, 20, 1, 20, 0, 50);
  assert.equal(r.level, 'grainy');
  assert.equal(r.why, null);
});
