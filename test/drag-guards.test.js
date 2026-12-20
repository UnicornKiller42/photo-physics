// While a point is dragged, nothing else saves an undo step: the drag's own
// step holds the marks as they were before it. A tolerance slider ignores
// input during the drag, and a slide already under way closes its step when
// the drag starts. New group, the On ground ticks and removing a detected
// group do nothing. The pieces are lifted from src/app.js and run against a
// small stand-in DOM, as in test/caps-speed.test.js.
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

// Free names not in env become no-op functions, as in caps-speed.test.js.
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
    tag, children: [], dataset: {}, attrs: {}, style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} },
    isConnected: true, value: '', checked: false, hidden: false, textContent: '',
    addEventListener: (t, f) => { (on[t] ||= []).push(f); },
    fire: (t) => { for (const f of on[t] || []) f({ type: t, detail: 1 }); },
    setAttribute(k, v) { e.attrs[k] = v; },
    append(...xs) { e.children.push(...xs); },
    querySelector: () => null,
    focus() {},
    set innerHTML(_) { for (const c of e.children) c.isConnected = false; e.children = []; },
  };
  return e;
}
// Every element in the tree, depth first.
const all = (e) => [e, ...e.children.flatMap((c) => (c && c.children ? all(c) : []))];
const find = (root, pred) => all(root).find(pred);

function makeEnv() {
  const ids = {};
  const env = {
    drag: null,
    endSlide: null,
    commits: [],
    said: [],
    added: 0,
    document: { createElement: el, createTextNode: (t) => ({ t }) },
    $: (id) => (ids[id] ||= el(id)),
    ids,
    solverMod: { clampDeg: (v) => Number(v) },
    state: {
      mode: 'reflect', selected: null, activeGroup: 0, pending: null,
      constraints: [{ s: { x: 0, y: 0 }, o: { x: 9, y: 9 }, deg: 5 }],
      reflections: [{ a: { x: 0, y: 0 }, b: { x: 9, y: 9 }, deg: 4 }],
      groups: [{ name: 'A', color: '#f00', flat: false, segments: [] }],
      auto: { groups: [{ name: 'Z', color: '#888', flat: false, vertical: false, segments: [] }], segCount: 1 },
    },
    takeMarks: () => structuredClone({
      c: env.state.constraints, r: env.state.reflections, g: env.state.groups,
      auto: env.state.auto.groups.filter((g) => g.flat).map((g) => g.name),
    }),
    commit: (before, label) => { if (before) env.commits.push({ before, label }); return before ? {} : null; },
    sayMarkChange: () => env.said.push('said'),
    listFocus: () => () => {},
    addGroup: () => { env.added++; env.state.activeGroup = env.state.groups.push({ name: 'B', color: '#0f0', flat: false, segments: [] }) - 1; },
  };
  return env;
}

const LISTS = [
  slice('function toleranceRow(', '\n}\n'),
  slice('function renderReflList() {', '\n}\n'),
  slice('function renderShadowList() {', '\n}\n'),
  slice('function groupRow(', '\n}\n'),
  slice('function groundBox(g) {', '\n}\n'),
  slice('function renderGroupList() {', '\n}\n'),
  slice('function renderAutoGroups() {', '\n}\n'),
  slice('function deleteButton(aria, onClick) {', '\n}\n'),
].join('\n');

function lists(env) {
  return lift(LISTS, 'renderReflList, renderShadowList, renderGroupList, renderAutoGroups', env);
}

function slider(env, which) {
  const api = lists(env);
  if (which === 'R') { api.renderReflList(); return find(env.ids.reflList, (e) => e.type === 'range'); }
  api.renderShadowList();
  return find(env.ids.list, (e) => e.type === 'range');
}
const markOf = (env, which) => (which === 'R' ? env.state.reflections[0] : env.state.constraints[0]);

// ---------- the tolerance sliders ----------

