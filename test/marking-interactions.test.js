// Marking by mouse, touch and keyboard: Cmd+Z behind the examples, Esc in
// the middle of a point drag, the selection when the check changes, removing
// a group, and focus after the group rows are rebuilt. src/app.js runs
// against the page, so these pieces are lifted from its source and run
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

// Free names not in env become no-op functions, as in keyboard-focus.test.js.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

const seg = (x) => ({ a: { x, y: 0 }, b: { x, y: 10 } });

// ---------- the window's keys ----------

function keysKit() {
  const listeners = {};
  const els = { gallery: { hidden: true } };
  const env = {
    window: { addEventListener: (t, f) => { listeners[t] = f; } },
    document: { body: {} },
    $: (id) => els[id] || { hidden: true, contains: () => false },
    canvas: {},
    HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, HTMLButtonElement: class {},
    keysDialog: { open: false },
    said: [], log: [],
    announce: (t) => env.said.push(t),
    tourStep: -1,
    drag: null,
    state: { pending: null, img: {}, mode: 'shadow', selected: null },
    ui: { view: 'mark', mark: true },
    stageRect: () => ({ width: 100, height: 100 }),
    stepHistory: (dir) => { env.log.push(`history ${dir}`); return true; },
    goHome: () => env.log.push('home'),
    cancelPointDrag: () => { env.log.push('cancel drag'); env.drag = null; return true; },
  };
  lift(slice("window.addEventListener('keydown'", '\n});\n'), '', env);
  const press = (key, extra = {}) => {
    const e = { key, target: env.document.body, defaultPrevented: false, preventDefault() { e.prevented = true; }, ...extra };
    listeners.keydown(e);
    return e;
  };
  return { env, els, press };
}

test('Cmd+Z and Ctrl+Y leave the marks alone while the examples are open', () => {
  const k = keysKit();
  k.press('z', { metaKey: true });
  assert.deepEqual(k.env.log, ['history -1'], 'with the examples closed, Cmd+Z undoes');
  k.els.gallery.hidden = false;
  const e = k.press('z', { metaKey: true });
  k.press('y', { ctrlKey: true });
  k.press('Z', { metaKey: true, shiftKey: true });
  assert.deepEqual(k.env.log, ['history -1'], 'behind the open examples nothing is undone or redone');
  assert.notEqual(e.prevented, true);
});

test('Esc during a point drag cancels the drag and stays on the marking page', () => {
  const k = keysKit();
  k.env.drag = { kind: 'point' };
  k.press('Escape');
  assert.deepEqual(k.env.log, ['cancel drag'], 'no going back mid-drag');
  k.press('Escape');
  assert.deepEqual(k.env.log, ['cancel drag', 'home'], 'the next Esc goes back as usual');
});

// ---------- cancelling a point drag ----------

function dragKit() {
  const state = {
    img: {}, mode: 'lines', pending: null, selected: null, activeGroup: 0,
    constraints: [], reflections: [],
    groups: [{ name: 'A', segments: [seg(10)] }, { name: 'B', segments: [seg(50)] }],
  };
  const env = {
    state, said: [], commits: [], analyses: 0, hints: 0,
    drag: null, loupe: null, holdTimer: 0,
    pointers: new Map(),
    canvas: { classList: { remove() {} } },
    announce: (t) => env.said.push(t),
    analyze: () => { env.analyses++; },
    commit: (b, l) => env.commits.push(l),
    setLinesHint: () => { env.hints++; },
    pointRef: (hit) => state.groups[hit.g].segments[hit.i],
  };
  const code = [
    slice('function cancelPointDrag(d = drag) {', '\n}\n'),
    slice('function markId(sel) {', '\n}\n'),
    slice('function endPointer(e) {', '\n}\n'),
  ].join('\n');
  return { env, state, api: lift(code, 'cancelPointDrag, endPointer', env) };
}

test('a cancelled drag puts the point and the active group back, saves no step and says so', () => {
  const { env, state, api } = dragKit();
  // B1's top end grabbed and dragged; the drag took group B.
  const hit = { kind: 'line', g: 1, i: 0, which: 'a' };
  env.drag = { kind: 'point', id: 7, hit, moved: true, took: true, from: { x: 50, y: 0 }, before: { activeGroup: 0 } };
  env.pointers.set(7, { x: 0, y: 0 });
  state.groups[1].segments[0].a = { x: 300, y: 200 };
  state.activeGroup = 1;
  assert.equal(api.cancelPointDrag(), true);
  assert.deepEqual(state.groups[1].segments[0].a, { x: 50, y: 0 });
  assert.equal(state.activeGroup, 0, 'lines still go into group A');
  assert.equal(env.hints, 1, 'the hint names group A again');
  assert.deepEqual(env.commits, []);
  assert.equal(env.drag, null);
  assert.equal(env.analyses, 1);
  assert.deepEqual(env.said, ['Move cancelled. B1 is back where it was.']);
  // The finger or button is still down; its release places nothing.
  let placed = 0;
  env.addPoint = () => { placed++; };
  api.endPointer({ pointerId: 7, type: 'pointerup' });
  assert.equal(placed, 0);
  assert.equal(env.pointers.size, 0);
  assert.equal(api.cancelPointDrag(), false, 'nothing to cancel twice');
});

