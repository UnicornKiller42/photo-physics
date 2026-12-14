// A vanishing point that sits under the phone's sheet or a bar is inside the
// stage but not in view. drawLines used to draw its marker there (hidden)
// and skip the off-screen arrow, while offscreenArrow judges by
// visibleRect(), so the user saw neither. drawLines is lifted from app.js
// with stand-ins, as in lines-dead-guide.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';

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

const CODE = [
  slice('const CLIP_MARGIN', ';\n'),
  slice('function clipSegment(', '\n}\n'),
  slice('function clippedLine(', '\n}\n'),
  slice('function drawLines() {', '\n}\n'),
].join('\n');

const STAGE = { width: 400, height: 800 };
// A phone: top bar of 60px, sheet covering the bottom 300px.
const VISIBLE = { x: 0, y: 60, w: 400, h: 440 };

function ctxStub() {
  const c = { lineDashOffset: 0, globalAlpha: 1 };
  for (const k of ['moveTo', 'lineTo', 'stroke', 'beginPath', 'arc', 'fillText', 'setLineDash']) c[k] = () => {};
  c.measureText = () => ({ width: 50 });
  return c;
}

// Two lines meeting at `vp`; returns what drawLines did with that point.
function run(vp, active = true) {
  const segs = [
    { a: { x: vp.x - 150, y: vp.y - 400 }, b: { x: vp.x - 75, y: vp.y - 200 }, deg: 1 },
    { a: { x: vp.x + 150, y: vp.y - 400 }, b: { x: vp.x + 75, y: vp.y - 200 }, deg: 1 },
  ];
  const r = perspMod.analyzeGroup(segs, STAGE.width, STAGE.height);
  assert.ok(r.vp && !r.vp.infinite, 'the two lines give a finite point');
  const arrows = [];
  const markers = [];
  const env = {
    ctx: ctxStub(), perspMod, COLORS: { horizon: '#fff', bad: '#f00' }, MONO: '12px mono', tagBounds: null,
    state: {
      w: STAGE.width, h: STAGE.height, mode: 'lines', activeGroup: active ? 0 : 1, selected: null, horizonResult: null,
      groups: [{ name: 'A', color: '#0af', segments: segs }], groupResults: [r],
    },
    stageRect: () => STAGE, visibleRect: () => VISIBLE, toScreen: (p) => ({ ...p }),
    offscreenArrow: (target, text) => arrows.push(text),
    markAt: (q) => markers.push(q),
  };
  lift(CODE, 'drawLines', env).drawLines();
  return { r, arrows, markers };
}

test('a vanishing point under the phone sheet gets the off-screen arrow', () => {
  const { r, arrows, markers } = run({ x: 200, y: 650 });
  assert.ok(r.vp.y > VISIBLE.y + VISIBLE.h && r.vp.y < STAGE.height, 'the point is on stage, under the sheet');
  assert.deepEqual(arrows, ['vanishing point A']);
  assert.equal(markers.length, 0, 'no hidden marker under the sheet');
});

test('a vanishing point under the top bar gets the off-screen arrow', () => {
  const { r, arrows } = run({ x: 200, y: 30 });
  assert.ok(r.vp.y > 0 && r.vp.y < VISIBLE.y, 'the point is on stage, under the bar');
  assert.deepEqual(arrows, ['vanishing point A']);
});

test('a vanishing point in view gets its marker and no arrow', () => {
  const { arrows, markers } = run({ x: 200, y: 300 });
  assert.equal(arrows.length, 0);
  assert.equal(markers.length, 1);
});

test('another group keeps its marker on stage and gets no arrow', () => {
  const { arrows, markers } = run({ x: 200, y: 650 }, false);
  assert.equal(arrows.length, 0);
  assert.equal(markers.length, 1);
});
