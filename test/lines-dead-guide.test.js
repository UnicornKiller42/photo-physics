// A line whose two ends sit on one spot (an end dragged onto the other) has
// no direction, so the check leaves it out and the card says it doesn't
// count. The dashed guide towards the vanishing point must leave it out too:
// drawn from that spot to the point, it looks like a line that was tested
// and fits. Reflection pairs already skip such marks; this checks the Lines
// groups do the same. drawLines is lifted from app.js as in
// reflect-app-clip.test.js.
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

const CLIP = `${slice('const CLIP_MARGIN', ';\n')}\n${slice('function clipSegment(', '\n}\n')}\n${slice('function clippedLine(', '\n}\n')}`;

// Keeps the start of every dashed path (the guides); solid marks are ignored.
function recorder() {
  const c = { starts: [], dashed: false, lineDashOffset: 0, globalAlpha: 1 };
  Object.assign(c, {
    moveTo: (x, y) => { if (c.dashed) c.starts.push({ x, y }); },
    setLineDash: (d) => { c.dashed = d.length > 0; },
    measureText: () => ({ width: 50 }),
    lineTo() {}, stroke() {}, beginPath() {}, arc() {}, fillText() {},
  });
  return c;
}

const VIEW = { width: 1200, height: 900 };

function guides(segments) {
  const w = 1200, h = 900;
  // Same as fitGroup in app.js: the analysis, plus the marks on one spot.
  const r = perspMod.analyzeGroup(segments, w, h);
  r.dead = segments.map((sg, i) => (Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) > 1e-9 ? -1 : i)).filter((i) => i >= 0);
  const ctx = recorder();
  const state = {
    w, h, mode: 'lines', activeGroup: 0, selected: null, horizonResult: null,
    groups: [{ name: 'A', color: '#0af', segments }], groupResults: [r],
  };
  const env = {
    ctx, state, perspMod, COLORS: { horizon: '#fff', bad: '#f00' }, MONO: '12px mono', tagBounds: null,
    stageRect: () => VIEW, visibleRect: () => ({ x: 0, y: 0, w: VIEW.width, h: VIEW.height }), toScreen: (p) => ({ ...p }),
  };
  lift(`${CLIP}\n${slice('function drawLines() {', '\n}\n')}`, 'drawLines', env).drawLines();
  return { r, starts: ctx.starts };
}

test('a line with both ends on one spot gets no guide to the vanishing point', () => {
  const spot = { x: 300, y: 700 };
  // Two edges meeting above the photo, and A3 collapsed onto one point.
  const segs = [
    { a: { x: 400, y: 800 }, b: { x: 500, y: 400 }, deg: 1 },
    { a: { x: 800, y: 800 }, b: { x: 700, y: 400 }, deg: 1 },
    { a: spot, b: { ...spot }, deg: 1 },
  ];
  const { r, starts } = guides(segs);
  assert.deepEqual(r.dead, [2]);
  assert.ok(r.vp && !r.vp.infinite, 'the two live lines give a point');
  const fromSpot = starts.filter((p) => Math.hypot(p.x - spot.x, p.y - spot.y) < 1e-6);
  assert.equal(fromSpot.length, 0, 'no dashed guide starts at the collapsed line');
  assert.equal(starts.length, 2, 'one guide for each live line');
});

test('live lines keep their guides, at infinity too', () => {
  // Three upright edges: parallel in the photo, so the point is at infinity.
  const segs = [300, 600, 900].map((x) => ({ a: { x, y: 200 }, b: { x, y: 700 }, deg: 1 }));
  const { r, starts } = guides(segs);
  assert.equal(r.dead.length, 0);
  assert.ok(r.vp.infinite);
  assert.equal(starts.length, 3);
});