for (const which of ['R', 'S']) {
  test(`${which} slider: a slide on its own is one step, as before`, () => {
    const env = makeEnv();
    const r = slider(env, which);
    r.value = '7'; r.fire('input');
    r.value = '8'; r.fire('input');
    assert.equal(markOf(env, which).deg, 8);
    r.fire('change');
    assert.equal(env.commits.length, 1);
    assert.equal(env.commits[0].label, `${which}1 tolerance`);
    const was = which === 'R' ? env.commits[0].before.r[0].deg : env.commits[0].before.c[0].deg;
    assert.equal(was, which === 'R' ? 4 : 5, 'the step holds the tolerance before the slide');
    assert.equal(env.endSlide, null, 'nothing is left to close');
    assert.equal(env.said.length, 1);
  });

  test(`${which} slider: during a point drag, input changes nothing and the release saves nothing`, () => {
    const env = makeEnv();
    const r = slider(env, which);
    const deg = markOf(env, which).deg;
    env.drag = { kind: 'point' };
    r.value = '12'; r.fire('input');
    assert.equal(markOf(env, which).deg, deg, 'the tolerance stays');
    assert.equal(r.value, String(deg), 'the thumb goes back');
    assert.equal(env.endSlide, null);
    r.fire('change');
    assert.equal(env.commits.length, 0);
    assert.equal(env.said.length, 0, 'the drop says the change, not the slider');
  });

  test(`${which} slider: a slide under way when a drag starts is closed as its own step`, () => {
    const env = makeEnv();
    const r = slider(env, which);
    r.value = '9'; r.fire('input');
    assert.equal(typeof env.endSlide, 'function');
    // What the pointerdown on a point does before it takes the drag's marks.
    env.endSlide?.();
    env.drag = { kind: 'point' };
    assert.equal(env.commits.length, 1);
    assert.equal(env.commits[0].label, `${which}1 tolerance`);
    assert.equal(env.endSlide, null);
    // The slider is still held: more input is ignored, and its release
    // (before or after the drop) saves no second step.
    r.value = '11'; r.fire('input');
    assert.equal(markOf(env, which).deg, 9);
    r.fire('change');
    env.drag = null;
    r.fire('change');
    assert.equal(env.commits.length, 1);
  });

  test(`${which} slider: a slider the list rebuilt saves nothing when a drag starts`, () => {
    const env = makeEnv();
    const r = slider(env, which);
    r.value = '9'; r.fire('input');
    r.isConnected = false;
    env.endSlide();
    assert.equal(env.commits.length, 0);
    assert.equal(env.endSlide, null);
  });
}

test('a point drag starts by closing a held slide, before it takes its marks', () => {
  const body = slice("canvas.addEventListener('pointerdown', (e) => {", '\n});\n');
  const at = body.indexOf("drag = { kind: 'point'");
  assert.ok(at > 0);
  assert.match(body.slice(0, at), /endSlide\?\.\(\);\s*$/);
  assert.match(body.slice(at), /^drag = \{[^\n]*before: takeMarks\(\) \};/);
});

// ---------- buttons and ticks ----------

test('New group does nothing during a point drag', () => {
  const env = makeEnv();
  lift(slice("$('newGroup').addEventListener('click', (e) => {", '\n});\n'), '', env);
  const btn = env.ids.newGroup;
  env.drag = { kind: 'point' };
  btn.fire('click');
  assert.equal(env.added, 0);
  assert.equal(env.commits.length, 0);
  env.drag = { kind: 'pan' };
  btn.fire('click');
  assert.equal(env.added, 1);
  assert.equal(env.commits.length, 1);
  assert.equal(env.commits[0].label, 'group B added');
});

test("a group's On ground tick is put back during a point drag", () => {
  const env = makeEnv();
  env.state.mode = 'lines';
  lists(env).renderGroupList();
  const cb = find(env.ids.groups, (e) => e.type === 'checkbox');
  env.drag = { kind: 'point' };
  cb.checked = true; cb.fire('change');
  assert.equal(env.state.groups[0].flat, false);
  assert.equal(cb.checked, false);
  assert.equal(env.commits.length, 0);
  env.drag = null;
  cb.checked = true; cb.fire('change');
  assert.equal(env.state.groups[0].flat, true);
  assert.equal(env.commits.length, 1);
});

test("a detected group's On ground tick is put back during a point drag", () => {
  const env = makeEnv();
  lists(env).renderAutoGroups();
  const cb = find(env.ids.autoGroups, (e) => e.type === 'checkbox');
  env.drag = { kind: 'point' };
  cb.checked = true; cb.fire('change');
  assert.equal(env.state.auto.groups[0].flat, false);
  assert.equal(cb.checked, false);
  assert.equal(env.commits.length, 0);
  env.drag = null;
  cb.checked = true; cb.fire('change');
  assert.equal(env.state.auto.groups[0].flat, true);
  assert.equal(env.commits.length, 1);
});

test('removing a detected group does nothing during a point drag', () => {
  const env = makeEnv();
  lists(env).renderAutoGroups();
  const del = find(env.ids.autoGroups, (e) => e.className === 'del');
  env.drag = { kind: 'point' };
  del.fire('click');
  assert.equal(env.state.auto.groups.length, 1);
  assert.equal(env.commits.length, 0);
  env.drag = null;
  del.fire('click');
  assert.equal(env.state.auto.groups.length, 0);
  assert.equal(env.commits.length, 1);
});

test('the other removes, Clear all and Undo already refuse during a point drag', () => {
  for (const head of ['function removeSelected(', 'function removeGroup(', 'function clearMarks(', 'function stepHistory(']) {
    const body = slice(head, '\n}\n');
    assert.match(body, /drag\?\.kind === 'point'\)? return/, head);
  }
  // A group's line × goes through removeSelected.
  assert.match(slice('function removeLine(gi) {', '\n}\n'), /removeSelected\(s\)/);
});

test('an analysis loaded during a point drag cancels the drag before it saves the step', () => {
  const body = slice('async function loadAnalysisFile(file) {', '\n}\n');
  const cancel = body.indexOf('cancelPointDrag();');
  const before = body.indexOf('const before = takeMarks();');
  assert.ok(cancel > 0 && cancel < before);
});
