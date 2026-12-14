// The copied text and the saved report must name the same odd mark as the
// hint. When leaving out any one of several lines (or reflection pairs) lets
// the rest meet, the hint names none of them, so the written verdict must not
// call the first of them "the likeliest odd one out" either.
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
// Four edges aimed at one point above the photo; the last is turned 3 degrees.
// Any three of them fit within 1 degree, so several lines could be the odd one.
function edges(tilts) {
  return tilts.map((t, i) => {
    const x = 100 + i * 200;
    const ang = Math.atan2(-2100, 500 - x) + (t * Math.PI) / 180;
    return { a: { x, y: 700 }, b: { x: x + 600 * Math.cos(ang), y: 700 + 600 * Math.sin(ang) }, deg: 1 };
  });
}

const HELPERS = slice('const REFL_SIDE', '\n}\n', 'function wrongSide');

function run(state) {
  const env = { state, perspMod, solverMod: { analyzeShadows: () => null }, joinList };
  lift(`${slice('function fitGroup(segs) {', '\n}\n')}\n${slice('function compute() {', '\n}\n')}`, 'compute', env).compute();
  const code = `${HELPERS}
    const items = [];
    ${slice('  state.groups.forEach((g, gi) => {\n    const r = state.groupResults[gi];', '\n  });\n')}
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`;
  const items = lift(code, 'items', { state, joinList, segBox: () => null, groupBox: () => null }).items;
  const hint = lift(`${HELPERS}\n${slice('function markResultText(status) {', '\n}\n')}`, 'markResultText',
    { state, joinList, hzNews: '', coarse: { matches: false }, label: (i) => `S${i + 1}` }).markResultText('bad');
  return { items, hint };
}

test('several possible odd lines: the copied verdict names none, like the hint', () => {
  const state = { w: W, h: H, mode: 'lines', activeGroup: 0, reflections: [], constraints: [], groups: [{ name: 'A', segments: edges([0, 0, 0, 3]) }] };
  const { items, hint } = run(state);
  const r = state.groupResults[0];
  assert.equal(r.status, 'bad');
  assert.ok(r.outliers.length > 1, `several candidates: ${r.outliers}`);
  assert.ok(!/likeliest odd one out/.test(hint), hint);
  const t = items.find((it) => it.check === 'lines').text;
  assert.ok(!/likeliest odd one out/.test(t), t);
  const names = joinList(r.outliers.map((i) => `A${i + 1}`));
  assert.ok(t.endsWith(` Removing any one of ${names} makes the others meet.`), t);
});

test('several possible odd reflection pairs: the copied verdict names none, like the hint', () => {
  const state = { w: W, h: H, mode: 'reflect', activeGroup: 0, reflections: edges([0, 0, 0, 3]), constraints: [], groups: [] };
  const { items, hint } = run(state);
  const rr = state.reflResult;
  assert.equal(rr.status, 'bad');
  assert.ok(rr.outliers.length > 1, `several candidates: ${rr.outliers}`);
  assert.ok(!/likeliest odd one out/.test(hint), hint);
  const t = items.find((it) => it.check === 'reflections').text;
  assert.ok(!/likeliest odd one out/.test(t), t);
  assert.match(t, / Removing any one of R\d(, R\d)* and R\d makes the others meet\./);
});

test('one odd line: the copied verdict and the hint name the same line', () => {
  // Five edges: only the turned one, left out, lets the rest meet.
  const state = { w: W, h: H, mode: 'lines', activeGroup: 0, reflections: [], constraints: [], groups: [{ name: 'A', segments: edges([0, 0, 0, 0, 4]) }] };
  const { items, hint } = run(state);
  const r = state.groupResults[0];
  assert.equal(r.outliers.length, 1);
  const odd = `A${r.outliers[0] + 1}`;
  assert.match(hint, new RegExp(`${odd} is the likeliest odd one out`));
  assert.match(items.find((it) => it.check === 'lines').text, new RegExp(`The likeliest odd one out is ${odd}\\.`));
});
