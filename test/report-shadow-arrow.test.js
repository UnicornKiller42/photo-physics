// The report's photo is drawn by the screen's own drawers (renderFigure in
// src/app.js). When the area the light can be in lies off the photo, the
// screen shows an arrow to it while shadows are being looked at. The report
// must show it whatever the screen was showing when it was saved, or the same
// marks give two different reports, one with no hint of where the light is.
// drawShadows is lifted from src/app.js and run with stubs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shadowArrowText } from '../src/plain.js';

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

const cast = (sx, sy, ox, oy) => ({ s: { x: sx, y: sy }, o: { x: ox, y: oy }, deg: 3 });
// Far above the photo: off the figure.
const AREA = [{ x: 400, y: -9000 }, { x: 600, y: -9000 }, { x: 500, y: -8000 }];

function draw({ mode, report }) {
  const arrows = [];
  const env = {
    state: {
      w: 1000, h: 800, mode, selected: null,
      constraints: [cast(100, 700, 120, 600), cast(500, 700, 500, 600), cast(900, 700, 880, 600)],
      shadowResult: { consistent: true, front: AREA, frontAll: [AREA], behind: [], behindAll: [], conflict: null, outliers: [], dead: [] },
    },
    rectOverride: report ? { width: 520, height: 416, left: 0, top: 0 } : null,
    ctx: new Proxy({ globalAlpha: 1 }, { get: (t, k) => (k in t ? t[k] : () => {}) }),
    COLORS: {},
    shadowArrowText,
    clipToView: (p) => p || [],
    wedgePolygon: () => [],
    toScreen: (p) => p,
    nearestToAll: (pieces) => pieces[0][0],
    offscreenArrow: (target, text) => arrows.push({ target, text }),
  };
  const { drawShadows } = lift(slice('function drawShadows() {', '\n}\n'), 'drawShadows', env);
  drawShadows();
  return arrows;
}

test('the report figure points to a light area off the photo, whatever the screen shows', () => {
  for (const mode of ['shadow', 'lines', 'reflect', 'grain']) {
    const a = draw({ mode, report: true });
    assert.equal(a.length, 1, `saved while in ${mode} mode`);
    assert.equal(a[0].text, 'light is this way');
  }
});

test('on screen the arrow still waits until shadows are being looked at', () => {
  assert.equal(draw({ mode: 'shadow', report: false }).length, 1);
  assert.equal(draw({ mode: 'lines', report: false }).length, 0);
});
