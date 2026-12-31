// When no grain can be measured because the smooth areas have none at all,
// the Grain card says why: perfectly flat smooth areas (a drawing, a
// screenshot) or a fine pixel pattern (dithering, a checkerboard), not
// "too few smooth areas". grainResult's why tells the cases apart; it is
// null whenever grain was measured, and no other field changes. app.js
// pieces are lifted from its source, as in grain-stats-why.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeGrain, grainGrid, grainRow, grainResult, sigmaText } from '../src/grain.js';
import { overall, CHECKS } from '../src/plain.js';
import { plainCard } from '../src/cards.js';
import { reportFindings } from '../src/report.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

function noise(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647; const u = s / 2147483647 || 1e-9;
    s = (s * 16807) % 2147483647; const v = s / 2147483647;
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

const W = 646, H = 486;
function image(f) {
  const g = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = Math.max(0, Math.min(255, Math.round(f(x, y))));
  return g;
}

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

/** analyzeGrain row by row, as auto.js measureGrain does, with the pattern count. */
function byRows(gray) {
  const { cols, rows } = grainGrid(W, H);
  const blocks = [], skips = { colour: 0 };
  let total = 0;
  for (let by = 0; by < rows; by++) total += grainRow(gray, W, 0, by, cols, blocks, undefined, skips);
  return grainResult(blocks, cols, rows, total, skips.colour, skips.pattern || 0);
}

const flatGrey = image(() => 140);
const ramp = image((x) => 40 + x * 0.3);
const checker = image((x, y) => ((x + y) & 1 ? 200 : 60));
// Ordered (Bayer 2x2) dithering of a mid grey: a fine pattern of two levels.
const dither = image((x, y) => ([[0, 2], [3, 1]][y & 1][x & 1] < 2 ? 90 : 170));
const textured = (() => { const g = noise(5); return image((x, y) => 128 + 60 * Math.sin(x / 2) * Math.sin(y / 3) + g()); })();
const grainy = (() => { const g = noise(7); return image(() => 128 + 2 * g()); })();

const CASES = [
  ['a flat grey', flatGrey, 'flat', /flat or smoothly shaded, as in a drawing or screenshot/, 'No grain to measure: the smooth areas are flat or smoothly shaded.'],
  ['a one-axis ramp', ramp, 'flat', /flat or smoothly shaded/, 'No grain to measure: the smooth areas are flat or smoothly shaded.'],
  ['a one-pixel checkerboard', checker, 'pattern', /fine pixel pattern, such as dithering/, 'No grain to measure: the smooth areas hold a pixel pattern.'],
  ['an ordered dither', dither, 'pattern', /fine pixel pattern/, 'No grain to measure: the smooth areas hold a pixel pattern.'],
];

for (const [name, gray, why, text, summary] of CASES) {
  test(`${name} says why there is no grain: ${why}`, () => {
    const gr = analyzeGrain(gray, W, H);
    assert.equal(gr.level, 'none');
    assert.equal(gr.why, why);
    assert.deepEqual(byRows(gray), gr, 'row by row gives the same result');
    const items = grainItems(gr);
    assert.equal(items.length, 1);
    assert.equal(items[0].key, 'level-none');
    assert.equal(items[0].data.why, why);
    assert.match(items[0].text, /^Grain: /);
    assert.match(items[0].text, text);
    assert.doesNotMatch(items[0].text, /too few/);
    const card = plainCard('grain', items);
    assert.equal(card.status, 'info');
    assert.equal(card.summary, summary);
    assert.doesNotMatch(card.body.join(' '), /too few/);
    // The report row says what the card says.
    const row = reportFindings([{ id: 'grain', ...CHECKS.grain, ...card, items }])[0];
    assert.equal(row.summary, summary);
    // Still nothing tested: the summary stays "Too little to check".
    assert.equal(overall(items).title, 'Too little to check');
  });
}

test('without the pattern count, a checkerboard still says too few smooth areas', () => {
  // auto.js passes skips.colour only until it passes skips.pattern too.
  const gr = analyzeGrain(checker, W, H);
  const old = grainResult(gr.blocks, gr.cols, gr.rows, gr.total, gr.colour);
  assert.equal(old.why, 'few');
  assert.equal(grainItems(old)[0].data.why, 'texture');
});

test('a textured image still says too few smooth areas', () => {
  const gr = analyzeGrain(textured, W, H);
  assert.equal(gr.level, 'none');
  assert.equal(gr.why, 'few');
  const items = grainItems(gr);
  assert.equal(items[0].data.why, 'texture');
  assert.equal(plainCard('grain', items).summary, 'Too few smooth areas to measure.');
});

test('a blown-out or tiny image keeps its own reason', () => {
  const blown = analyzeGrain(image(() => 255), W, H);
  assert.equal(grainItems(blown)[0].data.why, 'clipped');
  const tiny = analyzeGrain(new Float32Array(100 * 100).fill(128), 100, 100);
  assert.equal(grainItems(tiny)[0].data.why, 'small');
});

test('measured grain has why null and every other field unchanged', () => {
  for (const gray of [grainy]) {
    const gr = analyzeGrain(gray, W, H);
    assert.equal(gr.level, 'grainy');
    assert.equal(gr.why, null);
    const { why, ...rest } = gr;
    const { why: w2, ...before } = grainResult(gr.blocks, gr.cols, gr.rows, gr.total, gr.colour);
    assert.equal(w2, null);
    assert.deepEqual(rest, before);
    assert.deepEqual(Object.keys(rest), ['blocks', 'cols', 'rows', 'measured', 'total', 'colour', 'clear', 'median', 'level', 'patches', 'smooth']);
    assert.ok(!grainItems(gr).some((x) => x.key === 'level-none'));
  }
});
