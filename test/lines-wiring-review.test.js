// Review of the drawn-lines wiring: the odd one out a group names, and which
// groups ticked On ground feed the horizon. The app.js pieces are lifted from
// its source and run against the real analysis, as in coincident-counts.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';

const { analyzeGroup } = perspMod;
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
const seg = ([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, deg: 1 });
// Three edges that don't meet at one point: one level, two slanting apart.
const EDGE = [100, 500, 300, 500];
const X = [100, 100, 300, 300];
const Y = [800, 100, 900, 400];

test('two pieces of one edge and two other lines name no odd one out', () => {
  // Four lines, but only three edges: leaving out X or Y leaves two edges,
  // which always meet, so that was taken as "the others agree" and Y named.
  const r = analyzeGroup([EDGE, [600, 500, 800, 500], X, Y].map(seg), W, H);
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.outliers, []);
  // Four distinct edges, one of them off, still name it.
  const four = analyzeGroup([[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400], [700, 100, 760, 400]].map(seg), W, H);
  assert.equal(four.status, 'bad');
  assert.deepEqual(four.outliers, [3]);
});

// Lines aimed at a vanishing point, spread over the frame.
const toward = (vp, ys) => ys.map((y) => [100, y, 300, y + ((vp.y - y) * 200) / (vp.x - 100)]);

function horizon(groups) {
  const state = { w: W, h: H, constraints: [], reflections: [], groups, auto: null };
  const fitGroup = lift(slice('function fitGroup(segs) {', '\n}\n'), 'fitGroup', { state, perspMod }).fitGroup;
  lift(slice('function compute() {', '\n}\n'), 'compute', { state, perspMod, solverMod: {}, fitGroup, quickRun: false, QUICK_SHADOWS: 100, fullShadowKey: '' }).compute();
  return state;
}

test('a group On ground whose lines don’t meet gives the horizon no point', () => {
  const A = { name: 'A', flat: true, segments: toward({ x: -2000, y: 400 }, [200, 500, 800]).map(seg) };
  const B = { name: 'B', flat: true, segments: toward({ x: 3000, y: 400 }, [200, 500, 800]).map(seg) };
  const C = { name: 'C', flat: true, segments: [EDGE, X, Y].map(seg) };
  const st = horizon([A, B, C]);
  assert.equal(st.groupResults[0].status, 'ok');
  assert.equal(st.groupResults[1].status, 'ok');
  assert.equal(st.groupResults[2].status, 'bad');
  // C's least-squares point is no vanishing point: it used to fail the
  // horizon, blaming the ground for lines that don't meet in the first place.
  assert.deepEqual(st.horizonResult.groups, [0, 1]);
  assert.deepEqual(st.horizonResult.waiting, [2]);
  assert.notEqual(st.horizonResult.status, 'bad');
});

test('a bad group that the others settle still gives their point', () => {
  // Three lines meet and a fourth is off: the point of the three is sound.
  const C = { name: 'C', flat: true, segments: [[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400], [700, 100, 760, 400]].map(seg) };
  const A = { name: 'A', flat: true, segments: toward({ x: -2000, y: 400 }, [200, 500, 800]).map(seg) };
  const st = horizon([A, C]);
  assert.equal(st.groupResults[1].status, 'bad');
  assert.deepEqual(st.horizonResult.groups, [0, 1]);
  assert.deepEqual(st.horizonResult.waiting, []);
});
