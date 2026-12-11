// Phone framing, part two: mark labels that stay clear of the button column
// and the top, room for the marking hint, and "Show on photo" lowering a
// sheet raised to full. The app.js pieces are lifted from its source and run
// against stand-ins.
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

function makeTag(bounds) {
  const code = slice('let tagBounds = null;', '\n}\n');
  const drawn = [];
  const ctx = {
    globalAlpha: 1,
    measureText: (t) => ({ width: t.length * 8.5 }),
    beginPath() {},
    roundRect: (x, y, w, h) => drawn.push({ x, y, w, h }),
    fill() {},
    fillText() {},
  };
  const tag = new Function('ctx', 'MONO', 'bounds', `${code}; tagBounds = bounds; return tag;`)(ctx, '', bounds);
  return (p) => { drawn.length = 0; tag(p, 'S3', '#fff'); return drawn[0]; };
}

test('a label that would go under the zoom column moves to the left of its point', () => {
  // 375 wide, the column takes the right 56 px.
  const tag = makeTag({ x: 0, y: 52, w: 319, h: 400 });
  // In the open: to the right, above the point.
  assert.deepEqual(tag({ x: 150, y: 200 }), { x: 159, y: 180, w: 25, h: 15 });
  // Near the column: to the left.
  const b = tag({ x: 300, y: 200 });
  assert.equal(b.x, 300 - 9 - 25);
  assert.ok(b.x + b.w <= 319);
  // Too close to the left edge for that: stays on the right.
  assert.equal(makeTag({ x: 0, y: 0, w: 30, h: 400 })({ x: 10, y: 200 }).x, 19);
});

test('a label that would go under the top bar or the hint pill moves below its point', () => {
  const tag = makeTag({ x: 0, y: 110, w: 319, h: 400 });
  assert.equal(tag({ x: 150, y: 120 }).y, 126);
  assert.equal(tag({ x: 150, y: 200 }).y, 180);
  // Without bounds (before the first draw) nothing moves.
  assert.deepEqual(makeTag(null)({ x: 300, y: 10 }), { x: 309, y: -10, w: 25, h: 15 });
  assert.match(slice('function draw() {', '\n}\n'), /tagBounds = visibleRect\(\);/);
});

test('while marking on a phone the framing starts below the hint pill', () => {
  const code = slice('function hintReach(r) {', '\n}\n');
  const pill = { hidden: false, getBoundingClientRect: () => ({ height: 40, bottom: 110 }) };
  const ui = { mark: true };
  const hintReach = new Function('$', 'ui', `${code}; return hintReach;`)(() => pill, ui);
  assert.equal(hintReach({ top: 0 }), 114);
  assert.equal(hintReach({ top: 10 }), 104);
  pill.hidden = true;
  assert.equal(hintReach({ top: 0 }), 0);
  // Messages outside marking fade on their own and are not reserved.
  pill.hidden = false;
  ui.mark = false;
  assert.equal(hintReach({ top: 0 }), 0);
  const vr = slice('function visibleRect(', '\n}\n');
  assert.match(vr, /const top = Math\.max\(\$\('topbar'\)\.offsetHeight, sheet\?\.enabled \? hintReach\(r\) : 0\);/);
  // The fitted view follows the pill as it comes and goes.
  const sh = slice('function setHint(text, said = \'\') {', '\n}\n');
  assert.equal(sh.match(/refitForHint\(was\)/g).length, 2);
  assert.match(slice('function refitForHint(', '\n}\n'), /autoFit && state\.img\) fitView\(true\)/);
});

test('"Show on photo" brings a sheet raised to full down to half', () => {
  const code = slice('function tourGo(', '\n}\n');
  assert.match(code, /if \(sheet\?\.enabled && sheet\.detent === 'full'\) sheet\.to\('half', \{ animate \}\);/);
  // Before the view is framed, so the framing uses the space the sheet leaves.
  assert.ok(code.indexOf("sheet.to('half'") < code.indexOf('zoomToBox(st.box'));
});
