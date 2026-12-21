// The photo's label on the compare page, with the other copy shown in its
// place: a mirrored copy is drawn flipped to line up (drawCompare in
// src/app.js), so the label says so, as it says a turned one is turned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCanvasText } from '../src/compare.js';

const cmp = (r) => ({ busy: false, show: 'other', result: { kind: 'mirror', mirror: true, turn: 0, areas: [], frame: { x: 0, y: 0, w: 1, h: 1 }, ...r } });

test('the label says the other copy shown in place is mirrored to match', () => {
  assert.equal(compareCanvasText(cmp({})), ', showing the other copy in its place, lined up on it and mirrored to match.');
  assert.equal(compareCanvasText(cmp({ turn: 1 })), ', showing the other copy in its place, lined up on it and turned and mirrored to match.');
});

test('a copy that is not mirrored is not called mirrored', () => {
  assert.equal(compareCanvasText(cmp({ kind: 'same', mirror: false })), ', showing the other copy in its place, lined up on it.');
  assert.equal(compareCanvasText(cmp({ kind: 'same', mirror: false, turn: 3 })), ', showing the other copy in its place, lined up on it and turned to match.');
  // The differences view draws no flipped copy, so it says nothing of it.
  assert.doesNotMatch(compareCanvasText({ ...cmp({}), show: 'diff' }), /mirror/);
});
