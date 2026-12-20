// Removing a detected line group (its row's ×) is one step in the undo
// history: Undo brings the group back in its place with its On ground tick,
// Redo removes it again, a saved analysis lists exactly the ticked groups
// shown, and a step from before Detect again leaves the new detection alone.
// The app.js pieces are lifted from its source and run against stand-ins.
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

// Just enough of an element for renderAutoGroups and deleteButton.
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
    saved: [],
    state: {
      img: {}, mode: 'lines', autoRun: 1, auto: { groups: detected(), segCount: 5 }, autoPending: null,
      constraints: [], groups: [{ name: 'A', flat: false, segments: [] }], reflections: [], activeGroup: 0,
      pending: null, selected: null, autoStrict: null, fileRun: 1, hashPromise: Promise.resolve('h'),
    },
    $: (id) => dom[id],
    document: { createElement: el, createTextNode: (t) => ({ textContent: t }), activeElement: null },
    createHistory, snapshotMarks, sameMarks,
    announce: (s) => env.said.push(s),
    listFocus: () => () => {},
    Blob: class {},
    reportMod: { serialize: (d) => { env.saved.push(d.autoGround); return {}; }, download() {}, baseName: (n) => n },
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
    slice('function deleteButton(aria, onClick) {', '\n}\n'),
    slice('const marksHistory = createHistory();', '\n}\n'), // takeMarks and commit
    slice('function restoreMarks(m) {', '\n}\n'),
    slice('function stepHistory(dir) {', '\n}\n'),
    slice('async function exportAnalysis() {', '\n}\n'),
  ].join('\n');
  env.api = lift(code, 'renderAutoGroups, stepHistory, takeMarks, commit, marksHistory, exportAnalysis', env);
  env.api.renderAutoGroups();
  const inputs = () => walk(dom.autoGroups).filter((e) => e.tag === 'input');
  const tick = (i, on) => {
    const cb = inputs()[i];
    cb.checked = on;
    cb.listeners.change();
  };
  // The × of the row for the group named `name`.
  const remove = (name) => {
    const b = walk(dom.autoGroups).find((e) => e.tag === 'button' && e.attrs['aria-label'] === `Remove group ${name}`);
    assert.ok(b, `a remove button for ${name}`);
    b.listeners.click();
  };
  const shown = () => env.state.auto.groups.map((g) => [g.name, g.flat]);
  const save = async () => { await env.api.exportAnalysis(); return env.saved[env.saved.length - 1]; };
  return { env, tick, remove, shown, save };
}

test('removing a detected group is one step; Undo brings it back with its tick, Redo removes it again', async () => {
  const k = kit();
  k.tick(0, true); // V1 on the ground
  k.remove('V1');
  assert.deepEqual(k.shown(), [['V2', false], ['V3', false]]);
  assert.deepEqual(k.env.state.autoStrict, [], 'the analysis no longer reads V1');
  assert.equal(k.env.api.marksHistory.size, 2);
  assert.equal(k.env.api.marksHistory.undoLabel, 'detected group V1 removed');
  assert.deepEqual(k.env.said, ['Detected group V1 removed.']);
  assert.deepEqual(await k.save(), [], 'a saved analysis no longer ticks V1');

  assert.equal(k.env.api.stepHistory(-1), true);
  assert.deepEqual(k.shown(), [['V1', true], ['V2', false], ['V3', false]], 'V1 is back in its place, ticked');
  assert.deepEqual(k.env.state.autoStrict, ['V1'], 'and the analysis reads it again');
  assert.equal(k.env.said[k.env.said.length - 1], 'Undone: detected group V1 removed.');
  assert.deepEqual(await k.save(), [{ name: 'V1', vph: { x: 0, y: 100 } }], 'and its tick is saved again');

  assert.equal(k.env.api.stepHistory(1), true);
  assert.deepEqual(k.shown(), [['V2', false], ['V3', false]], 'Redo removes it again');
  assert.deepEqual(await k.save(), []);

  // Undo past the removal takes the tick back too.
  k.env.api.stepHistory(-1);
  k.env.api.stepHistory(-1);
  assert.deepEqual(k.shown(), [['V1', false], ['V2', false], ['V3', false]]);
});

test('two removals undo one at a time, and ticks after a removal stay on the right group', () => {
  const k = kit();
  k.remove('V1');
  k.tick(0, true); // V2, now the first row
  k.remove('V3');
  assert.deepEqual(k.shown(), [['V2', true]]);
  k.env.api.stepHistory(-1);
  assert.deepEqual(k.shown(), [['V2', true], ['V3', false]]);
  k.env.api.stepHistory(-1);
  assert.deepEqual(k.shown(), [['V2', false], ['V3', false]]);
  k.env.api.stepHistory(-1);
  assert.deepEqual(k.shown(), [['V1', false], ['V2', false], ['V3', false]]);
  assert.equal(k.env.api.stepHistory(-1), false, 'nothing more to undo');
});

test('a removed group selected for highlighting lets go of the selection', () => {
  const k = kit();
  k.env.state.selected = { kind: 'auto', g: 0 };
  k.remove('V1');
  assert.equal(k.env.state.selected, null);
  k.env.api.stepHistory(-1);
  assert.equal(k.env.state.selected, null);
});

test('Detect again shows every new group; an older removal step leaves it alone', () => {
  const k = kit();
  k.remove('V2');
  // Detect again: a new run with fresh groups that reuse the same names.
  k.env.state.autoRun += 1;
  k.env.state.auto = { groups: detected(), segCount: 5 };
  k.env.api.renderAutoGroups();
  assert.deepEqual(k.shown(), [['V1', false], ['V2', false], ['V3', false]], 'all found afresh');
  k.env.api.stepHistory(-1);
  assert.deepEqual(k.shown(), [['V1', false], ['V2', false], ['V3', false]], 'undo does not touch them');
  k.env.api.stepHistory(1);
  assert.deepEqual(k.shown(), [['V1', false], ['V2', false], ['V3', false]], 'nor does redo');
  // Removals on the new run are undone as usual.
  k.remove('V3');
  k.env.api.stepHistory(-1);
  assert.deepEqual(k.shown(), [['V1', false], ['V2', false], ['V3', false]]);
});
