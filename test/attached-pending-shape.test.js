// The first point of a half-made mark is drawn in the shape its finished mark
// gives it. A cast shadow starts at its tip, a square; an attached shadow
// starts at its shade point, which drawAttached draws as a circle. The
// half-made attached point used to show as a square and then turn into a
// circle once the lit point was placed. drawPending is lifted from
// src/app.js and run against stand-ins.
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

// The shape drawPending gives the half-made point.
function pendingShape(state) {
  const shapes = [];
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
  const draw = new Function('state', 'ctx', 'toScreen', 'modeColor', 'handle',
    `${slice('function drawPending() {', '\n}\n')} return drawPending;`)(
    state,
    ctx,
    (p) => p,
    () => '#fff',
    (p, shape) => shapes.push(shape),
  );
  draw();
  assert.equal(shapes.length, 1, 'one handle for the half-made point');
  return shapes[0];
}

// The shape a finished mark gives its first point, read from the drawing code.
const attachedFirst = slice('function drawAttached(', '\n}\n').match(/handle\(p, '(\w+)'/)?.[1];
const castFirst = slice('function drawShadows() {', '\n}\n').match(/handle\(s, '(\w+)'/)?.[1];

test('the half-made point of a cast shadow has the shape of its finished tip', () => {
  assert.ok(castFirst, 'drawShadows draws the shadow tip');
  const pending = { x: 10, y: 10 };
  assert.equal(pendingShape({ mode: 'shadow', shadowKind: 'cast', pending, mouse: null }), castFirst);
});

test('the half-made point of an attached shadow has the shape of its finished shade point', () => {
  assert.ok(attachedFirst, 'drawAttached draws the shade point');
  const pending = { x: 10, y: 10 };
  assert.equal(pendingShape({ mode: 'shadow', shadowKind: 'attached', pending, mouse: { x: 40, y: 10 } }), attachedFirst);
});
