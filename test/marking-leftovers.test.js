// Two small marking leftovers, lifted from src/app.js and run against
// stand-ins as in drag-guards.test.js: a point dropped onto the other end of
// its own line gives back the group the drag made active, and a reflection
// pair with both points on one spot draws no guide to the meeting point.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Names the env does not give become do-nothing functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

function dropOnPartner({ took }) {
  const seg = { a: { x: 0, y: 0 }, b: { x: 100, y: 100 } };
  const env = {
    state: { mode: 'lines', activeGroup: took ? 1 : 0 },
    said: [],
    commits: 0,
    hints: 0,
    pointRef: () => seg,
    refine: (p) => p,
    markId: () => 'B1',
    announce: (s) => env.said.push(s),
    commit: () => { env.commits++; },
    setLinesHint: () => { env.hints++; },
  };
  const { finishPointDrag } = lift(slice('function finishPointDrag(d) {', '\n}\n'), 'finishPointDrag', env);
  // The drag moved end a of line B1 (group 1) onto end b, from group A.
  seg.a = { x: 100.5, y: 100 };
  const d = { moved: true, took, hit: { kind: 'line', g: 1, i: 0, which: 'a' }, from: { x: 0, y: 0 }, before: { activeGroup: 0 }, min: 2 };
  return { env, seg, said: finishPointDrag(d) };
}

test('a point dropped onto its partner gives back the group active before the drag', () => {
  const { env, seg, said } = dropOnPartner({ took: true });
  assert.equal(said, true);
  assert.deepEqual(seg.a, { x: 0, y: 0 }, 'the point is back where it was');
  assert.equal(env.commits, 0, 'no undo step');
  assert.match(env.said[0], /^Too close/);
  assert.equal(env.state.activeGroup, 0, 'group A is active again');
});

test('a drop onto the partner leaves the group alone when the drag took none', () => {
  const { env } = dropOnPartner({ took: false });
  assert.equal(env.state.activeGroup, 0);
});

function drawWith(reflections, r) {
  const guides = [];
  const env = {
    state: { reflections, reflResult: r, w: 1000, selected: null },
    ctx: { globalAlpha: 1, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} },
    toScreen: (p) => p,
    clippedLine: (p) => { guides.push(p); return true; },
    COLORS: { bad: 'red' },
    REFL_COLOR: 'blue',
  };
  const { drawReflections } = lift(slice('function drawReflections() {', '\n}\n'), 'drawReflections', env);
  drawReflections();
  return guides;
}

test('a dead reflection pair draws no guide toward the meeting point', () => {
  const refl = [
    { a: { x: 100, y: 100 }, b: { x: 110, y: 200 } },
    { a: { x: 300, y: 100 }, b: { x: 290, y: 200 } },
    { a: { x: 500, y: 150 }, b: { x: 500, y: 150 } }, // as a loaded file can hold
  ];
  const finite = drawWith(refl, { vp: { x: 200, y: 1000 }, bad: [], dead: [2] });
  assert.equal(finite.length, 2, 'one guide per live pair');
  assert.ok(!finite.some((p) => p.x === 500), 'none from the dead pair');
  // A meeting point infinitely far away draws two guides per pair.
  const far = drawWith(refl, { vp: { infinite: true, dx: 0, dy: 1 }, bad: [], dead: [2] });
  assert.equal(far.length, 4);
  assert.ok(!far.some((p) => p.x === 500));
});
