// Two accessibility details. The tolerance sliders say their unit
// (aria-valuetext "4 degrees", "1 degree"), kept in step with every value the
// code sets. On the compare page the chosen area's row carries
// aria-current="true", and style.css marks it visibly. The pieces are lifted
// from src/app.js and run against a small stand-in DOM, as in
// test/drag-guards.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Free names not in env become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

function el(tag = 'div') {
  const on = {};
  const e = {
    tag, children: [], dataset: {}, attrs: {}, style: {},
    isConnected: true, value: '', hidden: false, textContent: '',
    addEventListener: (t, f) => { (on[t] ||= []).push(f); },
    fire: (t) => { for (const f of on[t] || []) f({ type: t, detail: 1 }); },
    setAttribute(k, v) { e.attrs[k] = String(v); },
    append(...xs) { e.children.push(...xs); },
    set innerHTML(_) { e.children = []; },
  };
  return e;
}
const all = (e) => [e, ...e.children.flatMap((c) => (c && c.children ? all(c) : []))];

function sliderFor(which, deg) {
  const ids = {};
  const env = {
    drag: null,
    endSlide: null,
    document: { createElement: el },
    $: (id) => (ids[id] ||= el(id)),
    solverMod: { clampDeg: (v) => Number(v) },
    state: {
      mode: which === 'R' ? 'reflect' : 'shadow',
      constraints: [{ s: { x: 0, y: 0 }, o: { x: 9, y: 9 }, deg }],
      reflections: [{ a: { x: 0, y: 0 }, b: { x: 9, y: 9 }, deg }],
    },
    takeMarks: () => ({}),
    commit: () => null,
  };
  const api = lift([
    slice('function toleranceRow(', '\n}\n'),
    slice('function renderReflList() {', '\n}\n'),
    slice('function renderShadowList() {', '\n}\n'),
  ].join('\n'), 'renderReflList, renderShadowList', env);
  if (which === 'R') api.renderReflList(); else api.renderShadowList();
  const root = ids[which === 'R' ? 'reflList' : 'list'];
  return { env, range: all(root).find((e) => e.type === 'range') };
}

test('index.html has no range inputs of its own: the sliders are the two lists in app.js', () => {
  assert.doesNotMatch(html, /type="range"/);
  // Both lists make theirs with toleranceRow.
  assert.equal(src.match(/\.type = 'range'/g).length, 1);
  assert.equal(src.match(/toleranceRow\(list, id, k, '/g).length, 2);
});

for (const which of ['R', 'S']) {
  test(`${which} tolerance slider says its unit, singular at 1`, () => {
    assert.equal(sliderFor(which, 4).range.attrs['aria-valuetext'], '4 degrees');
    assert.equal(sliderFor(which, 1).range.attrs['aria-valuetext'], '1 degree');
    assert.equal(sliderFor(which, 0.5).range.attrs['aria-valuetext'], '0.5 degrees');
  });

  test(`${which} tolerance slider keeps the words in step on input`, () => {
    const { range } = sliderFor(which, 4);
    range.value = '7.5';
    range.fire('input');
    assert.equal(range.attrs['aria-valuetext'], '7.5 degrees');
    range.value = '1';
    range.fire('input');
    assert.equal(range.attrs['aria-valuetext'], '1 degree');
  });

  test(`${which} tolerance slider set back by code during a point drag keeps matching words`, () => {
    const { env, range } = sliderFor(which, 3);
    env.drag = { kind: 'point' };
    range.value = '9';
    range.fire('input');
    assert.equal(range.value, '3');
    assert.equal(range.attrs['aria-valuetext'], '3 degrees');
  });
}

test('every slider value app.js sets is followed by the words', () => {
  // Both lists make their sliders with toleranceRow.
  const body = slice('function toleranceRow(', '\n}\n');
  assert.match(body, /aria-valuetext/);
  for (const line of body.split('\n').filter((l) => /range\.value = /.test(l))) {
    assert.match(line, /show\(\)|range\.value = String\(k\.deg\);$/, line.trim());
  }
});

function compareArea(sel, areas = 3) {
  const rows = Array.from({ length: areas }, (_, i) => {
    const b = el('button');
    b.dataset.area = String(i);
    return b;
  });
  const seg = [el('button'), el('button')];
  seg[0].dataset.cmp = 'diff';
  seg[1].dataset.cmp = 'other';
  const state = {
    w: 100, h: 100,
    cmp: { show: 'other', sel, busy: false, result: { areas: rows.map(() => ({ x0: 0, y0: 0, x1: 0.1, y1: 0.1 })) } },
  };
  const env = {
    state,
    $: (id) => ({ querySelectorAll: () => (id === 'cmpAreas' ? rows : seg) }),
    labelCanvas: () => {}, zoomToBox: () => {}, draw: () => {},
  };
  const fn = new Function(...Object.keys(env), `${slice('function showCompareArea(', '\n}\n')}\nreturn showCompareArea;`)(...Object.values(env));
  return { rows, fn };
}

test('choosing a compare area marks its row current and clears the others', () => {
  const { rows, fn } = compareArea(-1);
  fn(1, false);
  assert.deepEqual(rows.map((b) => b.attrs['aria-current']), ['false', 'true', 'false']);
  fn(2, false);
  assert.deepEqual(rows.map((b) => b.attrs['aria-current']), ['false', 'false', 'true']);
});

test('renderCompare keeps the chosen row marked when it builds the list again', () => {
  const body = slice('function renderCompare() {', '\n}\n');
  assert.match(body, /b\.setAttribute\('aria-current', String\(i === c\.sel\)\)/);
});

test('the chosen row has a visible style, also in forced colours', () => {
  assert.match(css, /#cmpAreas \.row\[aria-current="true"\] \{ background: var\(--tint-fill\); box-shadow: inset 3px 0 0 var\(--tint\); \}/);
  const forced = css.slice(css.indexOf('@media (forced-colors: active) {'));
  assert.match(forced.slice(0, forced.indexOf('\n}\n')), /#cmpAreas \.row\[aria-current="true"\] \{ outline: 2px solid Highlight/);
});
