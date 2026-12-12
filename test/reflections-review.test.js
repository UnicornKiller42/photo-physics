// Review of the reflections check. The meeting point of the object-to-
// reflection lines is where the surface's normal vanishes. Both points of a
// pair lie in front of the camera, so the image of the stretch between them
// never reaches that point: it lies beyond the reflection (or, when the
// normal points back at the camera, behind the object), never between the
// two. A pair that straddles it fits the point as a line and used to pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';
import { plainCard } from '../src/cards.js';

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
const P = (a, deg = 2) => a.map(([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg }));
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const flip = ([ax, ay, bx, by]) => [bx, by, ax, ay];

// Two pairs heading down to a meeting point at (500, 1000); the third runs
// through that point, its reflection 80 px past it.
const MEET = [[100, 200, 300, 600], [900, 200, 700, 600]];
const ACROSS = [450, 800, 520, 1080];

test('a pair whose two points lie on either side of the meeting point is caught', () => {
  const r = analyzeGroup(P([...MEET, ACROSS]), W, H, O);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.between, [2]);
  assert.deepEqual(r.bad, [2]);
  assert.deepEqual(r.reversed, []);
});

test('the same holds when every pair heads away from the meeting point', () => {
  // Object and reflection swapped in all three: the point now lies behind
  // the camera, and the third pair still straddles its image.
  const r = analyzeGroup(P([...MEET, ACROSS].map(flip)), W, H, O);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.between, [2]);
});

test('a reflection that ends a couple of pixels past the point is a slip, not a fault', () => {
  // 2 px past the point along the pair: within how far a tap can miss.
  const r = analyzeGroup(P([...MEET, [450, 800, 500.97, 1001.94]]), W, H, O);
  assert.equal(r.status, 'ok', JSON.stringify(r.between));
});

// compute() and the reflections findings, lifted from app.js.
const HELPERS = slice('const REFL_SIDE', '\n}\n', 'function wrongSide');
function reflState(pairs) {
  const state = { w: W, h: H, reflections: P(pairs), groups: [], constraints: [] };
  const env = { state, perspMod, solverMod: { analyzeShadows: () => null }, joinList };
  lift(`${slice('function fitGroup(segs) {', '\n}\n')}\n${slice('function compute() {', '\n}\n')}`, 'compute', env).compute();
  return state;
}
function findings(state) {
  const code = `${HELPERS}
    const items = [];
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`;
  return lift(code, 'items', { state, joinList, segBox: () => null }).items;
}

test('the finding names the straddling pair, without an angle or a pass', () => {
  const state = reflState([...MEET, ACROSS]);
  const [it] = findings(state);
  assert.equal(it.status, 'bad');
  assert.match(it.text, /R3/);
  assert.doesNotMatch(it.text, /R1|R2|off by|°/);
  const card = plainCard('reflections', [it]);
  assert.doesNotMatch(card.summary, /don.t meet at one point|fit one flat surface/);
});

test('the hint after marking names the straddling pair too', () => {
  const state = reflState([...MEET, ACROSS]);
  state.mode = 'reflect';
  const { markResultText } = lift(`${HELPERS}\n${slice('function markResultText(status) {', '\n}\n')}`, 'markResultText', { state, joinList, hzNews: '' });
  const t = markResultText('bad');
  assert.match(t, /R3/);
  assert.doesNotMatch(t, /don.t meet at one point/);
});
