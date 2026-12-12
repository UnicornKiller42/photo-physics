// Reflections where some pairs head the wrong way and another pair misses
// the point the rest meet at: the card must say both, not only the first.
// The app.js part is lifted from its source, as in reflect-app-wording.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';
import { overall } from '../src/plain.js';
import { plainCard } from '../src/cards.js';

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
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const seg = ([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg: 1 });
const DOWN = (x) => [x, 100, x, 400];
const UP = (x) => [x, 400, x, 100];
const MISS = [650, 100, 710, 400];

// rr: a result to judge instead of running the analysis.
function findings(pairs, rr = null) {
  const state = { w: W, h: H, reflections: pairs.map(seg), groups: [], constraints: [] };
  const env = { state, perspMod, solverMod: { analyzeShadows: () => null }, joinList };
  if (rr) state.reflResult = rr;
  else lift(`${slice('function fitGroup(segs) {', '\n}\n')}\n${slice('function compute() {', '\n}\n')}`, 'compute', env).compute();
  const code = `${slice('const REFL_SIDE', '\n}\n', 'function wrongSide')}
    const items = [];
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`;
  return lift(code, 'items', { state, joinList, groupBox: () => null, segBox: () => null }).items;
}

const MIXED = [DOWN(100), DOWN(200), DOWN(300), DOWN(400), DOWN(500), UP(800), UP(900), MISS];
// The orientation step's verdict for MIXED: R6 and R7 head the wrong way and
// R8 misses the point the rest meet at. Built by hand, since the analysis
// seldom ends there; the wording must still hold when it does.
const MIXED_RESULT = {
  status: 'bad', vph: [0, 1, 0], vp: null, dead: [], directed: 8, outliers: [],
  reversed: [5, 6], bad: [5, 6, 7], errors: [0, 0, 0, 0, 0, 180, 180, 11.3],
};
const REV_ONLY = [DOWN(100), DOWN(200), DOWN(300), DOWN(400), DOWN(500), UP(800), UP(900)];
const MISS_ONLY = [DOWN(100), DOWN(200), DOWN(300), DOWN(400), DOWN(500), MISS];

test('two reversed pairs and a separate miss: the item counts both', () => {
  const [it] = findings(MIXED, MIXED_RESULT);
  assert.equal(it.key, 'bad');
  assert.match(it.text, /Separately, R8 \(off by \d+\.\d°\) misses the point/);
  assert.equal(it.data.reversed, 2);
  assert.equal(it.data.misses, 1);
});

test('two reversed pairs and a separate miss: the card says both', () => {
  const items = findings(MIXED, MIXED_RESULT);
  const card = plainCard('reflections', items);
  assert.equal(card.status, 'bad');
  assert.equal(card.summary, 'Some reflections lie on the wrong side of their objects.');
  const body = card.body.join(' ');
  assert.match(body, /every reflection lies beyond its object, on the same side/);
  assert.match(body, /Separately, one pair misses the point the others meet at\./);
  assert.match(body, /tilted or curved surface/);
  // One check, one finding, in the summary count.
  assert.equal(overall(items, { manual: true }).title, "One thing doesn't add up");
});

test('two separate misses beside reversed pairs use the plural', () => {
  const card = plainCard('reflections', [{ check: 'reflections', key: 'bad', status: 'bad', text: '', data: { outliers: 2, reversed: 2, tie: false, misses: 2 } }]);
  assert.match(card.body.join(' '), /Separately, 2 pairs miss the point the others meet at\./);
});

test('reversed pairs alone keep their words', () => {
  const items = findings(REV_ONLY);
  assert.equal(items[0].data.misses, undefined);
  const card = plainCard('reflections', items);
  assert.equal(card.summary, 'Some reflections lie on the wrong side of their objects.');
  assert.equal(card.body.length, 1);
  assert.doesNotMatch(card.body.join(' '), /Separately/);
});

test('a miss alone keeps its words', () => {
  const items = findings(MISS_ONLY);
  assert.equal(items[0].data.reversed, undefined);
  const card = plainCard('reflections', items);
  assert.equal(card.summary, "One reflection doesn't match the others.");
  assert.equal(card.body.length, 1);
  assert.doesNotMatch(card.body.join(' '), /Separately/);
});
