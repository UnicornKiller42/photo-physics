// Third wording review. Marks along one line say "two" only when exactly two
// share it, and ask for the next mark on a line of its own when four or more
// may share two lines; the cards ask for two pairs in the plural when two
// are missing. A resize with the framed finding's box gone fits, as the sheet
// does. The grain and reflection texts say only what is true. The app.js
// pieces are lifted from its source, as in shadows-review.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyzeShadows } from '../src/solver.js';
import * as perspMod from '../src/perspective.js';
import { plainCard } from '../src/cards.js';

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

// ---------- shadows ----------

const C = { x: 500, y: 500 };
const L = { x: 500, y: -1000 };
const toward = (s, deg = 3) => ({ s, o: { x: s.x + (L.x - s.x) * 0.1, y: s.y + (L.y - s.y) * 0.1 }, deg });
const along = (m, t) => toward({ x: m.s.x + (L.x - m.s.x) * t, y: m.s.y + (L.y - m.s.y) * t });
const A = toward({ x: 100, y: 500 });
const B = toward({ x: 900, y: 500 });

function shadowItem(constraints) {
  const state = { w: 1000, h: 1000, constraints, shadowResult: analyzeShadows(constraints, C) };
  const code = `const items = [];
    ${slice('  const sr = state.shadowResult;\n  // Pairs with both points on one spot', '\n  state.groups.forEach(')
    .replace(/\n {2}state\.groups\.forEach\($/, '')}`;
  return lift(code, 'items', { state, label, joinList, shadowBox: () => null, shadowLightBox: () => null }).items[0];
}

test('three shadow pairs on one line and one elsewhere do not say "two"', () => {
  const it = shadowItem([A, along(A, 0.2), along(A, 0.4), B]);
  assert.equal(it.data.more, 1);
  assert.match(it.text, /Some of these pairs lie along the same line, so they count once\. Mark one more pair on a line of its own for a real test\./);
  assert.doesNotMatch(it.text, /Two of these|away from that line/);
});

test('two shadow pairs on each of two lines are not sent away from "that line"', () => {
  const it = shadowItem([A, along(A, 0.2), B, along(B, 0.2)]);
  assert.equal(it.data.more, 1);
  assert.match(it.text, /Some of these pairs .* Mark one more pair on a line of its own/);
  assert.doesNotMatch(it.text, /that line/);
});

test('the shadows card asks for two pairs in the plural when two are missing', () => {
  const it = shadowItem([A, along(A, 0.2), along(A, 0.4)]);
  assert.equal(it.data.more, 2);
  assert.equal(plainCard('shadows', [{ check: 'shadows', ...it }], { count: 3 }).summary, 'Mark two more pairs on different lines.');
  const one = shadowItem([A, { ...A }, B]);
  assert.equal(plainCard('shadows', [{ check: 'shadows', ...one }], { count: 3 }).summary, 'Mark a pair away from the others.');
});

// ---------- lines and reflections ----------

const seg = ([ax, ay, bx, by]) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });
const E1 = [0, 0, 10, 10], E2 = [0, 50, 10, 50];

function perspItems(state) {
  const fitGroup = lift(slice('function fitGroup(segs) {', '\n}\n'), 'fitGroup', { state, perspMod }).fitGroup;
  state.reflResult = state.reflections.length ? fitGroup(state.reflections) : null;
  state.groupResults = state.groups.map((g) => fitGroup(g.segments));
  const code = `const items = [];
    ${slice('  state.groups.forEach((g, gi) => {', '\n  });\n')}
    ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`;
  return lift(code, 'items', { state, joinList, groupBox: () => null, segBox: () => null }).items;
}

test('four lines with two edges shared say "some" and ask for an edge of its own', () => {
  const segs = [E1, E1, E2, E2].map(seg);
  const a = perspItems({ w: 1000, h: 1000, reflections: [], groups: [{ name: 'A', segments: segs }] })[0];
  assert.equal(a.data.more, 1);
  assert.equal(a.text, 'Lines A: some of these lines run along the same edge, so they count once. Draw one more along an edge of its own for a real test.');
});

