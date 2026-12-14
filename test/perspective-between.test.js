// Edges parallel in the scene meet beyond both ends of every drawn piece, or
// at infinity, never inside one. Three hand-drawn lines crossing at their
// midpoints like an asterisk used to pass, the meeting point in the middle of
// all three. A plain group whose point lies inside a line is now bad, why
// 'between'; automatic edges (src/vanish.js) keep using angleToVP unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';
import { reportText } from '../src/report.js';
import { plainCard } from '../src/cards.js';

const { analyzeGroup, angleToVP } = perspMod;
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

const W = 1000, H = 1000;
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const seg = ([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
const WORDS = 'cross inside their own drawn length, so they can’t be parallel edges in the scene; check that each line follows one straight edge.';

// Three lines through (500, 500), 60 degrees apart, each centred on it.
const ASTERISK = [0, 60, 120].map((d) => {
  const t = (d * Math.PI) / 180;
  return seg([500 - 200 * Math.cos(t), 500 - 200 * Math.sin(t), 500 + 200 * Math.cos(t), 500 + 200 * Math.sin(t)]);
});
// The same, crossing 40% of the way along each line (a hand never lands on
// the exact midpoint, where the angle to the point is all rounding).
const SKEWED = [0, 60, 120].map((d) => {
  const t = (d * Math.PI) / 180;
  return seg([500 - 160 * Math.cos(t), 500 - 160 * Math.sin(t), 500 + 240 * Math.cos(t), 500 + 240 * Math.sin(t)]);
});
// Three edges aimed at (500, -1500), well above the photo.
const VP = { x: 500, y: -1500 };
const toward = (x, y, len, vp = VP) => {
  const d = Math.hypot(vp.x - x, vp.y - y);
  return seg([x, y, x + ((vp.x - x) / d) * len, y + ((vp.y - y) / d) * len]);
};
const CONVERGING = [toward(100, 900, 400), toward(500, 900, 400), toward(900, 900, 400)];

const map = (segs, f) => segs.map((s) => ({ ...s, a: f(s.a), b: f(s.b) }));

test('an asterisk of lines crossing at their midpoints is bad, why between', () => {
  const r = analyzeGroup(ASTERISK, W, H);
  assert.equal(r.status, 'bad');
  assert.equal(r.why, 'between');
  assert.deepEqual(r.bad, [0, 1, 2]);
  assert.deepEqual(r.outliers, []);
  // The point is where the lines cross; they all aim at it.
  assert.ok(Math.hypot(r.vp.x - 500, r.vp.y - 500) < 1, JSON.stringify(r.vp));
  r.errors.forEach((e) => assert.ok(e < 1e-6));
  const s = analyzeGroup(SKEWED, W, H);
  assert.equal(s.why, 'between');
  assert.deepEqual(s.bad, [0, 1, 2]);
});

test('ordinary converging lines, the point beyond their ends, still pass', () => {
  const r = analyzeGroup(CONVERGING, W, H);
  assert.equal(r.status, 'ok');
  assert.equal(r.why, undefined);
});

test('parallel lines (point at infinity) and near-parallel ones (point far away) pass', () => {
  const par = [[100, 100, 100, 600], [300, 100, 300, 600], [500, 100, 500, 600]].map(seg);
  assert.equal(analyzeGroup(par, W, H).status, 'ok');
  const far = { x: 500, y: -1e7 };
  const near = [toward(100, 900, 600, far), toward(500, 900, 600, far), toward(900, 900, 600, far)];
  const r = analyzeGroup(near, W, H);
  assert.equal(r.status, 'ok');
  assert.equal(r.why, undefined);
});

test('a point just past one end, or inside the end margin, passes', () => {
  // Lines aimed at (500, 100); the middle one runs from y 900 up to y 120
  // or y 80: the point lies 20 px short of its end (2.6% of 780 px, inside
  // the 5% margin) or 20 px past it.
  const P = { x: 500, y: 100 };
  for (const end of [120, 80]) {
    const segs = [toward(100, 900, 500, P), seg([500, 900, 500, end]), toward(900, 900, 500, P)];
    const r = analyzeGroup(segs, W, H);
    assert.equal(r.status, 'ok', `end ${end}: ${r.why}`);
  }
  // Well inside (20% of the middle line past the point) is caught.
  const deep = [toward(100, 900, 500, P), seg([500, 900, 500, -100]), toward(900, 900, 500, P)];
  const r = analyzeGroup(deep, W, H);
  assert.equal(r.status, 'bad');
  assert.equal(r.why, 'between');
  assert.deepEqual(r.bad, [1]);
});

test('lines on both sides of the point, none crossing it, pass (rails seen from above)', () => {
  // Point (500, 500): two pieces below it, two above, none reaching it.
  const P = { x: 500, y: 500 };
  const segs = [
    seg([200, 950, 200 + 0.4 * 300, 950 - 0.4 * 450]),
    seg([800, 950, 800 - 0.4 * 300, 950 - 0.4 * 450]),
    seg([300, 50, 300 + 0.5 * 200, 50 + 0.5 * 450]),
    seg([700, 50, 700 - 0.5 * 200, 50 + 0.5 * 450]),
  ];
  segs.forEach((s) => assert.ok(angleToVP(s, P) < 1e-6));
  const r = analyzeGroup(segs, W, H);
  assert.equal(r.status, 'ok', r.why);
});

test('the verdict holds under rotation and scale', () => {
  for (const [deg, k] of [[0, 1], [37, 1], [90, 0.5], [200, 2], [311, 3]]) {
    const t = (deg * Math.PI) / 180;
    const f = (p) => ({ x: 500 + k * ((p.x - 500) * Math.cos(t) - (p.y - 500) * Math.sin(t)), y: 500 + k * ((p.x - 500) * Math.sin(t) + (p.y - 500) * Math.cos(t)) });
    const a = analyzeGroup(map(SKEWED, f), W, H);
    assert.equal(a.status, 'bad', `asterisk ${deg} ${k}`);
    assert.equal(a.why, 'between');
    const c = analyzeGroup(map(CONVERGING, f), W, H);
    assert.equal(c.status, 'ok', `converging ${deg} ${k}: ${c.why}`);
  }
});

test('reflection pairs keep their own straddle check', () => {
  // Oriented groups go through orient, never inside.
  const r = analyzeGroup(ASTERISK, W, H, { oriented: true });
  assert.notEqual(r.why, 'between');
});

function findings(state) {
  const fitGroup = lift(slice('function fitGroup(segs) {', '\n}\n'), 'fitGroup', { state, perspMod }).fitGroup;
  state.groupResults = state.groups.map((g) => fitGroup(g.segments));
  const code = `${slice('function betweenLines(g, r, live) {', '\n}\n')}
    const items = [];
    ${slice('  state.groups.forEach((g, gi) => {', '\n  });\n')}`;
  return lift(code, 'items', { state, joinList, groupBox: () => null, segBox: () => null }).items;
}

test('the findings, hint and copied report word it plainly', () => {
  const state = { w: W, h: H, mode: 'lines', activeGroup: 0, reflections: [], constraints: [], groups: [{ name: 'A', segments: ASTERISK }] };
  const items = findings(state);
  const it = items.find((x) => x.check === 'lines');
  assert.equal(it.status, 'bad');
  assert.equal(it.key, 'bad');
  assert.equal(it.data.between, 3);
  assert.equal(it.text, `Lines A ${WORDS}`);
  assert.doesNotMatch(it.text, /off by|odd one out/);

  const hint = lift(`${slice('function betweenLines(g, r, live) {', '\n}\n')}\n${slice('function markResultText(status) {', '\n}\n')}`, 'markResultText',
    { state, joinList, hzNews: '', coarse: { matches: false } }).markResultText('bad');
  assert.equal(hint, `Lines A ${WORDS}`);

  const card = { id: 'lines', ...plainCard('lines', items), items };
  assert.equal(card.summary, 'Some marked lines cross inside their own drawn length.');
  assert.doesNotMatch(card.body.join(' '), /don.t meet at one point/);
  const text = reportText({ summary: { title: 'Something does not add up' }, cards: [card] });
  assert.ok(text.includes(`  - Lines A ${WORDS}`), text);
});

test('only some lines holding the point: those are named', () => {
  const P = { x: 500, y: 100 };
  const state = { w: W, h: H, mode: 'lines', activeGroup: 0, reflections: [], constraints: [], groups: [{ name: 'B', segments: [toward(100, 900, 500, P), seg([500, 900, 500, -100]), toward(900, 900, 500, P)] }] };
  const it = findings(state).find((x) => x.check === 'lines');
  assert.equal(it.text, 'Lines B meet inside the drawn length of B2, so they can’t be parallel edges in the scene; check that each line follows one straight edge.');
});