// ---------- the selection when the check changes ----------

test('switching checks lets go of a mark selected in another check, so Delete cannot remove it unseen', () => {
  const state = { mode: 'shadow', pending: null, selected: { kind: 'shadow', i: 1 }, groups: [{ name: 'A', segments: [] }], img: null };
  const env = { state, ui: { mark: true }, document: { querySelectorAll: () => [] }, $: () => ({}) };
  const api = lift([slice('const MODE_KINDS =', '\n'), slice('function setMode(mode) {', '\n}\n')].join('\n'), 'setMode', env);
  api.setMode('shadow');
  assert.deepEqual(state.selected, { kind: 'shadow', i: 1 }, 'the same check keeps it');
  api.setMode('lines');
  assert.equal(state.selected, null);
  state.selected = { kind: 'line', g: 0, i: 0 };
  api.setMode('lines');
  assert.deepEqual(state.selected, { kind: 'line', g: 0, i: 0 });
  state.selected = { kind: 'auto', g: 0 };
  api.setMode('lines');
  assert.deepEqual(state.selected, { kind: 'auto', g: 0 });
  api.setMode('reflect');
  assert.equal(state.selected, null);
  state.selected = { kind: 'refl', i: 0 };
  api.setMode('reflect');
  assert.deepEqual(state.selected, { kind: 'refl', i: 0 });
  api.setMode('shadow');
  assert.equal(state.selected, null);
});

// ---------- removing a group ----------

function groupKit(names, active) {
  const state = {
    mode: 'lines', pending: { x: 1, y: 1 }, selected: null, activeGroup: active,
    groups: names.map((name, i) => ({ name, segments: [seg(i)] })),
  };
  const env = { state, drag: null, commits: [], hints: 0, analyses: 0 };
  Object.assign(env, {
    takeMarks: () => JSON.stringify(state.groups),
    commit: (b, l) => env.commits.push(l),
    analyze: () => { env.analyses++; },
    setLinesHint: () => { env.hints++; },
    groupName: (n) => 'ABCDEFHIJ'[n],
    groupLook: () => ({ color: '#fff', dots: false }),
  });
  const code = [slice('function removeGroup(gi) {', '\n}\n'), slice('function addGroup() {', '\n}\n')].join('\n');
  return { env, state, api: lift(code, 'removeGroup', env) };
}

test('removing a group above the active one keeps lines going into the active group', () => {
  const { env, state, api } = groupKit(['A', 'B', 'C'], 1);
  assert.equal(api.removeGroup(0), 'Group A removed.');
  assert.equal(state.groups[state.activeGroup].name, 'B', 'B stays the group being drawn into');
  assert.deepEqual(state.pending, { x: 1, y: 1 }, 'its half-made line is kept');
  assert.equal(env.hints, 0);
  assert.deepEqual(env.commits, ['group A removed']);
  // Below the active one, nothing moves.
  const k = groupKit(['A', 'B', 'C'], 0);
  k.api.removeGroup(2);
  assert.equal(k.state.groups[k.state.activeGroup].name, 'A');
});

test('removing the active group hands over to the next row and drops its half-made line', () => {
  const { env, state, api } = groupKit(['A', 'B', 'C'], 1);
  api.removeGroup(1);
  assert.equal(state.groups[state.activeGroup].name, 'C');
  assert.equal(state.pending, null);
  assert.equal(env.hints, 1, 'the hint names the new group');
  const last = groupKit(['A', 'B'], 1);
  last.api.removeGroup(1);
  assert.equal(last.state.groups[last.state.activeGroup].name, 'A');
  const only = groupKit(['A'], 0);
  only.api.removeGroup(0);
  assert.equal(only.state.groups.length, 1, 'an empty group is there to draw into');
  assert.deepEqual(only.state.groups[0].segments, []);
});

test('a group is not removed in the middle of a point drag', () => {
  const { env, state, api } = groupKit(['A', 'B'], 1);
  env.drag = { kind: 'point' };
  assert.equal(api.removeGroup(0), undefined);
  assert.equal(state.groups.length, 2);
  assert.deepEqual(env.commits, []);
});

// ---------- focus after the group rows are rebuilt ----------

