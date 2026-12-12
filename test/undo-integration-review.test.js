// How app.js uses the undo stack: a Clear all that only drops a first point
// outside Lines saves no step, and Cmd+Z in the middle of a slider slide
// undoes that slide rather than the step before it. The app.js pieces are
// lifted from its source and run against stand-ins.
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

// Names the code reads but the test does not care about become no-ops.
function lift(code, names, env) {
  const scope = new Proxy(env, {
    has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)),
    get: (t, k) => (k in t ? t[k] : k === Symbol.unscopables ? undefined : () => {}),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return new Function('scope', `with (scope) { return (function () { ${code}\n return { ${names} }; })(); }`)(scope);
}

test('outside Lines, Clear all with only a first point and an empty group saves no step', () => {
  const code = [slice('function commit(before, label) {', '\n}\n'), slice('function clearMarks() {', '\n}\n')].join('\n');
  const history = createHistory();
  // Group A is left over from a visit to Lines; it is not shown in Shadows.
  const state = { mode: 'shadow', constraints: [], reflections: [], activeGroup: 0, pending: { x: 5, y: 5 }, selected: null,
    groups: [{ name: 'A', flat: false, segments: [] }] };
  let pills = 0;
  const env = {
    state, drag: null, cleared: null, marksHistory: history, sameMarks,
    takeMarks: () => snapshotMarks(state),
    addGroup: () => state.groups.push({ name: 'A', flat: false, segments: [] }),
    showUndo: () => { pills++; },
  };
  const api = lift(code, 'clearMarks', env);
  api.clearMarks();
  assert.equal(state.pending, null, 'the first point goes');
  assert.equal(history.size, 0, 'no step whose Undo would change nothing on screen');
  assert.equal(pills, 0, 'no pill offering to undo it');
});

test('Cmd+Z on a held slider undoes the slide, not the step before it', () => {
  const code = [slice('function commit(before, label) {', '\n}\n'), slice('function stepHistory(dir) {', '\n}\n'),
    slice("window.addEventListener('keydown'", '\n});\n')].join('\n');
  const history = createHistory();
  const state = { img: {}, mode: 'shadow', constraints: [], reflections: [], groups: [], activeGroup: 0, pending: null, selected: null };
  const said = [];
  const listeners = {};
  class Input { constructor(type) { this.type = type; } }
  const env = {
    state, ui: { view: 'mark', mark: true }, drag: null, cleared: null, undoPill: null, endSlide: null,
    window: { addEventListener: (t, f) => { listeners[t] = f; } },
    document: { activeElement: null, body: {} },
    $: () => ({ hidden: true, contains: () => false }),
    HTMLInputElement: Input, HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, HTMLButtonElement: class {},
    NOT_TEXT: new Set(['range']), keysDialog: { open: false },
    marksHistory: history, sameMarks,
    takeMarks: () => snapshotMarks(state),
    restoreMarks: (m) => { state.constraints = m.constraints; state.groups = m.groups; state.reflections = m.reflections; },
    listFocus: () => () => {},
    announce: (s) => said.push(s),
  };
  const api = lift(code, 'commit', env);
  // S1 added, as its own step.
  let before = env.takeMarks();
  state.constraints.push({ s: { x: 1, y: 1 }, o: { x: 9, y: 9 }, deg: 3 });
  api.commit(before, 'S1 added');
  // Its slider is held and moved: the step waits for the release.
  before = env.takeMarks();
  state.constraints[0].deg = 8;
  env.endSlide = () => { env.endSlide = null; api.commit(before, 'S1 tolerance'); before = null; };
  const e = { key: 'z', metaKey: true, target: new Input('range'), defaultPrevented: false, preventDefault() { e.prevented = true; } };
  listeners.keydown(e);
  assert.equal(e.prevented, true);
  assert.equal(said.at(-1), 'Undone: S1 tolerance.');
  assert.equal(state.constraints.length, 1, 'S1 stays');
  assert.equal(state.constraints[0].deg, 3, 'the tolerance goes back');
  assert.equal(history.undoLabel, 'S1 added', 'adding S1 is still the next undo');
});
