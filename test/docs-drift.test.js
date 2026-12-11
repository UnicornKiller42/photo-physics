// The docs state the main limits as plain numbers. These tests read the docs
// and the source as text and check that the numbers still agree, so a limit
// changed in the code cannot leave README.md or how-it-works.html behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const readme = read('README.md');
const howto = read('how-it-works.html');
const report = read('src/report.js');
const app = read('src/app.js');

/** The first capture of `re` in `text`, as a number ("1,000,000" and "16e6" too). */
function num(text, re, what) {
  const m = text.match(re);
  assert.ok(m, `found ${what}`);
  return Number(m[1].replace(/,/g, ''));
}

/** The object literal assigned to `name` in `text`, as numbers by key. */
function constObject(text, name) {
  const m = text.match(new RegExp(`const ${name} = \\{([^}]*)\\}`));
  assert.ok(m, `found ${name}`);
  return Object.fromEntries([...m[1].matchAll(/(\w+):\s*([\d.e]+)/g)].map(([, k, v]) => [k, Number(v)]));
}

test('README states the analysis file limits from src/report.js', () => {
  const L = constObject(report, 'LIMITS');
  const said = readme.match(/one with more than ([^.]*) is refused/);
  assert.ok(said, 'README lists the limits an opened analysis may hold');
  const s = said[1];
  assert.equal(num(s, /^(\d+) shadows/, 'shadows'), L.shadows);
  assert.equal(num(s, /(\d+) reflections/, 'reflections'), L.reflections);
  assert.equal(num(s, /(\d+) line groups/, 'line groups'), L.lineGroups);
  assert.equal(num(s, /(\d+) lines in a group/, 'lines in a group'), L.linesPerGroup);
  assert.equal(num(s, /(\d+) lines in all/, 'lines in all'), L.lines);
  assert.equal(num(s, /(\d+) \*\*On ground\*\* ticks/, 'On ground ticks'), L.detectedOnGround);
});

test('marking by hand stops at the limits README states', () => {
  const M = constObject(app, 'MARK_LIMITS');
  const L = constObject(report, 'LIMITS');
  for (const k of Object.keys(M)) assert.equal(M[k], L[k], `MARK_LIMITS.${k} equals LIMITS.${k}`);
  assert.match(readme, /Marking by hand stops at the same limits/);
});

test('README states the file size cap and the coordinate cap', () => {
  const mb = num(app, /file\.size > (\d+) \* 1024 \* 1024/, 'the analysis file size cap in src/app.js');
  assert.equal(num(readme, /a file over (\d+) MB is not read/, 'the size cap in README'), mb);
  const coord = num(report, /export const MAX_COORD = ([\d.e]+);/, 'MAX_COORD');
  assert.equal(num(readme, /a coordinate beyond ([\d,]+) pixels/, 'the coordinate cap in README'), coord);
});

test('both docs state the line tolerance range parseAnalysis keeps', () => {
  const m = report.match(/D\(s\.tolerance, ([\d.]+), ([\d.]+), ([\d.]+)\)/);
  assert.ok(m, 'found the line tolerance in src/report.js');
  const [, dflt, lo, hi] = m.map(Number);
  assert.equal(num(readme, /the app always saves (\d+)°/, 'the saved line tolerance'), dflt);
  assert.equal(num(readme, /kept between ([\d.]+)° and/, 'README low end'), lo);
  assert.equal(num(readme, /kept between [\d.]+° and ([\d.]+)°/, 'README high end'), hi);
  assert.equal(num(howto, /kept between ([\d.]+)° and/, 'how-it-works low end'), lo);
  assert.equal(num(howto, /kept between [\d.]+° and ([\d.]+)°/, 'how-it-works high end'), hi);
  assert.equal(num(howto, /(\d+)° for every line you draw/, 'how-it-works default'), dflt);
});

test('both docs state the AI threshold and the large-photo size', () => {
  const t = num(read('src/support.js'), /export const THRESHOLD = ([\d.]+);/, 'THRESHOLD');
  assert.equal(num(readme, /A score of ([\d.]+) or more is a \*\*lead\*\*/, 'README threshold'), t);
  assert.equal(num(howto, /At a score of ([\d.]+) or more/, 'how-it-works threshold'), t);
  const px = num(read('src/canvas.js'), /export const MAX_CANVAS_PIXELS = ([\d.e]+);/, 'MAX_CANVAS_PIXELS');
  assert.equal(num(readme, /larger than about (\d+) megapixels/, 'README large photos') * 1e6, px);
  assert.equal(num(howto, /A photo over (\d+) megapixels/, 'how-it-works large photos') * 1e6, px);
});

test('README states the drag slop for a finger and a mouse', () => {
  const m = app.match(/slopFor = \(e\) => \(e\.pointerType === 'mouse' \? (\d+) : (\d+)\)/);
  assert.ok(m, 'found slopFor in src/app.js');
  const said = readme.match(/about (\d+) for a finger, (\d+) for a mouse/);
  assert.ok(said, 'README states the slop');
  assert.equal(Number(said[1]), Number(m[2]));
  assert.equal(Number(said[2]), Number(m[1]));
});
