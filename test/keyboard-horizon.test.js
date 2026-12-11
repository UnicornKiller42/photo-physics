// From the keyboard, a line that leaves the lines waiting only on the
// horizon (two groups On ground, a third needed) says so out loud, as the
// hint over the photo does. The app.js pieces are lifted from its source and
// run against stand-ins, as in marking-lines.test.js.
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

// A has three lines On ground; B is On ground with one line, so its second
// gives the horizon two groups. `third` puts C On ground with three lines.
function kit({ third = false } = {}) {
  const state = {
    img: {}, mode: 'lines', shadowKind: 'cast', pending: null, selected: null, view: { scale: 1 },
    constraints: [], reflections: [], activeGroup: 1,
    groups: [
      { name: 'A', flat: true, segments: [seg(0), seg(10), seg(20)] },
      { name: 'B', flat: true, segments: [seg(100)] },
      ...(third ? [{ name: 'C', flat: true, segments: [seg(200), seg(210), seg(220)] }] : []),
    ],
  };
  const env = {
    said: [],
    hints: [],
    ui: { mark: true },
    drag: null,
    state,
    compute() {
      state.groupResults = state.groups.map((g) => ({ status: g.segments.length >= 3 ? 'ok' : 'need-more', bad: [] }));
      const flat = state.groups.map((g, i) => (g.flat && g.segments.length >= 2 ? i : -1)).filter((i) => i >= 0);
      state.horizonResult = flat.length < 2 ? null : flat.length < 3
        ? { status: 'need-more', outliers: [], groups: flat }
        : { status: 'ok', outliers: [], groups: flat };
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
  return { env, api, state };
}

test('a keyboard line that leaves only the horizon untested says to mark a third group', () => {
  const { env, api } = kit();
  api.addPoint({ x: 110, y: 0 }, { keys: true });
  api.addPoint({ x: 110, y: 50 }, { keys: true });
  assert.equal(env.said.at(-1), 'B2 added. Next, another edge parallel to it. Mark a third group On ground to test the horizon.');
  // The same words as the hint a pointer gets.
  assert.equal(env.hints.at(-1), 'Mark a third group On ground to test the horizon.');
});

test('the keyboard says the horizon news once, inside the result when there is one', () => {
  const { env, api } = kit({ third: true });
  api.addPoint({ x: 110, y: 0 }, { keys: true });
  api.addPoint({ x: 110, y: 50 }, { keys: true });
  const last = env.said.at(-1);
  assert.equal(last, 'B2 added. Next, another edge parallel to it. The groups On ground share one horizon. Add more, or click Done.');
  assert.equal(last.match(/horizon/g).length, 1);
});

test('no horizon news, no extra words', () => {
  const { env, api, state } = kit();
  state.groups[1].flat = false;
  api.analyze();
  api.addPoint({ x: 110, y: 0 }, { keys: true });
  api.addPoint({ x: 110, y: 50 }, { keys: true });
  assert.equal(env.said.at(-1), 'B2 added. Next, another edge parallel to it.');
});
