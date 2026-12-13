// src/app.js runs against the page, so these pieces are lifted from its source
// and run against stand-ins: undo of a Clear all outside marking, the pill's
// focus, the shadow kind switch, and a point drag cut short by a second
// finger or by Delete.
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

// stepHistory, commit and undoClear with the history from src/history.js.
function undoKit({ mark }) {
  const code = [
    slice('function commit(before, label) {', '\n}\n'),
    slice('function stepHistory(dir) {', '\n}\n'),
    slice('function undoClear() {', '\n}\n'),
  ].join('\n');
  const env = {
    ui: { mark },
    state: { img: {}, constraints: [], groups: [], reflections: [], activeGroup: 0, pending: null },
    drag: null,
    cleared: null,
    listFocusCalls: 0,
    said: [],
    dropped: 0,
    pill: { hidden: false, contains: () => false },
    pillFocus: 0,
  };
  const make = new Function('env', 'createHistory', 'snapshotMarks', 'sameMarks', `
    const ui = env.ui, state = env.state;
    const marksHistory = createHistory();
    const takeMarks = () => snapshotMarks(state);
    const updateHistoryButtons = () => {};
    const keepMarks = () => {};
    let touched = false, keepMod = null;
    const setHint = () => {}, renderLists = () => {}, draw = () => {}, analyze = () => {};
    const announce = (s) => env.said.push(s);
    const listFocus = () => { env.listFocusCalls++; return () => {}; };
    const undoPill = env.pill, document = { activeElement: null };
    const focusAfterUndoPill = () => { env.pillFocus++; };
    const dropUndo = () => { env.dropped++; env.cleared = null; };
    function restoreMarks(m) {
      state.constraints = m.constraints; state.groups = m.groups; state.reflections = m.reflections;
      state.pending = null; state.selected = null;
    }
    ${code.replaceAll('drag?.kind', 'env.drag?.kind').replace(/\bcleared\b/g, 'env.cleared')}
    return { commit, stepHistory, undoClear, takeMarks, marksHistory };
  `);
  return { env, api: make(env, createHistory, snapshotMarks, sameMarks) };
}

function clearAll({ env, api }) {
  env.state.constraints = [{ a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }];
  const before = api.takeMarks();
  env.state.constraints = [];
  env.cleared = api.commit(before, 'marks cleared');
  assert.ok(env.cleared);
}

test('the pill and Cmd+Z bring back a Clear all after leaving marking', () => {
  const kit = undoKit({ mark: true });
  clearAll(kit);
  kit.env.ui.mark = false; // Done or Esc
  assert.equal(kit.api.undoClear(), true);
  assert.equal(kit.env.state.constraints.length, 1);
  assert.equal(kit.env.listFocusCalls, 0, 'no list focus restore when the lists are hidden');
  assert.deepEqual(kit.env.said, ['Undone: marks cleared.']);

  const k = undoKit({ mark: true });
  clearAll(k);
  k.env.ui.mark = false;
  assert.equal(k.api.stepHistory(-1), true, 'Cmd+Z');
  assert.equal(k.env.state.constraints.length, 1);
});

test('once the pill has timed out, Cmd+Z outside marking leaves the clear alone', () => {
  const kit = undoKit({ mark: true });
  clearAll(kit);
  kit.env.ui.mark = false;
  kit.env.pill.hidden = true;
  assert.equal(kit.api.stepHistory(-1), false);
  assert.equal(kit.env.state.constraints.length, 0);
});

test('Cmd+Z with the pill button focused hands focus on', () => {
  const kit = undoKit({ mark: false });
  clearAll(kit);
  kit.env.pill.contains = () => true;
  assert.equal(kit.api.stepHistory(-1), true);
  assert.equal(kit.env.pillFocus, 1);
});

test('outside marking, only the pill clear can be undone, and nothing is redone', () => {
  const kit = undoKit({ mark: false });
  kit.env.state.constraints = [{ a: 1 }];
  const before = kit.api.takeMarks();
  kit.env.state.constraints = [];
  kit.api.commit(before, 'S1 removed');
  assert.equal(kit.api.stepHistory(-1), false, 'an ordinary step waits for marking');
  assert.equal(kit.env.state.constraints.length, 0);

  const k = undoKit({ mark: true });
  clearAll(k);
  k.api.stepHistory(-1);
  k.env.ui.mark = false;
  assert.equal(k.api.stepHistory(1), false, 'no redo outside marking');
});

test('a Clear all is not undone mid point-drag, and marking still restores list focus', () => {
  const kit = undoKit({ mark: true });
  clearAll(kit);
  kit.env.drag = { kind: 'point' };
  assert.equal(kit.api.undoClear(), false);
  assert.equal(kit.env.state.constraints.length, 0);
  kit.env.drag = null;
  assert.equal(kit.api.undoClear(), true);
  assert.equal(kit.env.listFocusCalls, 1);
});

