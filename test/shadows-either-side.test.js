// Nearly parallel cast shadows, as under a distant sun, fit a light in front
// of the camera and one behind it: the wedges meet far off on both sides.
// Before, the finding said "in front of the camera" and the card called the
// green area "where the light can be", which the marks never showed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeShadows } from '../src/solver.js';
import { plainCard } from '../src/cards.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Free names not in env become no-op functions.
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

// The shadows part of verdictItems(), with the real analysis.
function findings(constraints) {
  const state = { w: 1200, h: 800, constraints };
  state.shadowResult = analyzeShadows(constraints, { x: 600, y: 400 });
  const code = `const items = [];
    ${slice('  const sr = state.shadowResult;\n  // Pairs with both points on one spot', '\n  state.groups.forEach(')
    .replace(/\n {2}state\.groups\.forEach\($/, '')}`;
  return lift(code, 'items', { state, label, joinList, shadowBox: () => null, shadowLightBox: () => null }).items;
}

// Three posts in afternoon sun: tops up and to the left of their shadows' tips.
const sun = [cast([300, 700, 200, 500]), cast([700, 720, 610, 510]), cast([1000, 650, 905, 450])];
// Three posts under a lamp at (600, 100) in the frame.
const lamp = [cast([300, 700, 330, 640]), cast([700, 720, 690, 658]), cast([1000, 650, 960, 595])];

test('near-parallel shadows fit a light on either side of the camera', () => {
  const r = analyzeShadows(sun, { x: 600, y: 400 });
  assert.ok(r.consistent);
  assert.ok(r.front.length && r.behind.length);
  const [it] = findings(sun);
  assert.equal(it.key, 'ok');
  assert.deepEqual(it.data, { behind: false, either: true });
  assert.equal(it.text, 'Shadows: all 3 can come from one light source in front of or behind the camera. The green area shows where it can be if in front.');
  const body = plainCard('shadows', [it], { count: 3 }).body.join(' ');
  assert.match(body, /in front of the camera or behind it/);
  assert.match(body, /where it can be if in front/);
  assert.doesNotMatch(body, /where the light can be/);
});

test('shadows meeting at a lamp in the frame still say in front', () => {
  const r = analyzeShadows(lamp, { x: 600, y: 400 });
  assert.ok(r.consistent);
  assert.equal(r.behind.length, 0);
  const [it] = findings(lamp);
  assert.deepEqual(it.data, { behind: false, either: false });
  assert.equal(it.text, 'Shadows: all 3 can come from one light source in front of the camera.');
  assert.match(plainCard('shadows', [it], { count: 3 }).body[0], /The green area shows where the light can be/);
});

test('two near-parallel pairs say either side and still ask for a third', () => {
  const [it] = findings(sun.slice(0, 2));
  assert.equal(it.key, 'two');
  assert.match(it.text, /^Shadows: all 2 can come from one light source in front of or behind the camera\. .*add a third/);
});
