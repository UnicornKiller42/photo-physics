// When reflection pairs already miss as lines, the direction check used to be
// skipped, so a pair that was also marked the wrong way round went unnamed.
// It is now named in one extra sentence, but only when the pairs that do fit
// the point clearly head one way: against a point nothing agrees on, "the
// other way" would mean nothing. The line-miss verdict itself does not change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';

const { analyzeGroup } = perspMod;
const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to, after = from) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, src.indexOf(after, a) + after.length);
  assert.ok(b > a, `src/app.js contains ${to} after ${after}`);
  return src.slice(a, b + to.length);
}

function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const W = 1000, H = 1000;
const O = { oriented: true };
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const seg = ([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg: 2 });
// Objects above still water, reflections straight below: all head down.
const DOWN = [[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400]];
// R4 tilted about 11 degrees off vertical, so it misses as a line.
const TILT_UP = [700, 400, 760, 100];
const TILT_DOWN = [760, 100, 700, 400];

const HELPERS = slice('const REFL_SIDE', '\n}\n', 'function wrongSide');

function reflText(pairs) {
  const state = { w: W, h: H, reflections: pairs.map(seg), groups: [], constraints: [] };
  const env = { state, perspMod, solverMod: { analyzeShadows: () => null }, joinList };
  lift(`${slice('function fitGroup(segs) {', '\n}\n')}\n${slice('function compute() {', '\n}\n')}`, 'compute', env).compute();
  const code = `${HELPERS}
    const items = [];
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`;
  const items = lift(code, 'items', { state, joinList, segBox: () => null }).items;
  return items.find((it) => it.check === 'reflections').text;
}

// The direction note leaves the line verdict exactly as plain lines give it.
function sameVerdict(pairs) {
  const plain = analyzeGroup(pairs.map(seg), W, H);
  const r = analyzeGroup(pairs.map(seg), W, H, O);
  assert.equal(r.status, plain.status);
  assert.deepEqual(r.bad, plain.bad);
  assert.deepEqual(r.outliers, plain.outliers);
  return r;
}

test('a line miss that is also reversed gets a direction note after the miss', () => {
  const pairs = [...DOWN, TILT_UP];
  const r = sameVerdict(pairs);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.bad, [3]);
  assert.deepEqual(r.missReversed, [3]);
  const t = reflText(pairs);
  assert.match(t, /^Reflections do not meet at one point: R4 \(off by 11\.\d°\)\. One flat surface cannot produce this\. Removing any one of R4 and R3 makes the others meet\./);
  assert.ok(t.endsWith(' R4 also heads the other way from the pairs that meet, so it may have been marked reflection first.'), t);
});

test('a line miss with every pair heading one way gets no note', () => {
  const pairs = [...DOWN, TILT_DOWN];
  const r = sameVerdict(pairs);
  assert.equal(r.status, 'bad');
  assert.equal(r.missReversed, undefined);
  assert.equal(r.missBetween, undefined);
  assert.equal(reflText(pairs), 'Reflections do not meet at one point: R4 (off by 11.3°). One flat surface cannot produce this. Removing any one of R4 and R3 makes the others meet.');
});

test('a pair far off its line says nothing about its direction', () => {
  // About 72 degrees off: whether it points towards or away is a guess.
  const pairs = [...DOWN, [700, 400, 1000, 300]];
  const r = sameVerdict(pairs);
  assert.equal(r.status, 'bad');
  assert.equal(r.missReversed, undefined);
  assert.ok(!reflText(pairs).includes(' also '));
});

test('a line miss that straddles the point the others meet at is named', () => {
  // Three pairs heading down to (500, 1000); R4 misses it by about 28
  // degrees and runs across it.
  const pairs = [[100, 200, 300, 600], [900, 200, 700, 600], [500, 200, 500, 600], [420, 800, 480, 1080]];
  const r = sameVerdict(pairs);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.missBetween, [3]);
  const t = reflText(pairs);
  assert.ok(t.startsWith('Reflections do not meet at one point: R4 (off by'), t);
  assert.ok(t.endsWith(' R4 also points back past the point the others meet at, which one flat surface can’t do.'), t);
});

test('a reversed pair that fits as a line keeps its own wording', () => {
  const t = reflText([...DOWN, [700, 400, 700, 100]]);
  assert.equal(t, 'R4’s reflection lies on the wrong side of its object: in one flat surface every reflection lies beyond its object, on the same side. It may have been marked reflection first, or it belongs to another surface.');
});

test('a pair straddling the point as a line keeps its own wording', () => {
  const t = reflText([[100, 200, 300, 600], [900, 200, 700, 600], [450, 800, 520, 1080]]);
  assert.equal(t, 'The lines meet between R3’s object and its reflection: in one flat surface that point lies beyond every reflection or behind every object, never in between. A point of that pair may be misplaced, or it may belong to another surface.');
});

test('a reversed pair that fits as a line is named when another pair misses', () => {
  // R5 fits the point as a line but heads up; R6 misses and heads down.
  // Four against one is a clear enough majority to call R5 the reversed one.
  const pairs = [...DOWN, [900, 100, 900, 400], [200, 400, 200, 100], TILT_DOWN];
  const r = sameVerdict(pairs);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.bad, [5]);
  assert.deepEqual(r.missReversed, [4]);
  assert.equal(r.missBetween, undefined);
  const t = reflText(pairs);
  assert.ok(t.startsWith('Reflections do not meet at one point: R6 (off by 11.3°).'), t);
  assert.ok(t.endsWith(' R5 also heads the other way from the pairs that meet, so it may have been marked reflection first.'), t);
});

test('a two against two split among the fitting pairs gets no note', () => {
  const pairs = [[100, 100, 100, 400], [300, 100, 300, 400], [500, 400, 500, 100], [900, 400, 900, 100], TILT_DOWN];
  const r = sameVerdict(pairs);
  assert.equal(r.status, 'bad');
  assert.equal(r.missReversed, undefined);
  assert.equal(r.missBetween, undefined);
  assert.ok(!reflText(pairs).includes(' also '));
});
