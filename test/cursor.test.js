import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cursorStep, CURSOR_STEP, CURSOR_KEYS, clampToImage, cursorStart, moveCursor, panToShow, keyPointText } from '../src/plain.js';

// The same mapping a click uses: screen = photo * scale + t.
const toScreen = (p, v) => ({ x: p.x * v.scale + v.tx, y: p.y * v.scale + v.ty });

test('step sizes: plain, Shift ten times, Option a quarter', () => {
  assert.equal(cursorStep({}), CURSOR_STEP);
  assert.equal(cursorStep({ shiftKey: true }), CURSOR_STEP * 10);
  assert.equal(cursorStep({ altKey: true }), CURSOR_STEP / 4);
  assert.equal(cursorStep({ shiftKey: true, altKey: true }), CURSOR_STEP * 10);
  assert.deepEqual(CURSOR_KEYS.ArrowUp, [0, -1]);
  assert.deepEqual(CURSOR_KEYS.ArrowRight, [1, 0]);
});

test('a step moves the same number of screen pixels at any zoom', () => {
  for (const view of [{ scale: 0.25, tx: 10, ty: 20 }, { scale: 1, tx: 0, ty: 0 }, { scale: 6, tx: -900, ty: -400 }]) {
    const p = { x: 200, y: 150 };
    const q = moveCursor(p, 4, -4, view, 1000, 800);
    const a = toScreen(p, view);
    const b = toScreen(q, view);
    assert.ok(Math.abs(b.x - a.x - 4) < 1e-9 && Math.abs(b.y - a.y + 4) < 1e-9, `scale ${view.scale}`);
  }
});

test('the cursor stays on the photo', () => {
  const view = { scale: 2, tx: 0, ty: 0 };
  assert.deepEqual(moveCursor({ x: 1, y: 1 }, -40, -40, view, 100, 50), { x: 0, y: 0 });
  assert.deepEqual(moveCursor({ x: 99, y: 49 }, 40, 40, view, 100, 50), { x: 100, y: 50 });
  assert.deepEqual(clampToImage({ x: -3, y: 70 }, 100, 50), { x: 0, y: 50 });
});

test('the cursor starts in the middle of the visible area', () => {
  const view = { scale: 2, tx: 100, ty: 50 };
  const vr = { x: 0, y: 60, w: 800, h: 400 };
  const p = cursorStart(view, vr, 1000, 1000);
  assert.deepEqual(toScreen(p, view), { x: 400, y: 260 });
  // Zoomed so the photo misses the middle: the nearest edge of the photo.
  assert.deepEqual(cursorStart({ scale: 1, tx: 600, ty: 0 }, vr, 100, 1000), { x: 0, y: 260 });
});

test('the view pans just enough to keep the cursor in view', () => {
  const vr = { x: 0, y: 50, w: 400, h: 300 };
  assert.deepEqual(panToShow({ x: 200, y: 200 }, vr, 32), { dx: 0, dy: 0 });
  assert.deepEqual(panToShow({ x: 390, y: 200 }, vr, 32), { dx: -22, dy: 0 });
  assert.deepEqual(panToShow({ x: 10, y: 60 }, vr, 32), { dx: 22, dy: 22 });
  // A tiny visible area: the margin shrinks to half of it, aiming at the middle.
  assert.deepEqual(panToShow({ x: 0, y: 0 }, { x: 0, y: 0, w: 40, h: 40 }, 32), { dx: 20, dy: 20 });
});

test('what a keyboard placement says', () => {
  assert.equal(keyPointText({ mode: 'shadow', first: true }), 'Shadow point placed. Now the point that casts it.');
  assert.equal(keyPointText({ mode: 'shadow', shadowKind: 'attached', first: true }), 'Shade point placed. Now a point a short way into the lit part.');
  assert.equal(keyPointText({ mode: 'lines', first: true, snapped: true }), 'First end placed. Snapped to an edge. Now the other end.');
  assert.equal(keyPointText({ mode: 'reflect', first: true }), 'Object point placed. Now the same point in the reflection.');
  assert.equal(keyPointText({ mode: 'shadow', id: 'S2', more: true }), 'S2 added. Next, a point on another shadow.');
  assert.equal(keyPointText({ mode: 'shadow', id: 'S3', more: false }), 'S3 added.');
  assert.equal(keyPointText({ mode: 'shadow', shadowKind: 'attached', id: 'S4', more: true }), 'S4 added. Next, a shade point on another object.');
  assert.equal(keyPointText({ mode: 'lines', id: 'A1', more: true }), 'A1 added. Next, another edge parallel to it.');
  assert.equal(keyPointText({ mode: 'reflect', id: 'R1', more: true }), 'R1 added. Next, another object and its reflection.');
});
