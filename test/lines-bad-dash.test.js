// A line that misses its group's vanishing point is drawn red, and dashed as
// well, as a shadow or reflection pair that disagrees is, so a misfit on the
// photo does not rest on colour alone. Lines that fit stay solid, and a
// dotted group's lines stay dotted. drawLines is lifted from app.js as in
// lines-dead-guide.test.js.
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

function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const CLIP = `${slice('const CLIP_MARGIN', ';\n')}\n${slice('function clipSegment(', '\n}\n')}\n${slice('function clippedLine(', '\n}\n')}`;
const BAD = '#f00';

// Each stroke with its colour and the dash in force.
function recorder() {
  const c = { strokes: [], dash: [], lineDashOffset: 0, globalAlpha: 1, lineCap: 'butt' };
  Object.assign(c, {
    setLineDash: (d) => { c.dash = d; },
    stroke: () => { c.strokes.push({ color: c.strokeStyle, dash: c.dash.slice(), width: c.lineWidth }); },
    measureText: () => ({ width: 50 }),
    moveTo() {}, lineTo() {}, beginPath() {}, arc() {}, fillText() {},
  });
  return c;
}

// One group of three lines, the third flagged; no vanishing point, so only
// the lines themselves are stroked.
function draw(dots) {
  const ctx = recorder();
  const segments = [0, 1, 2].map((i) => ({ a: { x: 100 * i, y: 0 }, b: { x: 100 * i + 50, y: 300 }, deg: 1 }));
  const state = {
    w: 1000, h: 800, mode: 'lines', activeGroup: 0, selected: null, horizonResult: null,
    groups: [{ name: 'A', color: '#0af', dots, segments }], groupResults: [{ bad: [2], vp: null }],
  };
  const env = {
    ctx, state, COLORS: { horizon: '#fff', bad: BAD }, GROUP_DOTS: [0, 5], MONO: '12px mono', tagBounds: null,
    stageRect: () => ({ width: 1200, height: 900 }), visibleRect: () => ({ x: 0, y: 0, w: 1200, h: 900 }), toScreen: (p) => ({ ...p }),
  };
  lift(`${CLIP}\n${slice('function drawLines() {', '\n}\n')}`, 'drawLines', env).drawLines();
  return { strokes: ctx.strokes, ctx };
}

test('a line that misses is dashed as well as red; lines that fit stay solid', () => {
  const { strokes, ctx } = draw(false);
  assert.equal(strokes.length, 3);
  assert.deepEqual(strokes.slice(0, 2).map((s) => s.dash), [[], []]);
  assert.equal(strokes[2].color, BAD);
  assert.ok(strokes[2].dash.length > 0, 'the misfit is dashed');
  assert.deepEqual(ctx.dash, [], 'the dash is cleared after');
});

test('in a dotted group the fitting lines keep their dots and the misfit is dashed', () => {
  const { strokes, ctx } = draw(true);
  assert.deepEqual(strokes.slice(0, 2).map((s) => s.dash), [[0, 5], [0, 5]]);
  assert.ok(strokes[2].dash.length > 0 && strokes[2].dash[0] > 0, 'dashes, not the dots');
  assert.deepEqual(ctx.dash, []);
  assert.equal(ctx.lineCap, 'butt');
});
