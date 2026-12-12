// Two pieces of one edge are one line, not two. Three segments where two lie
// along the same edge are really two lines, and any two lines meet, so the
// group cannot pass yet: it needs one more line along a different edge. The
// app.js pieces are lifted from its source, as in coincident-counts.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';
import { plainCard } from '../src/cards.js';
import { shortText } from '../src/plain.js';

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
const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const seg = ([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
const SAME = [[0, 0, 10, 10], [0, 0, 10, 10], [0, 50, 10, 50]].map(seg);
const PARALLEL = [[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400]].map(seg);

function findings(state) {
  const fitGroup = lift(slice('function fitGroup(segs) {', '\n}\n'), 'fitGroup', { state, perspMod }).fitGroup;
  state.reflResult = state.reflections.length ? fitGroup(state.reflections) : null;
  state.groupResults = state.groups.map((g) => fitGroup(g.segments));
  const code = `const items = [];
    ${slice('  state.groups.forEach((g, gi) => {', '\n  });\n')}
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`;
  return lift(code, 'items', { state, joinList, groupBox: () => null, segBox: () => null }).items;
}

test('two pieces of one edge plus one other line are two lines, not a test', () => {
  const r = analyzeGroup(SAME, W, H);
  // Before: 'ok', "all 3 meet at one vanishing point".
  assert.equal(r.status, 'need-more');
  assert.equal(r.why, 'same-line');
  assert.ok(!r.together);
});

test('three distinct lines are judged as before', () => {
  const r = analyzeGroup(PARALLEL, W, H);
  assert.equal(r.status, 'ok');
  assert.equal(r.why, undefined);
  // Any two pieces of a line still fall to the existing together case.
  assert.ok(analyzeGroup([seg([0, 0, 10, 10]), seg([20, 20, 30, 30]), seg([40, 40, 50, 50])], W, H).together);
});

test('the findings say the edge counts once and ask for one more, never "add 0 more"', () => {
  const items = findings({ w: W, h: H, reflections: [], groups: [{ name: 'A', segments: SAME }] });
  const a = items.find((x) => x.check === 'lines');
  assert.equal(a.key, 'need');
  assert.equal(a.text, 'Lines A: two of these lines run along the same edge, so they count once. Draw one more along a different edge for a real test.');
  assert.doesNotMatch(a.text, /0 more|meet at one/);
  assert.equal(a.data.more, 1);
  assert.equal(shortText([a]), 'Group A still needs 1 more line before it can be tested.');
  const card = plainCard('lines', [a]);
  assert.equal(card.summary, 'Draw lines along different edges.');
  assert.equal(card.body[0], 'Pieces of one edge count as one line, and two lines always meet somewhere, so each group needs three lines along different edges.');
});

test('reflection pairs along one line say so too', () => {
  const items = findings({ w: W, h: H, reflections: SAME, groups: [] });
  const r = items.find((x) => x.check === 'reflections');
  assert.equal(r.key, 'need');
  assert.equal(r.text, 'Reflections: two of these pairs run along the same line, so they count once. Mark one more pair away from that line for a real test.');
  assert.equal(plainCard('reflections', [r]).summary, 'Mark a pair away from the others.');
});
