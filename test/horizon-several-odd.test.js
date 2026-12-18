// Four or more groups On ground that miss one horizon: the app names a group
// as the likeliest odd one out only when leaving out that group alone lets the
// rest agree. When all of them sit a little off, leaving out any one of
// several does, and naming the one that misses most would point at a group
// the lines do not single out. The finding then lists them, names none, marks
// no single group and draws the full horizon in red. The app.js pieces are
// lifted from its source and run against the real analysis, as in
// reflect-app-wording.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';
import { plainCard } from '../src/cards.js';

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

const W = 4000, H = 3000;
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

// Three edges from the foreground heading for one vanishing point.
const edges = (vp) => [800, 2000, 3200].map((x, i) => {
  const b = { x, y: 2900 - i * 150 };
  return { a: { x: b.x + (vp.x - b.x) * 0.3, y: b.y + (vp.y - b.y) * 0.3 }, b, deg: 1 };
});
// Four level directions. SPREAD: B 120 px above the horizon line y = 1000 and
// C 120 px below, so the four just miss one horizon and leaving out A, B or C
// each lets the rest agree. ONE: only D is far off.
const SPREAD = [{ x: -3000, y: 1000 }, { x: 1000, y: 1120 }, { x: 5000, y: 880 }, { x: 9000, y: 1000 }];
const ONE = [{ x: -3000, y: 1000 }, { x: 1000, y: 1000 }, { x: 5000, y: 1000 }, { x: 9000, y: 2500 }];

function handState(vps) {
  const state = {
    w: W, h: H, reflections: [], constraints: [], mode: 'lines',
    groups: vps.map((vp, i) => ({ name: 'ABCD'[i], flat: true, segments: edges(vp) })),
  };
  const env = { state, perspMod, solverMod: { analyzeShadows: () => null }, joinList };
  lift(`${slice('function fitGroup(segs) {', '\n}\n')}\n${slice('function compute() {', '\n}\n')}`, 'compute', env).compute();
  return state;
}

// The horizon part of verdictItems().
function findings(state) {
  const code = `const items = [];
    ${slice('  const hr = state.horizonResult;\n  if (hr) {\n', '\n  }\n')}`;
  return lift(code, 'items', { state, joinList, groupBox: (g) => ({ group: g.name }), segBox: () => null }).items;
}

function news(state) {
  const env = { state, joinList };
  const { markNow, horizonNews } = lift(`${slice('function markNow() {', '\n}\n')}\n${slice('function horizonNews(was, now) {', '\n}\n', 'function horizonCloseText')}`, 'markNow, horizonNews', env);
  return { key: markNow().hz, said: horizonNews({ mode: 'lines', hz: 'none' }, { mode: 'lines', hz: 'bad' }) };
}

test('the test case: every group but D could be the odd one out', () => {
  const hr = perspMod.analyzeHorizon(SPREAD.map((vp) => perspMod.analyzeGroup(edges(vp), W, H).vph), W, H);
  assert.equal(hr.status, 'bad');
  assert.deepEqual([...hr.outliers].sort(), [0, 1, 2]);
});

test('several possible odd groups On ground: listed, none named as the likeliest', () => {
  const state = handState(SPREAD);
  const hr = state.horizonResult;
  assert.equal(hr.status, 'bad');
  assert.ok(hr.outliers.length > 1);
  const [item] = findings(state);
  assert.equal(item.key, 'hz-bad');
  assert.doesNotMatch(item.text, /likeliest|Without group/);
  assert.match(item.text, /Leaving out any one of A, B and C lets the others share one horizon, so the lines don’t show which one is off\./);
  assert.equal(item.box, null, 'no single group is framed');
  // The card says the marks do not show which group is off.
  const card = plainCard('lines', [item]);
  assert.ok(card.body.some((t) => /don’t show which group is off/.test(t)), card.body.join(' '));
  assert.ok(!card.body.some((t) => /likeliest/.test(t)));
  // The horizon drawn is the one all groups give, not one without a guess.
  assert.deepEqual(hr.drawLine, hr.line);
  // The hint names no group, and a new candidate set is not news of its own.
  const { key, said } = news(state);
  assert.equal(key, 'bad');
  assert.equal(said, 'The groups On ground don’t share one horizon.');
});

test('one odd group On ground is still named and framed', () => {
  const state = handState(ONE);
  const hr = state.horizonResult;
  assert.equal(hr.status, 'bad');
  assert.deepEqual(hr.outliers, [3]);
  const [item] = findings(state);
  assert.match(item.text, /Without group D, the others share one horizon, so it is the likeliest odd one out\./);
  assert.deepEqual(item.box, { group: 'D' });
  assert.notDeepEqual(hr.drawLine, hr.line);
  const card = plainCard('lines', [item]);
  assert.ok(card.body.some((t) => /likeliest odd one out is named under Details/.test(t)));
  const { key, said } = news(state);
  assert.equal(key, 'bad3');
  assert.equal(said, 'The groups On ground don’t share one horizon. D is the likeliest odd one out.');
});

function autoState(vps) {
  const groups = vps.map((vp, i) => ({ name: `V${i + 1}`, flat: true, vph: perspMod.analyzeGroup(edges(vp), W, H).vph, segments: edges(vp) }));
  groups.push({ name: `V${vps.length + 1}`, flat: false, vertical: true, vph: [0, 1, 0], segments: [] });
  const state = { w: W, h: H, groups: [], reflections: [], constraints: [], auto: { groups, segCount: 40, horizon: { flagged: [], status: 'ok', flat: [] } } };
  const env = { state, perspMod, joinList, groupBox: (g) => ({ group: g.name }) };
  lift(slice('function compute() {', '\n}\n'), 'compute', { ...env, fitGroup: () => null, solverMod: { analyzeShadows: () => null } }).compute();
  return { state, items: lift(slice('function autoItems() {', '\n}\n'), 'autoItems', env).autoItems() };
}

test('detected groups On ground: several possible odd ones are listed, not one picked', () => {
  const { state, items } = autoState(SPREAD);
  assert.ok(state.autoStrict.outliers.length > 1);
  const bad = items.find((x) => x.key === 'strict-bad');
  assert.ok(bad);
  assert.doesNotMatch(bad.text, /Without/);
  assert.match(bad.text, /Leaving out any one of V1, V2 and V3 lets the others agree, so the lines don’t show which one is off\./);
});

test('detected groups On ground: one odd group is still named', () => {
  const { items } = autoState(ONE);
  const bad = items.find((x) => x.key === 'strict-bad');
  assert.match(bad.text, /Without V4, the others agree\./);
  assert.deepEqual(bad.box, { group: 'V4' });
});

test('rows and lines on the photo mark a single odd group only', () => {
  // Group rows: with several candidates every group On ground stays marked.
  assert.match(src, /\(hr\.outliers\.length !== 1 \|\| hr\.groups\[hr\.outliers\[0\]\] === gi\)/);
  // Detected groups drawn in red: only the one odd group.
  assert.match(src, /state\.autoStrict\.outliers\.length === 1 && state\.autoStrict\.groups\[state\.autoStrict\.outliers\[0\]\] === gi/);
  // The horizon is drawn in the normal colour only when one group was left out of it.
  assert.match(src, /const trusted = hr\.status !== 'bad' \|\| hr\.outliers\.length === 1;/);
});