test('focus after the pill goes to a visible control for the open view', () => {
  const code = slice('const UNDO_FOCUS = {', '\n}\n');
  const el = (id, { hidden = false, disabled = false } = {}) => ({
    id, disabled, focused: false,
    closest: () => (hidden ? {} : null),
    focus() { this.focused = true; },
  });
  const run = (view, els) => {
    const ui = { view };
    new Function('ui', '$', `${code} focusAfterUndoPill();`)(ui, (id) => els[id]);
    return Object.values(els).filter((e) => e.focused).map((e) => e.id);
  };
  const all = () => ({ clear: el('clear', { hidden: true }), markBtn: el('markBtn'), dTitle: el('dTitle', { hidden: true }), grip: el('grip') });
  assert.deepEqual(run('home', all()), ['markBtn']);
  assert.deepEqual(run('mark', { ...all(), clear: el('clear') }), ['clear']);
  assert.deepEqual(run('detail', { ...all(), dTitle: el('dTitle') }), ['dTitle']);
  // Never a hidden one: the clear button in a hidden marking page.
  assert.deepEqual(run('mark', all()), ['grip']);
  assert.deepEqual(run('mark', { ...all(), grip: el('grip', { hidden: true }) }), []);
  // Clear all just disabled by a clear: the photo takes focus while marking.
  assert.deepEqual(run('mark', { ...all(), clear: el('clear', { disabled: true }), canvas: el('canvas') }), ['canvas']);
});

test('switching Cast/Attached refreshes the lists, so Undo and Clear all follow the dropped point', () => {
  const code = slice('function setShadowKind(kind) {', '\n}\n');
  const calls = [];
  const state = { pending: { x: 1 } };
  const document = { querySelectorAll: () => [] };
  new Function('state', 'document', 'setHint', 'renderLists', 'draw', 'listFocus', `${code} setShadowKind('attached');`)(
    state, document, () => {}, () => calls.push('renderLists'), () => calls.push('draw'),
    () => { calls.push('listFocus'); return () => calls.push('back'); });
  assert.equal(state.pending, null);
  assert.ok(calls.includes('renderLists'));
  // The rebuilt lists keep focus in the row it was in.
  assert.deepEqual(calls, ['listFocus', 'renderLists', 'draw', 'back']);
});

test('a second finger during a point drag keeps the move as one refined, analysed step', () => {
  const down = slice("canvas.addEventListener('pointerdown'", 'startPinch();');
  assert.match(down, /if \(drag\?\.kind === 'point'\) finishPointDrag\(drag\);\s*startPinch\(\);/);
  const end = slice('function endPointer(e) {', "canvas.addEventListener('pointerup', endPointer);");
  assert.match(end, /finishPointDrag\(d\);/);

  const code = slice('function finishPointDrag(d) {', '\n}\n');
  const calls = [];
  const mark = { a: { x: 1, y: 1 }, b: { x: 5, y: 5 } };
  const finish = new Function('pointRef', 'refine', 'commit', 'markId', 'analyze', `${code} return finishPointDrag;`)(
    () => mark,
    (p) => ({ x: p.x + 0.5, y: p.y }),
    (before, label) => calls.push(['commit', before, label]),
    () => 'S1',
    () => calls.push(['analyze']),
  );
  finish({ moved: false, hit: { which: 'a' }, before: 'B' });
  assert.deepEqual(calls, [], 'an unmoved point is no step');
  finish({ moved: true, hit: { which: 'a' }, before: 'B' });
  assert.deepEqual(mark.a, { x: 1.5, y: 1 });
  assert.deepEqual(calls, [['commit', 'B', 'S1 moved'], ['analyze']]);
});

test('Delete during a point drag leaves the dragged mark alone', () => {
  const branch = slice("(e.key === 'Delete' || e.key === 'Backspace') && ui.mark", '{');
  assert.match(branch, /drag\?\.kind !== 'point'\)/);

  const code = slice('function removeSelected(', '\n}\n');
  const run = (drag) => {
    const state = { constraints: [{ a: 1 }, { a: 2 }], groups: [], reflections: [], selected: { kind: 'shadow', i: 1 } };
    const commits = [];
    new Function('state', 'drag', 'takeMarks', 'markId', 'commit', 'analyze', `${code} removeSelected();`)(
      state, drag, () => ({}), () => 'S2', () => commits.push(1), () => {});
    return { state, commits };
  };
  const during = run({ kind: 'point' });
  assert.equal(during.state.constraints.length, 2);
  assert.deepEqual(during.commits, []);
  const after = run(null);
  assert.equal(after.state.constraints.length, 1);
  assert.equal(after.commits.length, 1);
});
