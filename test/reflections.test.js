// The reflections check from end to end: the analysis of the marked pairs,
// the finding under Details and the plain card. The app.js pieces are lifted
// from its source and run against the real analysis in src/perspective.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';

const { analyzeGroup } = perspMod;
import { widen } from '../src/snap.js';
import { CHECKS } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

const W = 1000, H = 1000;
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const segBox = () => null;

// The result as compute() sets it: through fitGroup when app.js has one.
const fit = src.includes('function fitGroup(segs) {')
  ? new Function('perspMod', 'state', `${slice('function fitGroup(segs) {', '\n}\n')} return fitGroup;`)(perspMod, { w: W, h: H })
  : (segs) => analyzeGroup(segs, W, H);

// The reflections part of verdictItems().
const reflBlock = slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n');
const findings = new Function('state', 'joinList', 'segBox', `const items = []; ${reflBlock} return items;`);

function run(pairs) {
  const reflections = pairs.map(([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg: 2 }));
  const state = { w: W, h: H, reflections, reflResult: fit(reflections) };
  const items = findings(state, joinList, segBox);
  return { state, items, card: plainCard('reflections', items) };
}

test('pairs that all fit the refitted point pass instead of failing with nobody named', () => {
  // Five pairs at the default 2°. The least-squares fit misses R5 by 2.3°,
  // but without R5 the rest meet at a point R5 fits too (1.9°). Before,
  // this read "Reflections do not meet at one point: ." with no line red.
  const pairs = [[349.7, 610.6, 410.8, 333.1], [839, 691.7, 827.1, 588.9], [142.6, 1009, 236.6, 731.5],
    [484.6, 566.7, 499.2, 439.2], [442.3, 736.1, 474.1, 566.6]];
  const { state, items, card } = run(pairs);
  assert.equal(state.reflResult.status, 'ok');
  // Each within its ±2°, widened a little for the shorter pairs.
  const { marks } = widen(state.reflections, W);
  assert.ok(state.reflResult.errors.every((e, i) => e <= marks[i].deg && marks[i].deg < 2.7), 'every pair fits the point');
  assert.equal(items.length, 1);
  assert.equal(items[0].key, 'ok');
  assert.doesNotMatch(items[0].text, /: \./);
  assert.equal(card.summary, 'The marked reflections fit one flat surface.');
});

test('a real odd one out is still named', () => {
  // R4 leans 22 degrees where the others are vertical. (At 11 degrees, R1, R2
  // and R4 still fit one far point within 2 degrees, so R3 could be the odd
  // one out as well, and the card rightly named nobody.)
  const { state, items, card } = run([[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400], [700, 100, 820, 400]]);
  assert.equal(state.reflResult.status, 'bad');
  assert.deepEqual(state.reflResult.bad, [3]);
  assert.match(items[0].text, /^Reflections do not meet at one point: R4 \(off by \d+\.\d°\)\./);
  assert.match(items[0].text, /The likeliest odd one out is R4\.$/);
  assert.equal(card.summary, "One reflection doesn't match the others.");
});

test('a pair with both points on one spot is not counted towards the three', () => {
  // A loaded file can hold such a pair; the analysis skips it, so "Add 0
  // more" was wrong.
  const { items, card } = run([[100, 100, 100, 400], [300, 200, 300, 200], [500, 100, 500, 400]]);
  assert.equal(items[0].key, 'need');
  assert.equal(items[0].text, 'Reflections: 3 drawn. R2 has both points on the same spot, so it doesn’t count. Add 1 more for a real test; two lines always meet.');
  assert.equal(card.summary, 'Mark at least three pairs.');
  const two = run([[1, 1, 1, 1], [100, 100, 100, 400], [2, 2, 2, 2]]).items[0].text;
  assert.equal(two, 'Reflections: 3 drawn. R1 and R3 have both points on the same spot, so they don’t count. Add 2 more for a real test; two lines always meet.');
});

test('one and two pairs ask for the rest, without a stray note', () => {
  assert.equal(run([[100, 100, 100, 400]]).items[0].text, 'Reflections: 1 drawn. Add 2 more for a real test; two lines always meet.');
  assert.equal(run([[100, 100, 100, 400], [300, 100, 300, 400]]).items[0].text, 'Reflections: 2 drawn. Add 1 more for a real test; two lines always meet.');
});

test('parallel pairs are said to run parallel, not to meet at a point', () => {
  // Still water seen level: every pair straight down, as keyboard marking
  // gives. The overlay draws parallel guides; the words now match.
  const { state, items, card } = run([[100, 100, 100, 400], [300, 150, 300, 380], [500, 50, 500, 450]]);
  assert.ok(state.reflResult.vp.infinite);
  assert.equal(items[0].key, 'ok');
  assert.match(items[0].text, /^Reflections: all 3 lines from objects to their reflections run parallel/);
  assert.match(card.body.join(' '), /runs parallel to the others/);
  assert.doesNotMatch(card.body.join(' '), /meets at one point/);
  assert.match(CHECKS.reflections.how, /parallel/);
});

test('pairs that meet at a point near the photo still say so', () => {
  const v = { x: 500, y: 2000 };
  const pairs = [100, 400, 800].map((x) => [x, 100, x + (v.x - x) * 0.2, 100 + (v.y - 100) * 0.2]);
  const { items, card } = run(pairs);
  assert.match(items[0].text, /meet at one point, as one flat surface requires/);
  assert.match(card.body[0], /meets at one point/);
});
