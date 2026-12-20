// The On ground tick on a detected line group is one step in the undo
// history, like the tick on the user's own groups: Undo brings back the tick
// and the analysis that reads it, Redo puts it back, and a step taken before
// Detect again or another photo leaves the new detection alone. The app.js
// pieces are lifted from its source and run against stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHistory, snapshotMarks, sameMarks } from '../src/history.js';

const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

function slice(from, to) {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `src/app.js contains ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `src/app.js contains ${to} after ${from}`);
  return src.slice(a, b + to.length);
}

// Names the code uses but the stand-in leaves out become no-op functions.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

// Just enough of an element for renderAutoGroups.
function el(tag) {
  const e = {
    tag, children: [], listeners: {}, style: { setProperty() {} }, attrs: {}, textContent: '', checked: false,
    append(...c) { e.children.push(...c); },
    setAttribute(k, v) { e.attrs[k] = v; },
    addEventListener(t, f) { e.listeners[t] = f; },
    set innerHTML(v) { e.children = []; },
  };
  return e;
}
const walk = (e, out = []) => { out.push(e); for (const c of e.children || []) walk(c, out); return out; };

const detected = () => [
  { name: 'V1', color: '#a', segments: [{}, {}], vertical: false, flat: false, vph: { x: 0, y: 100 } },
  { name: 'V2', color: '#b', segments: [{}, {}], vertical: false, flat: false, vph: { x: 900, y: 110 } },
  { name: 'V3', color: '#c', segments: [{}], vertical: true, flat: false },
];

function kit() {
  const dom = { autoGroups: el('ul'), autoNote: el('p') };
  const env = {
    ui: { mark: true },
    drag: null,
    cleared: null,
    undoPill: null,
    said: [],
    state: {
      img: {}, mode: 'lines', autoRun: 1, auto: { groups: detected(), segCount: 5 },
      constraints: [], groups: [{ name: 'A', flat: false, segments: [] }], reflections: [], activeGroup: 0,
      pending: null, selected: null, autoStrict: null,
    },
    $: (id) => dom[id],
    document: { createElement: el, createTextNode: (t) => ({ textContent: t }), activeElement: null },
    deleteButton: () => el('button'),
    createHistory, snapshotMarks, sameMarks,
    announce: (s) => env.said.push(s),
    listFocus: () => () => {},
    // The analysis shown: which detected groups the horizon test reads.
    analyze: () => {
      env.state.autoStrict = env.state.auto.groups.filter((g) => g.flat).map((g) => g.name);
      env.api.renderAutoGroups();
    },
  };
  const code = [
    slice('function groupRow(', '\n}\n'),
    slice('function groundBox(g) {', '\n}\n'),
    slice('function renderAutoGroups() {', '\n}\n'),
    slice('const marksHistory = createHistory();', '\n}\n'), // takeMarks and commit
    slice('function restoreMarks(m) {', '\n}\n'),
    slice('function stepHistory(dir) {', '\n}\n'),
  ].join('\n');
  env.api = lift(code, 'renderAutoGroups, stepHistory, takeMarks, commit, marksHistory', env);
  env.api.renderAutoGroups();
  const boxes = () => walk(dom.autoGroups).filter((e) => e.tag === 'input');
  const tickBox = (i, on) => {
    const cb = boxes()[i];
    cb.checked = on;
    cb.listeners.change();
  };
  return { env, boxes, tickBox };
}

test('ticking On ground on a detected group is one undoable step', () => {
  const { env, boxes, tickBox } = kit();
  tickBox(0, true);
  assert.equal(env.state.auto.groups[0].flat, true);
  assert.equal(env.api.marksHistory.size, 1, 'the tick went into the history');
  assert.equal(env.api.marksHistory.undoLabel, 'group V1 on the ground');

  assert.equal(env.api.stepHistory(-1), true);
  assert.equal(env.state.auto.groups[0].flat, false, 'Undo takes the tick back');
  assert.equal(boxes()[0].checked, false, 'and the box shows it');
  assert.deepEqual(env.state.autoStrict, [], 'and the analysis no longer reads it');
  assert.deepEqual(env.said, ['Undone: group V1 on the ground.']);

  assert.equal(env.api.stepHistory(1), true);
  assert.equal(env.state.auto.groups[0].flat, true, 'Redo puts it back');
  assert.deepEqual(env.state.autoStrict, ['V1']);

  // Unticking is a step too, with its own label.
  tickBox(0, false);
  assert.equal(env.api.marksHistory.undoLabel, 'group V1 not on the ground');
  env.api.stepHistory(-1);
  assert.equal(env.state.auto.groups[0].flat, true);
});

test('undo of a detected tick keeps the user\'s own groups and other ticks', () => {
  const { env, tickBox } = kit();
  tickBox(0, true);
  tickBox(1, true);
  env.state.groups[0].flat = true; // as the own group's tick does it
  env.api.commit({ ...env.api.takeMarks(), groups: [{ name: 'A', flat: false, segments: [] }] }, 'group A on the ground');
  env.api.stepHistory(-1);
  assert.equal(env.state.groups[0].flat, false);
  assert.deepEqual(env.state.auto.groups.map((g) => g.flat), [true, true, false], 'own-group undo leaves detected ticks');
  env.api.stepHistory(-1);
  assert.deepEqual(env.state.auto.groups.map((g) => g.flat), [true, false, false]);
  env.api.stepHistory(-1);
  assert.deepEqual(env.state.auto.groups.map((g) => g.flat), [false, false, false]);
});

test('a tick from an earlier detection does not land on a new one', () => {
  const { env, tickBox } = kit();
  tickBox(0, true);
  // Detect again (or another photo): a new run with fresh, unticked groups
  // that reuse the same names.
  env.state.autoRun += 1;
  env.state.auto = { groups: detected(), segCount: 5 };
  env.api.renderAutoGroups();
  // Redo after undo on the old run's step must not tick the new V1 either.
  env.api.stepHistory(-1);
  assert.deepEqual(env.state.auto.groups.map((g) => g.flat), [false, false, false], 'undo leaves the new groups alone');
  env.api.stepHistory(1);
  assert.deepEqual(env.state.auto.groups.map((g) => g.flat), [false, false, false], 'so does redo');

  // Ticks on the new run are undone as usual.
  tickBox(1, true);
  env.api.stepHistory(-1);
  assert.equal(env.state.auto.groups[1].flat, false);
});

test('a removed detected group does not shift the ticks of the others', () => {
  const { env, tickBox } = kit();
  tickBox(1, true); // V2
  env.state.auto.groups.splice(0, 1); // V1 removed, outside the history
  env.api.renderAutoGroups();
  tickBox(0, false); // V2, now first
  env.api.stepHistory(-1);
  assert.deepEqual(env.state.auto.groups.map((g) => [g.name, g.flat]), [['V2', true], ['V3', false]]);
});
