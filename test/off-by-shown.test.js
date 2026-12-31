// A line or pair that misses by just over its tolerance used to read "off by
// 1.0°" at the default ±1°, as if it fitted. The miss shown must be over the
// tolerance shown.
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

const joinList = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const seg = ([ax, ay, bx, by], deg) => ({ a: { x: ax, y: ay }, b: { x: bx, y: by }, ...(deg ? { deg } : {}) });
// Ten times the size and placed zoomed in: too long for the short-mark
// allowance (test/short-marks.test.js) to show.
const long = (c) => {
  const s = seg(c.map((v) => v * 10));
  s.a.px = s.b.px = 1;
  return s;
};

function lineItems(segs) {
  const state = { w: 10000, h: 10000, groups: [{ name: 'A', segments: segs }], reflections: [] };
  const fitGroup = lift(slice('function fitGroup(segs) {', '\n}\n'), 'fitGroup', { state, perspMod }).fitGroup;
  state.groupResults = [fitGroup(segs)];
  const code = `${slice('function betweenLines(g, r, live) {', '\n}\n')}
    const items = [];
    ${slice('  state.groups.forEach((g, gi) => {', '\n  });\n')}`;
  return { r: state.groupResults[0], items: lift(code, 'items', { state, joinList, groupBox: () => null, segBox: () => null }).items };
}

test('lines that miss by just over 1° do not read as off by 1.0°', () => {
  const { r, items } = lineItems([[55.6, 787.7, 95.4, 490.4], [61.2, 873.5, 109.1, 577.4], [705.9, 996.8, 677.4, 698.2]].map(long));
  assert.equal(r.status, 'bad');
  assert.deepEqual(r.bad, [0, 1]);
  assert.ok(r.bad.every((i) => r.errors[i] > 1 && r.errors[i] < 1.05), `errors ${r.errors}`);
  assert.equal(items[0].text, 'Lines A do not meet at one point: A1 (off by just over 1.0°) and A2 (off by just over 1.0°).');
});

test('a clear miss keeps its rounded figure', () => {
  const { r, items } = lineItems([[794.2, 768.8, 749.4, 472.2], [698.2, 579.4, 657.6, 282.1], [741.3, 791.1, 710.9, 492.6]].map(long));
  assert.deepEqual(r.bad, [1, 2]);
  assert.match(items[0].text, /A3 \(off by 1\.4°\)/);
  assert.match(items[0].text, /A2 \(off by just over 1\.0°\)/);
});

test('a reflection pair just over its ±2° reads as just over, a clear one as rounded', () => {
  const reflections = [[100, 100, 100, 400], [300, 100, 300, 400], [500, 100, 500, 400], [700, 100, 820, 400]].map((c) => seg(c, 2));
  const state = {
    w: 1000, h: 1000, reflections,
    reflResult: { status: 'bad', bad: [2, 3], errors: [0, 0, 2.03, 21.8], outliers: [], dead: [] },
  };
  const items = lift(`const items = []; ${slice('  const rr = state.reflResult;\n  if (rr) {', '\n  }\n')}`, 'items', { state, joinList, segBox: () => null }).items;
  assert.match(items[0].text, /^Reflections do not meet at one point: R3 \(off by just over 2\.0°\) and R4 \(off by 21\.8°\)\./);
});
