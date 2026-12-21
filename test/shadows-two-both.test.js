// Two shadow pairs that agree read "Shadows: both can come from one light
// source", not "all 2", in front of the camera, behind it, or either side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeShadows } from '../src/solver.js';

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
const cast = ([sx, sy, ox, oy], deg = 3) => ({ s: { x: sx, y: sy }, o: { x: ox, y: oy }, deg });

function findings(constraints) {
  const state = { w: 1200, h: 800, constraints };
  state.shadowResult = analyzeShadows(constraints, { x: 600, y: 400 });
  const code = `const items = [];
    ${slice('  const sr = state.shadowResult;\n  // Pairs with both points on one spot', '\n  state.groups.forEach(')
    .replace(/\n {2}state\.groups\.forEach\($/, '')}`;
  return lift(code, 'items', { state, label, joinList, shadowBox: () => null, shadowLightBox: () => null }).items;
}

const lamp = [cast([300, 700, 330, 640]), cast([700, 720, 690, 658])];
const sun = [cast([300, 700, 200, 500]), cast([700, 720, 610, 510])];
// Shadows heading for a point in the frame, the light behind the camera.
const behind = [cast([330, 640, 300, 700]), cast([690, 658, 700, 720])];

test('two pairs in front of the camera read both, not all 2', () => {
  const [it] = findings(lamp);
  assert.equal(it.key, 'two');
  assert.match(it.text, /^Shadows: both can come from one light source in front of the camera\. Two seldom disagree/);
});

test('two near-parallel pairs read both, either side', () => {
  const [it] = findings(sun);
  assert.match(it.text, /^Shadows: both can come from one light source in front of or behind the camera\./);
});

test('two pairs with the light behind the camera read both', () => {
  const [it] = findings(behind);
  assert.equal(it.data.behind, true);
  assert.match(it.text, /^Shadows: both can come from one light source behind the camera\./);
});

test('three or more keep the count', () => {
  const [it] = findings([...lamp, cast([1000, 650, 960, 595])]);
  assert.match(it.text, /^Shadows: all 3 can come/);
});
