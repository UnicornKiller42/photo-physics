// Review of the Shadows check. Two shadow pairs along one line can never
// contradict each other (their wedges always overlap on that line, in front
// of or behind the camera), and a pair marked twice is the same pair. Such
// pairs count once: three marks with two of them on one line are only two
// real pairs, and two seldom disagree. Also, an attached shadow's keyboard
// note says what to mark next, as a cast shadow's does. The app.js pieces are
// lifted from its source, as in shadows-real-inputs.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeShadows } from '../src/solver.js';
import { plainCard } from '../src/cards.js';
import { keyPointText, shortText } from '../src/plain.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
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

const label = (i) => `S${i + 1}`;
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const toward = (s, L, deg = 3) => ({ s, o: { x: s.x + (L.x - s.x) * 0.1, y: s.y + (L.y - s.y) * 0.1 }, deg });
const C = { x: 500, y: 500 };
const L = { x: 500, y: -1000 };

function findings(constraints) {
  const state = { w: 1000, h: 1000, constraints, shadowResult: analyzeShadows(constraints, C) };
  const code = `const items = [];
    ${slice('  const sr = state.shadowResult;\n  // Pairs with both points on one spot', '\n  state.groups.forEach(')
    .replace(/\n {2}state\.groups\.forEach\($/, '')}`;
  return lift(code, 'items', { state, label, joinList, shadowBox: () => null, shadowLightBox: () => null }).items;
}

function markStatus(constraints) {
  const state = { mode: 'shadow', constraints, shadowResult: analyzeShadows(constraints, C) };
  return lift(slice('function markStatus() {', '\n}\n'), 'markStatus', { state }).markStatus();
}

const A = toward({ x: 100, y: 500 }, L);
const B = toward({ x: 900, y: 500 }, L);
// Further along A's own line, towards the same light.
const A2 = toward({ x: A.s.x + (L.x - A.s.x) * 0.2, y: A.s.y + (L.y - A.s.y) * 0.2 }, L);
const D = toward({ x: 500, y: 800 }, L);

test('a pair marked twice counts once, so three marks are not yet a test', () => {
  const r = analyzeShadows([A, { ...A }, B], C);
  assert.equal(r.consistent, true);
  assert.equal(r.distinct, 2);
  // Before: "Shadows: all 3 can come from one light source ..." as a pass.
  const [it] = findings([A, { ...A }, B]);
  assert.equal(it.key, 'two');
  assert.equal(it.status, 'info');
  assert.equal(it.data.more, 1);
  assert.match(it.text, /Two of these pairs lie along the same line, so they count once\. Mark one more pair away from that line for a real test\./);
  assert.equal(markStatus([A, { ...A }, B]), 'need');
});

test('two pairs along one line count once', () => {
  const r = analyzeShadows([A, A2, B], C);
  assert.equal(r.distinct, 2);
  assert.equal(findings([A, A2, B])[0].key, 'two');
  // Three along one line: two more are needed.
  const three = [A, A2, toward({ x: A.s.x + (L.x - A.s.x) * 0.4, y: A.s.y + (L.y - A.s.y) * 0.4 }, L)];
  const [it] = findings(three);
  assert.equal(it.data.more, 2);
  assert.match(it.text, /Some of these pairs lie along the same line, so they count once\. Mark two more pairs away from that line/);
  assert.equal(shortText([{ check: 'shadows', ...it }]), 'Shadows still need 2 more marks before they can be tested.');
});

test('three pairs on different lines still pass', () => {
  const r = analyzeShadows([A, B, D], C);
  assert.equal(r.distinct, 3);
  const [it] = findings([A, B, D]);
  assert.equal(it.key, 'ok');
  assert.equal(markStatus([A, B, D]), 'ok');
  // A fourth on A's line changes nothing.
  assert.equal(findings([A, B, A2, D])[0].key, 'ok');
});

test('attached marks repeated count once too', () => {
  const at = { type: 'attached', p: { x: 300, y: 300 }, n: { x: 300, y: 280 }, deg: 5 };
  assert.equal(analyzeShadows([at, { ...at }, A], C).distinct, 2);
  // Same point, lit side the other way: a different mark.
  assert.equal(analyzeShadows([at, { ...at, n: { x: 300, y: 320 } }, A], C).distinct, 3);
});

test('the card says why the marks are not yet a test', () => {
  const [it] = findings([A, { ...A }, B]);
  const p = plainCard('shadows', [{ check: 'shadows', ...it }], { count: 3 });
  assert.equal(p.summary, 'Mark a pair away from the others.');
  assert.match(p.body.join(' '), /Pairs along one line count as one/);
});

test('an attached shadow, like a cast one, says what to mark next from the keyboard', () => {
  const run = (shadowKind) => {
    const state = { mode: 'shadow', shadowKind, constraints: [], pending: { x: 10, y: 10 }, view: { scale: 1 }, shadowResult: null, groups: [], reflections: [] };
    const code = slice('function placePoint(p) {', '\n}\n') + slice('function markId(sel) {', '\n}\n');
    return lift(code, 'placePoint', { state, label, $: () => ({}) }).placePoint({ x: 100, y: 100 });
  };
  const cast = run('cast');
  const at = run('attached');
  assert.equal(cast.more, true);
  // Before: false, so the note stopped at "S1 added."
  assert.equal(at.more, true);
  assert.equal(keyPointText({ mode: 'shadow', shadowKind: 'attached', id: at.id, more: at.more }), 'S1 added. Next, a shade point on another object.');
});
