// While marking reflections, the hint names the one odd pair out ("R3 is the
// likeliest odd one out"). Moving pairs can hand that role to another pair
// with the result still bad; the hint and the screen reader must then name
// the new pair, not keep the old one. Shadows track this through `cf`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to, after = from) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, src.indexOf(after, a) + after.length);
  assert.ok(b > a, `src/app.js contains ${to} after ${after}`);
  return src.slice(a, b + to.length);
}

// Free names not in env become no-op functions, as in reflect-app-wording.test.js.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const seg = ([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg: 1 });
// Objects above still water, reflections straight below; one pair slanted.
const pairs = (slanted) => [100, 250, 400, 550, 700].map((x, i) => seg(i === slanted ? [x, 100, x + 60, 400] : [x, 100, x, 400]));

function setup() {
  const state = { w: 1000, h: 1000, img: {}, mode: 'reflect', reflections: pairs(2), groups: [], constraints: [], activeGroup: 0, groupResults: [] };
  const hints = [];
  const env = {
    state, perspMod, solverMod: { analyzeShadows: () => null }, joinList, hzNews: '',
    ui: { mark: true }, setHint: (t) => hints.push(t),
  };
  const code = `${slice('const REFL_SIDE', '\n}\n', 'function wrongSide')}
    ${slice('function fitGroup(segs) {', '\n}\n')}
    ${slice('function compute() {', '\n}\n')}
    ${slice('function sayMarkChange(was, now) {', '\n}\n')}
    ${slice('function markStatus() {', '\n}\n')}
    ${slice('function markResultText(status) {', '\n}\n')}`;
  const m = lift(code, 'compute, sayMarkChange, markStatus, markResultText', env);
  env.waitNote = () => '';
  return { state, hints, m };
}

test('the odd reflection pair passing to another pair is news, named right', () => {
  const { state, hints, m } = setup();
  m.compute();
  assert.deepEqual(state.reflResult.outliers, [2]);
  const was = { mode: 'reflect', g: 0, status: m.markStatus(), hz: 'none' };
  assert.match(m.markResultText(was.status), /R3 is the likeliest odd one out/);
  // R3 is moved straight and R4 is moved off: still bad, but R4 is now the odd one.
  state.reflections = pairs(3);
  m.compute();
  assert.equal(state.reflResult.status, 'bad');
  assert.deepEqual(state.reflResult.outliers, [3]);
  const now = { mode: 'reflect', g: 0, status: m.markStatus(), hz: 'none' };
  assert.notEqual(now.status, was.status, 'a new odd pair changes the status');
  m.sayMarkChange(was, now);
  assert.equal(hints.length, 1, 'the hint is said again');
  assert.match(hints[0], /R4 is the likeliest odd one out/);
  assert.doesNotMatch(hints[0], /R3/);
});

test('the same odd pair stays quiet, and the result text is unchanged', () => {
  const { hints, m } = setup();
  m.compute();
  const s = m.markStatus();
  m.sayMarkChange({ mode: 'reflect', g: 0, status: s, hz: 'none' }, { mode: 'reflect', g: 0, status: m.markStatus(), hz: 'none' });
  assert.equal(hints.length, 0);
  assert.equal(m.markResultText(s), m.markResultText('bad'));
});