// A small DOM: enough of createElement, append, innerHTML = '', closest and
// focus for renderGroupList and listFocus. Focus on a removed element counts
// as lost, as a browser moves it to <body>.
function makeDom() {
  const doc = { activeElement: null };
  class El {
    constructor(tag) {
      Object.assign(this, { tagName: tag, children: [], parent: null, className: '', type: '', id: '', hidden: false,
        disabled: false, attrs: {}, on: {}, textContent: '' });
      this.style = { setProperty() {} };
      this.classList = { toggle() {}, add() {}, remove() {} };
    }
    append(...ns) { for (const n of ns) { if (n instanceof El) { n.parent = this; this.children.push(n); } } }
    set innerHTML(_v) { for (const c of this.children) c.parent = null; this.children = []; }
    get isConnected() { let p = this; while (p.parent) p = p.parent; return p === doc.body; }
    get lastChild() { return this.children[this.children.length - 1]; }
    addEventListener(t, f) { this.on[t] = f; }
    setAttribute(k, v) { this.attrs[k] = v; }
    getAttribute(k) { return this.attrs[k] ?? null; }
    hasAttribute(k) { return k in this.attrs; }
    focus() { doc.activeElement = this; }
    all() { return this.children.flatMap((c) => [c, ...c.all()]); }
    querySelectorAll(sel) { const tags = sel.split(',').map((s) => s.trim()); return this.all().filter((n) => tags.includes(n.tagName)); }
    querySelector(sel) { return this.all().find((n) => sel === `.${n.className}`) || null; }
    closest(sel) {
      for (let p = this; p; p = p.parent) {
        if (sel === '#panel ul.rows[id]' && p.tagName === 'ul' && p.className === 'rows' && p.id) return p;
        if (sel === p.tagName) return p;
      }
      return null;
    }
  }
  doc.body = new El('body');
  doc.createElement = (tag) => new El(tag);
  doc.createTextNode = () => null;
  const section = new El('section');
  const ul = Object.assign(new El('ul'), { className: 'rows', id: 'groups' });
  section.append(ul);
  doc.body.append(section);
  const canvas = new El('canvas');
  doc.body.append(canvas);
  return { doc, ul, canvas, El };
}

function rowsKit() {
  const { doc, ul, canvas } = makeDom();
  const state = {
    mode: 'lines', pending: null, selected: null, activeGroup: 0, constraints: [], reflections: [],
    groups: [{ name: 'A', flat: false, segments: [seg(1)], color: '#fff' }, { name: 'B', flat: false, segments: [seg(2)], color: '#fff' }],
  };
  const env = { state, document: doc, canvas, drag: null, sheet: null };
  Object.assign(env, {
    $: (id) => (id === 'groups' ? ul : { hidden: false, contains: () => false }),
    takeMarks: () => JSON.stringify(state.groups),
    // As the real one: the lists are rebuilt.
    analyze: () => env.renderGroupList(),
  });
  const code = [
    slice('function groupRow(', '\n}\n'),
    slice('function groundBox(g) {', '\n}\n'),
    slice('function renderGroupList() {', '\n}\n'),
    slice('function deleteButton(aria, onClick) {', '\n}\n'),
    slice('const SECTION_FOCUS =', '\n'),
    slice('function listFocus(a = document.activeElement, inSection = false) {', '\n}\n'),
  ].join('\n');
  Object.assign(env, lift(code, 'renderGroupList', env));
  env.renderGroupList();
  return { env, doc, ul, state };
}

test('picking a group from the keyboard keeps focus on that group\'s rebuilt button', () => {
  const { doc, ul, state } = rowsKit();
  const pick = ul.children[1].children[0];
  pick.focus();
  pick.on.click({ detail: 0 });
  assert.equal(state.activeGroup, 1);
  assert.ok(doc.activeElement.isConnected, 'focus is not lost to the page');
  assert.equal(doc.activeElement, ul.children[1].children[0]);
  assert.equal(doc.activeElement.attrs['aria-pressed'], 'true');
});

test('ticking On ground keeps focus on the rebuilt checkbox', () => {
  const { doc, ul, state } = rowsKit();
  const cb = ul.children[1].querySelectorAll('input')[0];
  cb.focus();
  cb.checked = true;
  cb.on.change();
  assert.equal(state.groups[1].flat, true);
  assert.ok(doc.activeElement.isConnected, 'focus is not lost to the page');
  assert.equal(doc.activeElement, ul.children[1].querySelectorAll('input')[0]);
});

test('detected groups keep focus on their button and checkbox the same way', () => {
  const pick = slice("    pick.addEventListener('click', () => {\n      const back = listFocus(pick);", '});');
  assert.match(pick, /renderAutoGroups\(\);\s+back\(\);/);
  assert.match(slice('function renderAutoGroups() {', '\n}\n'), /groundBox\(g\)/);
  const auto = slice('function groundBox(g) {', '\n}\n');
  assert.match(auto, /const back = listFocus\(cb\);[\s\S]*analyze\(\);\s+back\(\);/);
});

test('New group says which group it added', () => {
  assert.match(slice("$('newGroup').addEventListener('click'", '\n});\n'), /announce\(`Group \$\{name\} added\. New lines go into it\.`\);/);
});
