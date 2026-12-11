// Reflection pairs too short to show their direction (see
// reflect-short-pair.test.js) have no say in which way the pairs run, so
// they do not count towards the total when the app decides whether one
// pair is on the wrong side or the pairs split evenly. With the pairs that
// do show a direction split half and half, no single pair is to blame.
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

const W = 1000, H = 1000;
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const seg = ([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg: 1 });
const HELPERS = slice('const REFL_SIDE', '\n}\n', 'function wrongSide');

function run(state) {
  const env = { state, perspMod, solverMod: { analyzeShadows: () => null }, joinList };
  lift(`${slice('function fitGroup(segs) {', '\n}\n')}\n${slice('function compute() {', '\n}\n')}`, 'compute', env).compute();
  return state;
}
function findings(state) {
  const code = `${HELPERS}
    const items = [];
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`;
  return lift(code, 'items', { state, joinList, groupBox: () => null, segBox: () => null }).items;
}
const reflState = (pairs) => run({ w: W, h: H, reflections: pairs.map(seg), groups: [], constraints: [] });
function hint(state) {
  state.mode = 'reflect';
  const { markResultText } = lift(`${HELPERS}\n${slice('function markResultText(status) {', '\n}\n')}`, 'markResultText', { state, joinList, hzNews: '' });
  return markResultText('bad');
}

// Objects right at the waterline: pairs 2 to 4 px long, marked upwards.
const SHORT = [[200, 600, 200, 597], [400, 600, 400, 598], [600, 600, 600, 596]];
const down = (x) => [x, 100, x, 400];
const up = (x) => [x, 400, x, 100];

test('one long pair each way among short ones: neither is blamed', () => {
  const state = reflState([down(100), ...SHORT, up(900)]);
  const r = state.reflResult;
  assert.equal(r.status, 'bad');
  assert.equal(r.directed, 2);
  assert.equal(r.reversed.length, 1);
  const [it] = findings(state);
  const id = `R${r.reversed[0] + 1}`;
  assert.doesNotMatch(it.text, /lies on the wrong side|on the wrong side of their objects/);
  assert.equal(it.text, `${id} runs the opposite way to the other pair: in one flat surface every reflection lies beyond its object, on the same side. Either of them may have been marked reflection first, or belong to another surface.`);
  assert.equal(hint(state), `${id} runs the opposite way to the other pair. Add more, or click Done.`);
});

test('long pairs split two and two among short ones run opposite ways', () => {
  const state = reflState([down(100), up(300), ...SHORT, down(700), up(900)]);
  const r = state.reflResult;
  assert.equal(r.status, 'bad');
  assert.equal(r.directed, 4);
  assert.equal(r.reversed.length, 2);
  const ids = r.reversed.map((i) => `R${i + 1}`).join(' and ');
  const [it] = findings(state);
  assert.equal(it.text, `${ids} run the opposite way to the other pairs: in one flat surface every reflection lies beyond its object, on the same side. Either side may have been marked reflection first, or belong to another surface.`);
  assert.equal(hint(state), `${ids} run the opposite way to the other pairs. Add more, or click Done.`);
});

test('one long pair against three, with short ones about, is still the odd one out', () => {
  const state = reflState([down(100), down(300), ...SHORT, down(700), up(900)]);
  const [it] = findings(state);
  assert.match(it.text, /^R7’s reflection lies on the wrong side of its object: /);
});

test('a tie between directed pairs gets a neutral card summary', async () => {
  const { plainCard } = await import('../src/plain.js');
  const item = (data) => [{ check: 'reflections', key: 'bad', status: 'bad', text: 't', data }];
  const keyed = (items) => items;
  const tie = plainCard('reflections', keyed(item({ outliers: 0, reversed: 1, tie: true })));
  assert.equal(tie.summary, 'The reflections run opposite ways.');
  const one = plainCard('reflections', keyed(item({ outliers: 0, reversed: 1, tie: false })));
  assert.equal(one.summary, 'One reflection lies on the wrong side of its object.');
});