test('four reflection pairs with two lines shared say "some", and the card counts the pairs', () => {
  const r = perspItems({ w: 1000, h: 1000, reflections: [E1, E1, E2, E2].map(seg), groups: [] })[0];
  assert.equal(r.data.more, 1);
  assert.equal(r.text, 'Reflections: some of these pairs run along the same line, so they count once. Mark one more pair on a line of its own for a real test.');
  assert.equal(plainCard('reflections', [r]).summary, 'Mark a pair away from the others.');
  assert.equal(plainCard('reflections', [{ ...r, data: { more: 2, same: true } }]).summary, 'Mark two more pairs on different lines.');
});

// ---------- the hint while marking ----------

function hint(mode, live, more, dead = []) {
  const marks = Array.from({ length: live + dead.length }, () => ({}));
  const state = { mode, constraints: marks, reflections: marks, groups: [{ segments: marks }], activeGroup: 0 };
  const said = [];
  const code = `if (false) {}\n${slice("  else if (fit?.why === 'same-line') {", '\n  }\n')}`;
  lift(code, '', { state, fit: { why: 'same-line', more, dead }, setHint: (t) => said.push(t) });
  return said[0];
}

test('the marking hint says "two" only for three live marks one short', () => {
  for (const mode of ['shadow', 'lines', 'reflect']) {
    assert.equal(hint(mode, 3, 1), 'Two of these run along the same line, so they count once. Mark the next one away from it.');
    assert.equal(hint(mode, 3, 1, [5]), hint(mode, 3, 1), 'a dead mark is not counted');
    assert.equal(hint(mode, 4, 1), 'Some of these run along the same line, so they count once. Mark the next one on a line of its own.');
    assert.equal(hint(mode, 3, 2), hint(mode, 4, 1));
  }
});

// ---------- a resize when the framed box is gone ----------

test('a resize with the framed finding’s marks deleted fits instead of keeping the old offsets', () => {
  const calls = [];
  const view = { scale: 3, tx: -900, ty: -900 };
  const env = {
    state: { img: {}, w: 1000, h: 1000, view },
    autoFit: false,
    framedBox: { x0: 0, y0: 0, x1: 10, y1: 10 },
    reframeBox: () => null,
    zoomToBox: (b, a) => calls.push([b, a]),
    keepInView: () => { calls.push('keep'); return {}; },
    canvas: {}, ctx: { setTransform() {} },
    window: { devicePixelRatio: 1 },
    stageRect: () => ({ width: 800, height: 600 }),
    visibleRect: () => ({ x: 0, y: 0, w: 800, h: 600 }),
  };
  lift(slice('function resize() {', '\n}\n'), 'resize', env).resize();
  assert.deepEqual(calls, [[null, false]], 'zoomToBox(null) falls back to the fit');
  assert.match(slice('function zoomToBox(', '\n}\n'), /if \(!box\) \{ fitView\(animate\); return; \}/);
});

// ---------- grain and reflections wording ----------

test('the flat grain texts do not claim no change at all between pixels', () => {
  const card = plainCard('grain', [{ check: 'grain', key: 'level-none', status: 'info', data: { why: 'flat', squares: 0 }, text: '' }]);
  const body = card.body.join(' ');
  assert.match(body, /Here they are flat or smoothly shaded, with no pixel-to-pixel grain\./);
  assert.doesNotMatch(body, /no change at all/);
  assert.ok(src.includes("'Grain: the smooth areas are flat or smoothly shaded, as in a drawing or screenshot, so there is no grain to measure.'"));
  assert.ok(!src.includes('perfectly flat, as in a drawing'));
});

test('a reflection pair that misses is not said to run across the meeting point', () => {
  assert.ok(src.includes("also ${mb.length === 1 ? 'points' : 'point'} back past the point the others meet at, which one flat surface can\\u2019t do."));
  assert.ok(!src.includes("'runs' : 'run'} across the point the others meet at"));
});
