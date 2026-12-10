// The Shadows check on inputs real people produce: two pairs that already
// contradict each other, a conflict that a pair alone explains, and a pair
// with both points on one spot (only a loaded analysis file can hold one).
// The app.js pieces are lifted from its source and run against the real
// analysis, as in coincident-counts.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeShadows, feasibleRegions } from '../src/solver.js';
import { plainCard } from '../src/plain.js';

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
const toward = (s, L, deg = 2) => cast([s.x, s.y, s.x + (L.x - s.x) * 0.1, s.y + (L.y - s.y) * 0.1], deg);

// The shadows part of verdictItems(), with the real analysis.
function findings(constraints) {
  const state = { w: 1000, h: 1000, constraints };
  state.shadowResult = constraints.length ? analyzeShadows(constraints, { x: 500, y: 500 }) : null;
  const code = `const items = [];
    ${slice('  const sr = state.shadowResult;\n  // Pairs with both points on one spot', '\n  state.groups.forEach(')
    .replace(/\n {2}state\.groups\.forEach\($/, '')}`;
  return lift(code, 'items', { state, label, joinList, shadowBox: () => null, shadowLightBox: () => null }).items;
}

function marking(constraints) {
  const state = { mode: 'shadow', constraints, shadowResult: analyzeShadows(constraints, { x: 500, y: 500 }) };
  const code = slice('// Where the check being marked stands', '\nfunction placePoint(').replace(/\nfunction placePoint\($/, '');
  return lift(code, 'markStatus, markResultText', { state, label, joinList });
}

// One pair points right from the origin, the other points down, away from
// where the first one's line runs. Their lines cross at (100, 0), which lies
// ahead of S1 but behind S2, so neither a light in front of the camera nor
// one behind it fits both.
const CROSSED = [cast([0, 0, 10, 0]), cast([100, 100, 100, 110])];

test('two shadows can already contradict each other', () => {
  const r = analyzeShadows(CROSSED);
  assert.equal(r.consistent, false);
  assert.deepEqual(r.conflict, [0, 1]);
  // So no text may tell the user that two always agree.
  const two = [cast([0, 0, 10, 0]), cast([100, 100, 110, 100])];
  const [it] = findings(two);
  assert.equal(it.key, 'two');
  assert.doesNotMatch(it.text, /always/);
  const card = plainCard('shadows', [it], { count: 2 });
  assert.doesNotMatch(card.body.join(' '), /always agree/);
});

test('the red conflict is the smallest one: a pair when a pair contradicts', () => {
  // From a random sweep. S5 is the odd one out, and S1 alone already
  // contradicts it. Before, the deletion filter dropped S1 first, because
  // S3 and S4 together also contradict S5, and so blamed three marks.
  const cs = [
    [1322, 1174, 1291, 831, 5], [444, 2458, 500, 1986, 3], [614, 234, 653, -16, 1],
    [2529, 433, 2377, 163, 3], [551, 2766, 1009, 2155, 5],
  ].map(([a, b, c, d, deg]) => cast([a, b, c, d], deg));
  const center = { x: 2000, y: 1500 };
  const r = analyzeShadows(cs, center);
  assert.equal(r.consistent, false);
  assert.deepEqual(r.outliers, [4]);
  assert.deepEqual(r.conflict, [0, 4]);
  const pair = [cs[0], cs[4]];
  assert.equal(feasibleRegions(pair, false, center).length + feasibleRegions(pair, true, center).length, 0);
});

test('the smallest conflict still holds every member it needs', () => {
  // Three shadows agree on a light up and to the right, a fourth on one far
  // to the left: no pair contradicts, so the answer is larger than two, and
  // dropping any member must make the rest agree.
  const L = { x: 500, y: -1000 };
  const cs = [toward({ x: 100, y: 500 }, L), toward({ x: 300, y: 600 }, L), toward({ x: 700, y: 600 }, L),
    toward({ x: 900, y: 500 }, L), toward({ x: 600, y: 550 }, { x: -3000, y: 200 })];
  const center = { x: 500, y: 400 };
  const r = analyzeShadows(cs, center);
  assert.equal(r.consistent, false);
  assert.ok(r.conflict.includes(4));
  for (const i of r.conflict) {
    const rest = r.conflict.filter((j) => j !== i).map((j) => cs[j]);
    assert.ok(feasibleRegions(rest, false, center).length + feasibleRegions(rest, true, center).length > 0, `without ${label(i)} the rest agree`);
  }
});

test('a pair with both points on one spot does not count', () => {
  const L = { x: 500, y: -1000 };
  const good = [toward({ x: 100, y: 500 }, L), toward({ x: 900, y: 500 }, L)];
  const dot = cast([300, 300, 300, 300]);
  const r = analyzeShadows([good[0], dot, good[1]]);
  assert.deepEqual(r.dead, [1]);
  // Before: "Shadows: all 3 can come from one light source in front of the
  // camera." as a pass, with only two real pairs.
  const [it] = findings([good[0], dot, good[1]]);
  assert.equal(it.key, 'two');
  assert.equal(it.status, 'info');
  assert.match(it.text, /^Shadows: all 2 can come from one light source in front of the camera\./);
  assert.match(it.text, /S2 has both points on the same spot, so it doesn’t count\./);
  const m = marking([good[0], dot, good[1]]);
  assert.equal(m.markStatus(), 'need');
  // A third real pair makes it a test, and the count leaves the dot out.
  const three = [good[0], dot, good[1], toward({ x: 500, y: 700 }, L)];
  assert.equal(findings(three)[0].key, 'ok');
  assert.match(findings(three)[0].text, /^Shadows: all 3 can/);
  assert.equal(marking(three).markResultText('ok'), 'All 3 shadows fit one light. Add more, or click Done.');
  // Only dots: still a finding, so the card says why nothing is tested.
  const [only] = findings([dot]);
  assert.equal(only.status, 'info');
  assert.match(only.text, /S1 has both points on the same spot/);
});

test('a dot is never blamed and does not make an odd one out', () => {
  const dot = cast([300, 300, 300, 300]);
  const r = analyzeShadows([CROSSED[0], dot, CROSSED[1], { type: 'attached', p: { x: 5, y: 5 }, n: { x: 5, y: 5 }, deg: 5 }]);
  assert.deepEqual(r.dead, [1, 3]);
  assert.deepEqual(r.conflict, [0, 2]);
  // Two real pairs left: too few to single one out.
  assert.deepEqual(r.outliers, []);
});

test('the card count is the real pairs', () => {
  assert.match(slice('function cardsModel() {', '\n}\n'), /count: state\.constraints\.length - \(state\.shadowResult\?\.dead\?\.length \|\| 0\)/);
});
