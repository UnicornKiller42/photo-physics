import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHistory } from '../src/history.js';

const marks = (n) => ({ constraints: Array.from({ length: n }, (_, i) => ({ s: { x: i, y: 0 }, o: { x: i, y: 9 }, deg: 3 })), groups: [], reflections: [], activeGroup: 0 });

test('a saved step does not change when the marks passed to push are edited later', () => {
  const h = createHistory();
  const live = marks(1);
  const step = h.push(live, 'S2 added');
  live.constraints[0].s.x = 99;
  live.constraints.push({ s: { x: 5, y: 5 }, o: { x: 5, y: 6 }, deg: 3 });
  assert.equal(h.top(), step);
  const back = h.undo(marks(2));
  assert.deepEqual(back.marks, marks(1));
});

test('the marks kept for redo do not change when the caller edits them after undo', () => {
  const h = createHistory();
  h.push(marks(0), 'S1 added');
  const now = marks(1);
  h.undo(now);
  now.constraints[0].deg = 40;
  now.constraints.length = 0;
  const fwd = h.redo(marks(0));
  assert.deepEqual(fwd.marks, marks(1));
});

test('the marks kept for undo after a redo do not change when the caller edits them', () => {
  const h = createHistory();
  h.push(marks(0), 'S1 added');
  h.undo(marks(1));
  const now = marks(0);
  h.redo(now);
  now.constraints.push({ s: { x: 1, y: 1 }, o: { x: 1, y: 2 }, deg: 3 });
  assert.deepEqual(h.undo(marks(1)).marks, marks(0));
});

test('undo and redo on empty stacks do nothing and keep the other stack', () => {
  const h = createHistory();
  assert.equal(h.undo(marks(0)), null);
  assert.equal(h.redo(marks(0)), null);
  assert.ok(!h.canUndo && !h.canRedo);
  h.push(marks(0), 'S1 added');
  assert.equal(h.redo(marks(1)), null);
  assert.ok(h.canUndo);
  h.undo(marks(1));
  assert.equal(h.undo(marks(0)), null);
  assert.ok(h.canRedo);
  assert.equal(h.redoLabel, 'S1 added');
});

test('the redo stack never grows past the limit', () => {
  const h = createHistory({ limit: 3 });
  for (let i = 0; i < 6; i++) h.push(marks(i), `S${i + 1} added`);
  let n = 0;
  while (h.undo(marks(9))) n++;
  assert.equal(n, 3);
  let r = 0;
  while (h.redo(marks(9))) r++;
  assert.equal(r, 3);
  assert.equal(h.size, 3);
});
