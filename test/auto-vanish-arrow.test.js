// A detected vanishing point under the phone's sheet, a bar or off the stage
// used to get no hint at all: drawAuto only checked the stage. Now the group
// picked in the list gets an off-screen arrow, as the active drawn group does
// in drawLines (see vanish-under-sheet.test.js). drawAuto is lifted from
// app.js with stand-ins.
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

const CODE = slice('\nfunction drawAuto() {', '\n}\n');

const STAGE = { width: 400, height: 800 };
// A phone: top bar of 60px, sheet covering the bottom 300px.
const VISIBLE = { x: 0, y: 60, w: 400, h: 440 };

function ctxStub() {
  const c = { lineDashOffset: 0, globalAlpha: 1 };
  for (const k of ['moveTo', 'lineTo', 'stroke', 'beginPath', 'arc', 'fillText', 'setLineDash']) c[k] = () => {};
  c.measureText = () => ({ width: 50 });
  return c;
}

// One detected group whose lines meet at `vp`; returns what drawAuto did.
function run(vp, selected = true) {
  const segs = [
    { a: { x: vp.x - 150, y: vp.y - 400 }, b: { x: vp.x - 75, y: vp.y - 200 }, length: 220 },
    { a: { x: vp.x + 150, y: vp.y - 400 }, b: { x: vp.x + 75, y: vp.y - 200 }, length: 220 },
  ];
  const arrows = [];
  const markers = [];
  const env = {
    ctx: ctxStub(), COLORS: { horizon: '#fff', bad: '#f00' },
    state: {
      w: STAGE.width, h: STAGE.height, groups: [], horizonResult: null, autoStrict: null,
      selected: selected ? { kind: 'auto', g: 0 } : null,
      auto: {
        horizon: { detail: 'too-close', line: null },
        groups: [{ name: 'D1', color: '#0af', segments: segs, vp: { ...vp, infinite: false } }],
      },
    },
    stageRect: () => STAGE, visibleRect: () => VISIBLE, toScreen: (p) => ({ ...p }),
    offscreenArrow: (target, text, color) => arrows.push({ target, text, color }),
    markAt: (q) => markers.push(q),
  };
  lift(CODE, 'drawAuto', env).drawAuto();
  return { arrows, markers };
}

test('the picked detected point under the phone sheet gets an arrow', () => {
  const { arrows, markers } = run({ x: 200, y: 650 });
  assert.equal(arrows.length, 1);
  assert.equal(arrows[0].text, 'detected vanishing point D1');
  assert.equal(arrows[0].color, '#0af');
  assert.equal(markers.length, 0, 'no hidden marker under the sheet');
});

test('the picked detected point off the stage gets an arrow', () => {
  const { arrows, markers } = run({ x: 900, y: 300 });
  assert.equal(arrows.length, 1);
  assert.equal(markers.length, 0);
});

test('the picked detected point in view gets its marker and no arrow', () => {
  const { arrows, markers } = run({ x: 200, y: 300 });
  assert.equal(arrows.length, 0);
  assert.equal(markers.length, 1);
});

test('a detected group nobody picked keeps its marker on stage and gets no arrow', () => {
  const under = run({ x: 200, y: 650 }, false);
  assert.equal(under.arrows.length, 0);
  assert.equal(under.markers.length, 1);
  const off = run({ x: 900, y: 300 }, false);
  assert.equal(off.arrows.length, 0);
  assert.equal(off.markers.length, 0);
});

test('its arrow is worded apart from a drawn group\'s', () => {
  assert.ok(src.includes('`vanishing point ${g.name}`'), 'drawLines still says vanishing point');
  assert.ok(CODE.includes('`detected vanishing point ${g.name}`'));
});
