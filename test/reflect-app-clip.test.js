// The horizon and the guides to a far vanishing point reach some 10^4 photo
// widths past the photo. Zoomed in, stroking them dashed in full would lay
// millions of dashes a frame, so the drawing code cuts them to the view
// first. The app.js pieces are lifted from its source and drawn into a
// recording stand-in for the canvas, as in coincident-counts.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as perspMod from '../src/perspective.js';

const { analyzeHorizon, horizonSegment } = perspMod;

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

// A canvas stand-in that keeps every path point and counts strokes.
function recorder() {
  const c = { pts: [], strokes: 0, lineDashOffset: 0, globalAlpha: 1, dashed: false };
  Object.assign(c, {
    // Only dashed lines are kept: the marks themselves are short and solid.
    moveTo: (x, y) => { if (c.dashed) c.pts.push({ x, y }); },
    lineTo: (x, y) => { if (c.dashed) c.pts.push({ x, y }); },
    stroke: () => { if (c.dashed) c.strokes++; },
    setLineDash: (d) => { c.dashed = d.length > 0; },
    measureText: () => ({ width: 50 }),
    beginPath() {}, arc() {}, fillText() {},
  });
  return c;
}

const VIEW = { width: 800, height: 600 };

test('clipSegment keeps the part of a segment inside the box', () => {
  const { clipSegment } = lift(CLIP, 'clipSegment', {});
  // Across the box: cut at both edges, and t0 says where it starts.
  const [p, q, t0] = clipSegment({ x: -100, y: 50 }, { x: 300, y: 50 }, 0, 0, 200, 100);
  assert.deepEqual([p, q], [{ x: 0, y: 50 }, { x: 200, y: 50 }]);
  assert.equal(t0, 0.25);
  // Inside: unchanged.
  assert.deepEqual(clipSegment({ x: 10, y: 10 }, { x: 20, y: 30 }, 0, 0, 200, 100).slice(0, 2), [{ x: 10, y: 10 }, { x: 20, y: 30 }]);
  // Beside the box, or parallel to an edge outside it: nothing.
  assert.equal(clipSegment({ x: -10, y: -10 }, { x: -10, y: 500 }, 0, 0, 200, 100), null);
  assert.equal(clipSegment({ x: 300, y: -50 }, { x: 500, y: 50 }, 0, 0, 200, 100), null);
  // A diagonal far longer than the box, as a horizon is.
  const [a, b] = clipSegment({ x: -1e9, y: -1e9 }, { x: 1e9, y: 1e9 }, 0, 0, 200, 100);
  assert.ok(Math.abs(a.x) < 1e-6 && Math.abs(a.y) < 1e-6);
  assert.ok(Math.abs(b.x - 100) < 1e-6 && Math.abs(b.y - 100) < 1e-6);
  // Not a number: nothing, rather than NaN points.
  assert.equal(clipSegment({ x: NaN, y: 0 }, { x: 1, y: 1 }, 0, 0, 200, 100), null);
});

test('clippedLine keeps the dashes in step with the whole line', () => {
  const ctx = recorder();
  const { clippedLine } = lift(CLIP, 'clippedLine', { ctx, stageRect: () => VIEW });
  // Starts 1000 px left of the view's margin: the dash pattern (16 px) is
  // offset by 1000 mod 16 = 8 there, as if drawn from the start.
  const vis = clippedLine({ x: -1016, y: 300 }, { x: 5000, y: 300 }, 16);
  assert.deepEqual(vis.slice(0, 2), [{ x: -16, y: 300 }, { x: 816, y: 300 }]);
  assert.equal(ctx.lineDashOffset, 8);
  assert.equal(clippedLine({ x: -50, y: -50 }, { x: -40, y: -40 }, 16), null);
});

// drawLines with one horizon and no groups, at a given zoom.
function drawHorizon(drawLine, scale) {
  const ctx = recorder();
  const w = 4000, h = 3000;
  // Zoomed in on the middle of the photo.
  const tx = VIEW.width / 2 - (w / 2) * scale, ty = VIEW.height / 2 - (h / 2) * scale;
  const state = {
    w, h, mode: 'lines', groups: [], groupResults: [], selected: null,
    horizonResult: { status: 'need-more', outliers: [], drawLine },
  };
  const env = {
    ctx, state, perspMod, COLORS: { horizon: '#fff', bad: '#f00' }, MONO: '12px mono', tagBounds: null,
    stageRect: () => VIEW, toScreen: (p) => ({ x: p.x * scale + tx, y: p.y * scale + ty }),
  };
  lift(`${CLIP}\n${slice('function drawLines() {', '\n}\n')}`, 'drawLines', env).drawLines();
  return ctx;
}

test('the horizon is cut to the view before it is stroked, even zoomed far in', () => {
  // A tilted horizon through the middle of the photo.
  const hr = analyzeHorizon([[1.5, 0.1, 1], [-1.5, -0.1, 1]], 4000, 3000);
  assert.ok(hr.line);
  const full = horizonSegment(hr.line, 4000, 3000);
  const span = Math.hypot(full[1].x - full[0].x, full[1].y - full[0].y);
  for (const scale of [1, 40]) {
    const ctx = drawHorizon(hr.line, scale);
    assert.equal(ctx.strokes, 1, `one stroke at ${scale}×`);
    assert.equal(ctx.pts.length, 2);
    for (const p of ctx.pts) {
      assert.ok(p.x >= -16.001 && p.x <= VIEW.width + 16.001 && p.y >= -16.001 && p.y <= VIEW.height + 16.001, `inside the view at ${scale}×: ${p.x}, ${p.y}`);
    }
    // At most the view's diagonal plus margins, where unclipped it would be
    // the whole 10^4-long line at this zoom.
    const len = Math.hypot(ctx.pts[1].x - ctx.pts[0].x, ctx.pts[1].y - ctx.pts[0].y);
    assert.ok(len < 1100 && span * scale > 1e6, `${len} px drawn of ${span * scale}`);
  }
});

test('no horizon is drawn when the groups fix none', () => {
  const close = analyzeHorizon([[1.5, 0.1, 1], [1.5004, 0.1003, 1]], 4000, 3000);
  assert.equal(close.line, null);
  const ctx = drawHorizon(close.line, 1);
  assert.equal(ctx.strokes, 0);
  assert.equal(ctx.pts.length, 0);
});

test('guides to a vanishing point at infinity are cut to the view too', () => {
  const ctx = recorder();
  const scale = 40, w = 4000, h = 3000;
  const tx = VIEW.width / 2 - (w / 2) * scale, ty = VIEW.height / 2 - (h / 2) * scale;
  const seg = (x) => ({ a: { x, y: 1000 }, b: { x, y: 2000 } });
  const state = {
    w, h, selected: null, reflections: [seg(1990), seg(2000), seg(2010)],
    reflResult: { status: 'ok', bad: [], vp: { infinite: true, dx: 0, dy: 1 } },
  };
  const env = { ctx, state, stageRect: () => VIEW, toScreen: (p) => ({ x: p.x * scale + tx, y: p.y * scale + ty }), COLORS: {} };
  lift(`${CLIP}\n${slice('function drawReflections() {', '\n}\n')}`, 'drawReflections', env).drawReflections();
  assert.ok(ctx.pts.length > 0);
  for (const p of ctx.pts) assert.ok(p.y >= -16.001 && p.y <= VIEW.height + 16.001, `guide point inside the view: ${p.y}`);
  // Without the cut each guide would run 50 photo widths, 8×10^6 px here.
});
