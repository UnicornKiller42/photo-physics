import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, snapshotMarks, sameMarks, HISTORY_LIMIT } from '../src/history.js';

const marks = (n) => ({ constraints: Array.from({ length: n }, (_, i) => ({ s: { x: i, y: 0 }, o: { x: i, y: 9 }, deg: 3 })), groups: [], reflections: [], activeGroup: 0 });

test('undo returns the marks from before the change, redo the ones after', () => {
  const h = createHistory();
  let now = marks(0);
  h.push(now, 'S1 added');
  now = marks(1);
  assert.ok(h.canUndo);
  assert.ok(!h.canRedo);
  assert.equal(h.undoLabel, 'S1 added');

  const back = h.undo(now);
  assert.equal(back.label, 'S1 added');
  assert.deepEqual(back.marks, marks(0));
  now = back.marks;
  assert.ok(!h.canUndo);
  assert.ok(h.canRedo);
  assert.equal(h.redoLabel, 'S1 added');

  const fwd = h.redo(now);
  assert.equal(fwd.label, 'S1 added');
  assert.deepEqual(fwd.marks, marks(1));
  assert.ok(h.canUndo);
  assert.ok(!h.canRedo);
});

test('a new change forgets what could be redone', () => {
  const h = createHistory();
  h.push(marks(0), 'S1 added');
  h.push(marks(1), 'S2 added');
  h.undo(marks(2));
  assert.ok(h.canRedo);
  h.push(marks(1), 'S1 removed');
  assert.ok(!h.canRedo);
  assert.equal(h.redo(marks(0)), null);
  assert.equal(h.undoLabel, 'S1 removed');
});

test('undo and redo walk several steps in order', () => {
  const h = createHistory();
  let now = marks(0);
  for (let i = 1; i <= 3; i++) { h.push(now, `S${i} added`); now = marks(i); }
  const said = [];
  for (let s; (s = h.undo(now));) { said.push(s.label); now = s.marks; }
  assert.deepEqual(said, ['S3 added', 'S2 added', 'S1 added']);
  assert.deepEqual(now, marks(0));
  for (let s; (s = h.redo(now));) now = s.marks;
  assert.deepEqual(now, marks(3));
});

test('the oldest steps fall off past the limit', () => {
  const h = createHistory({ limit: 3 });
  for (let i = 0; i < 5; i++) h.push(marks(i), `S${i + 1} added`);
  assert.equal(h.size, 3);
  let now = marks(5);
  for (let s; (s = h.undo(now));) now = s.marks;
  assert.deepEqual(now, marks(2));
  assert.equal(HISTORY_LIMIT, 100);
});

test('top is the step the next undo restores; reset empties both stacks', () => {
  const h = createHistory();
  assert.equal(h.top(), null);
  const step = h.push(marks(2), 'Clear all marks');
  assert.equal(h.top(), step);
  h.push(marks(0), 'S1 added');
  assert.notEqual(h.top(), step);
  h.undo(marks(1));
  h.reset();
  assert.ok(!h.canUndo && !h.canRedo);
  assert.equal(h.undo(marks(0)), null);
});

test('snapshots are deep copies and compare by value', () => {
  const state = { ...marks(1), groups: [{ name: 'A', color: '#f00', flat: true, segments: [{ a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, deg: 1 }] }], activeGroup: 0, img: {}, pending: { x: 0, y: 0 } };
  const snap = snapshotMarks(state);
  assert.deepEqual(Object.keys(snap).sort(), ['activeGroup', 'constraints', 'groups', 'reflections']);
  assert.ok(sameMarks(snap, snapshotMarks(state)));
  state.groups[0].segments[0].a.x = 99;
  state.groups[0].flat = false;
  assert.equal(snap.groups[0].segments[0].a.x, 1);
  assert.equal(snap.groups[0].flat, true);
  assert.ok(!sameMarks(snap, snapshotMarks(state)));
});
