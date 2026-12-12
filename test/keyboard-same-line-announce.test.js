// From the keyboard, a mark that leaves the check waiting because the marks
// run along one line says why out loud, in the same words as the hint over
// the photo. Before, a third piece of one edge said only "A3 added." The
// app.js pieces are lifted from its source and run against stand-ins, as in
// keyboard-horizon.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keyPointText } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to, after = from) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, src.indexOf(after, a));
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

const seg = (x) => ({ a: { x, y: 0 }, b: { x, y: 10 } });

// Group A has two lines; `third` is what the analysis makes of three.
function kit(third) {
  const state = {
    img: {}, mode: 'lines', shadowKind: 'cast', pending: null, selected: null, view: { scale: 1 },
    constraints: [], reflections: [], activeGroup: 0,
    groups: [{ name: 'A', flat: false, segments: [seg(0), seg(10)] }],
  };
  const env = {
    said: [],
    hints: [],
    ui: { mark: true },
    drag: null,
    state,
    compute() {
      state.groupResults = state.groups.map((g) => (g.segments.length >= 3 ? { bad: [], ...third } : { status: 'need-more', bad: [] }));
      state.horizonResult = null;
    },
    announce: (t) => env.said.push(t),
    setHint: (t) => env.hints.push(t),
    takeMarks: () => JSON.stringify(state.groups),
    commit: () => 1,
    label: (i) => `S${i + 1}`,
    joinList: (a) => a.join(', '),
    refine: (p) => p,
    keyPointText,
    touchWords: (t) => t,
    $: () => ({ disabled: true }),
    perspMod: { LINE_DEG: 1 },
    REFL_DEG: 1,
  };
  const code = [
    slice('function analyze() {', '\n}\n'),
    slice('// Where the check being marked stands', '\nfunction placePoint(').replace(/\nfunction placePoint\($/, ''),
    slice('function placePoint(p) {', '\n}\n'),
    slice('function markId(sel) {', '\n}\n'),
    slice('function addPoint(', '\n}\n'),
    slice('function oddMarkText(done) {', '\n}\n'),
    slice('function markDisagrees(sel) {', '\n}\n'),
  ].join('\n');
  const api = lift(code, 'analyze, addPoint', env);
  api.analyze();
  return { env, api };
}

function thirdLine(third, keys = true) {
  const { env, api } = kit(third);
  api.addPoint({ x: 20, y: 0 }, { keys });
  api.addPoint({ x: 20, y: 10 }, { keys });
  return env;
}

const TWO = 'Two of these run along the same line, so they count once. Mark the next one away from it.';
const TOGETHER = 'These lie too close to one line to show where they meet. Mark the next one farther from the others.';

test('three pieces of one edge placed by keyboard say why the check waits', () => {
  const env = thirdLine({ status: 'need-more', why: 'same-line', more: 1 });
  assert.equal(env.hints.at(-1), TWO, 'the pointer hint is unchanged');
  assert.equal(env.said.at(-1), `A3 added. ${TWO}`);
  assert.equal(env.said.join(' ').split(TWO).length - 1, 1, 'said once');
});

test('lines too close to one line, placed by keyboard, say so', () => {
  const env = thirdLine({ status: 'need-more', together: true });
  assert.equal(env.hints.at(-1), TOGETHER);
  assert.equal(env.said.at(-1), `A3 added. ${TOGETHER}`);
  assert.equal(env.said.join(' ').split(TOGETHER).length - 1, 1, 'said once');
});

test('a normal third line adds no extra words', () => {
  const env = thirdLine({ status: 'ok' });
  assert.equal(env.said.at(-1), 'A3 added. Lines A: all 3 meet at one point. Add more, or click Done.');
});

test('a pointer placement speaks nothing new and shows the same hint', () => {
  const env = thirdLine({ status: 'need-more', why: 'same-line', more: 1 }, false);
  assert.deepEqual(env.said, [], 'the stand-in setHint does not speak');
  assert.equal(env.hints.at(-1), TWO);
});
