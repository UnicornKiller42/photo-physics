// While marking a line group, the hint names the one odd line out ("A3 is the
// likeliest odd one out"). Moving lines can hand that role to another line in
// the active group with the result still bad; the hint and the screen reader
// must then name the new line, not keep the old one. Reflections do the same
// (see reflect-odd-news.test.js).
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

// Free names not in env become no-op functions, as in reflect-odd-news.test.js.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
// Five edges heading for one vanishing point far above; one edge tilted off it.
const VP = { x: 500, y: -2000 };
const edges = (tilted) => [100, 300, 500, 700, 900].map((x, i) => {
  const b = { x, y: 900 };
  const t = 0.35;
  const a = { x: b.x + (VP.x - b.x) * t + (i === tilted ? 120 : 0), y: b.y + (VP.y - b.y) * t };
  return { a, b, deg: perspMod.LINE_DEG };
});

function setup() {
  const group = { name: 'A', segments: edges(2) };
  // A second group, so the status is checked against the active one only.
  const other = { name: 'B', segments: edges(-1).map((s) => ({ ...s, a: { x: s.a.x, y: s.a.y + 50 } })) };
  const state = { w: 1000, h: 1000, img: {}, mode: 'lines', reflections: [], groups: [group, other], constraints: [], activeGroup: 0, groupResults: [] };
  const hints = [];
  const env = {
    state, perspMod, solverMod: { analyzeShadows: () => null }, joinList, hzNews: '',
    ui: { mark: true }, setHint: (t) => hints.push(t),
  };
  const code = `${slice('function fitGroup(segs) {', '\n}\n')}
    ${slice('function compute() {', '\n}\n')}
    ${slice('function sayMarkChange(was, now) {', '\n}\n')}
    ${slice('function markStatus() {', '\n}\n')}
    ${slice('function markResultText(status) {', '\n}\n')}`;
  const m = lift(code, 'compute, sayMarkChange, markStatus, markResultText', env);
  env.waitNote = () => '';
  return { state, hints, m };
}

test('the odd line passing to another line in the group is news, named right', () => {
  const { state, hints, m } = setup();
  m.compute();
  assert.equal(state.groupResults[0].status, 'bad');
  assert.deepEqual(state.groupResults[0].outliers, [2]);
  const was = { mode: 'lines', g: 0, status: m.markStatus(), hz: 'none' };
  assert.match(m.markResultText(was.status), /A3 is the likeliest odd one out/);
  // A3 is moved back onto the point and A4 is moved off: still bad, A4 now odd.
  state.groups[0].segments = edges(3);
  m.compute();
  assert.equal(state.groupResults[0].status, 'bad');
  assert.deepEqual(state.groupResults[0].outliers, [3]);
  const now = { mode: 'lines', g: 0, status: m.markStatus(), hz: 'none' };
  assert.notEqual(now.status, was.status, 'a new odd line changes the status');
  m.sayMarkChange(was, now);
  assert.equal(hints.length, 1, 'the hint is said again');
  assert.match(hints[0], /Lines A don’t meet at one point/);
  assert.match(hints[0], /A4 is the likeliest odd one out/);
  assert.doesNotMatch(hints[0], /A3/);
});

test('the same odd line stays quiet, and the result text is unchanged', () => {
  const { state, hints, m } = setup();
  m.compute();
  const s = m.markStatus();
  m.sayMarkChange({ mode: 'lines', g: 0, status: s, hz: 'none' }, { mode: 'lines', g: 0, status: m.markStatus(), hz: 'none' });
  assert.equal(hints.length, 0);
  assert.equal(m.markResultText(s), m.markResultText('bad'));
  // The other group fits, so switching to it reads as plain ok.
  state.activeGroup = 1;
  assert.equal(m.markStatus(), 'ok');
});
