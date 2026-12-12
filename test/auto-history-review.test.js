import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAuto } from '../src/auto.js';
import { createHistory } from '../src/history.js';

// A fake canvas with flat grey pixels; counts pixel reads.
function fakeDocument() {
  const reads = [];
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ({
        clearRect() {},
        drawImage() {},
        getImageData(x, y, w, h) {
          reads.push([w, h]);
          return { data: new Uint8ClampedArray(w * h * 4).fill(128) };
        },
      }),
    }),
  };
  return reads;
}

test('a run superseded during its first stage reports no later stage', async () => {
  fakeDocument();
  const steps = [];
  let fresh = true;
  const onStep = (s) => { steps.push(s); fresh = false; };
  // Another photo opens right after the first progress note.
  await assert.rejects(runAuto({}, 96, 64, onStep, () => !fresh), { message: 'superseded' });
  assert.deepEqual(steps, ['Finding straight edges…']);
});

test('a run already superseded at its first turn reads no pixels', async () => {
  const reads = fakeDocument();
  await assert.rejects(runAuto({}, 96, 64, () => {}, () => true), { message: 'superseded' });
  assert.equal(reads.length, 0);
});

test('history: ends, redo cleared by a new edit, limit, detached copies', () => {
  const h = createHistory({ limit: 3 });
  assert.equal(h.undo({ n: 0 }), null);
  assert.equal(h.redo({ n: 0 }), null);
  const live = { pts: [1] };
  h.push(live, 'a');
  live.pts.push(2); // later edits never change the saved step
  assert.deepEqual(h.undo({ pts: [1, 2] }).marks, { pts: [1] });
  assert.ok(h.canRedo);
  h.push({ pts: [1] }, 'b');
  assert.equal(h.canRedo, false);
  for (let i = 0; i < 5; i++) h.push({ i }, String(i));
  assert.equal(h.size, 3);
  assert.equal(h.undoLabel, '4');
});
